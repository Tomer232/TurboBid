"""Listing text (spec 021a): `POST /internal/v1/listing-texts`.

One model call writes a listing's title and description in Hebrew and English from the
registry facts and the typed mileage, under the house rules in `prompts/listing_text.md`.
The model sees no plate, VIN or seller (LT-3). Its reply is checked here (LT-5) and asked
for once more when it fails (LT-6). Nothing is stored.

065E: a rewrite also sends the seller's request and the copy they see now. Both reach the
model as data beside the facts, never as facts: the reply's numbers are still checked against
the facts alone, and a current copy holding a number the facts do not (another car's text, or a
term) is left out, so the text is written fresh.
"""

from __future__ import annotations

import json
import logging
import re
import unicodedata
from datetime import date
from enum import StrEnum
from typing import Any

from botocore.exceptions import BotoCoreError, ClientError
from fastapi import APIRouter, Request
from pydantic import ValidationError
from tb_common.errors import ProblemError
from tb_common.openapi import errors
from tb_common.request_id import get_request_id

from agent.bedrock import BedrockClient, ModelCall, ModelReply, ModelUnavailable
from agent.document_model import load_prompt
from agent.problems import RETRY_AFTER_SECONDS
from agent.schemas import ListingTextCar, ListingTextEdit, ListingTextIn, ListingTextOut

log = logging.getLogger("agent.listing_text")

router = APIRouter(tags=["listing text"])

SYSTEM_PROMPT = load_prompt("listing_text.md")
# Spec 021 cost line: about 1,500 tokens in and at most 1,000 out, thinking included.
MAX_OUTPUT_TOKENS = 1000
EFFORT = "low"
# LT-6: the first answer and one retry.
MAX_ATTEMPTS = 2

# LT-5: (shortest, longest) in characters, per language.
TEXT_LENGTHS = {"title": (10, 70), "description": (60, 450)}
LANGUAGES = ("he", "en")
# The emoji blocks of Unicode, and the variation selector that turns a symbol into one.
# A pattern rather than an emoji library, so the check adds no dependency.
EMOJI = re.compile("[☀-➿⬀-⯿️\U0001f000-\U0001faff]")
# Seven digits in a row is a plate or a phone number, never a fact of the listing.
LONG_DIGIT_RUN = re.compile(r"\d{7,}")
# A number as the text writes it: with comma thousands separators ("118,000") or without.
NUMBER = re.compile(r"\d{1,3}(?:,\d{3})+|\d+")
# A shorter number (an age, a horsepower figure, a count) is not checked against the facts.
CHECKED_NUMBER_DIGITS = 4


class AgeBand(StrEnum):
    new = "new"
    mid = "mid"
    older = "older"


_LOCALIZED_SCHEMA: dict[str, Any] = {
    "type": "object",
    "properties": {language: {"type": "string"} for language in LANGUAGES},
    "required": list(LANGUAGES),
    "additionalProperties": False,
}
# Structured outputs take no length bounds, so LT-5 is checked in code.
REPLY_SCHEMA: dict[str, Any] = {
    "type": "object",
    "properties": {"title": _LOCALIZED_SCHEMA, "description": _LOCALIZED_SCHEMA},
    "required": ["title", "description"],
    "additionalProperties": False,
}


@router.post(
    "/listing-texts",
    response_model=ListingTextOut,
    responses=errors(
        (422, "validation_error"), (502, "listing_text_invalid"), (503, "model_unavailable")
    ),
)
def write_listing_text(body: ListingTextIn, request: Request) -> ListingTextOut:
    """Write the title and description in both languages with one model call, retried once
    when the answer breaks the rules (LT-1 to LT-7)."""
    state = request.app.state
    bedrock: BedrockClient = state.bedrock
    band = age_band(body.car, body.today)
    facts_text = render_facts(body, band)
    allowed = allowed_numbers(facts_text)
    edit = grounded_edit(body.edit, allowed)
    # LT-7: one trace per request; the facts hold no plate, VIN or seller.
    metadata = {"request_id": get_request_id(), "age_band": band.value}
    if body.edit is not None:
        metadata["edit"] = "rewrite" if edit is not None and edit.current is not None else "fresh"
    trace = bedrock.tracer.start_trace("listing_text", metadata=metadata, input_data=facts_text)
    problems: list[str] = []
    for attempt in range(1, MAX_ATTEMPTS + 1):
        call = ModelCall(
            model_id=state.listing_text_model_id,
            system=SYSTEM_PROMPT,
            content=user_content(facts_text, problems, edit),
            reply_schema=REPLY_SCHEMA,
            max_tokens=MAX_OUTPUT_TOKENS,
            effort=EFFORT,
        )
        reply = _ask_model(bedrock, call, trace, attempt)
        text, problems = checked_listing_text(reply.output, allowed)
        if text is not None:
            bedrock.tracer.end(trace, output=text.model_dump())
            return text
        log.warning("listing text rejected", extra={"attempt": attempt, "problems": problems})

    bedrock.tracer.end(trace, metadata={"problems": problems}, error="listing_text_invalid")
    raise ProblemError(
        502, "listing_text_invalid", "The model's listing text broke the house rules twice."
    )


def _ask_model(bedrock: BedrockClient, call: ModelCall, trace: Any, attempt: int) -> ModelReply:
    try:
        return bedrock.ask_json(call, trace, f"write listing text, attempt {attempt}")
    except (ModelUnavailable, ClientError, BotoCoreError) as exc:
        # LT-6: a Bedrock error that is not retried (a refused request) is unavailable too.
        bedrock.tracer.end(trace, error=type(exc).__name__)
        raise ProblemError(
            503,
            "model_unavailable",
            "Bedrock is throttling or unavailable. Try again later.",
            headers={"Retry-After": str(RETRY_AFTER_SECONDS)},
        ) from exc


def car_age_years(car: ListingTextCar, today: date) -> int:
    """Whole years from the first registration to `today`. The registry gives the month
    only; a card without it counts from January of the model year."""
    if car.first_registration:
        year, month = (int(part) for part in car.first_registration.split("-"))
    else:
        year, month = car.year, 1
    months = (today.year - year) * 12 + (today.month - month)
    return max(months, 0) // 12


def age_band(car: ListingTextCar, today: date) -> AgeBand:
    """LT-4, computed here so the model never has to judge the car's age."""
    if car.never_tested:
        return AgeBand.new
    years = car_age_years(car, today)
    if years < 3:
        return AgeBand.new
    if years <= 8:
        return AgeBand.mid
    return AgeBand.older


def render_facts(body: ListingTextIn, band: AgeBand) -> str:
    """The facts as the model reads them (LT-2, LT-3): the car, the mileage and the age.
    Hebrew stays as it is, so the only digits in the text are the facts' own."""
    facts = {
        "car": body.car.model_dump(mode="json", exclude_none=True),
        "mileage_km": body.mileage,
        "age_years": car_age_years(body.car, body.today),
        "age_band": band.value,
        "today": body.today.isoformat(),
    }
    return json.dumps(facts, ensure_ascii=False, indent=2)


def grounded_edit(edit: ListingTextEdit | None, allowed: set[str]) -> ListingTextEdit | None:
    """The edit without a current copy that holds numbers the facts do not: that copy was
    written for other facts and must not carry them into this text."""
    if edit is None or edit.current is None:
        return edit
    current = ListingTextOut.model_validate(edit.current.model_dump())
    if unsupported_numbers(current, allowed):
        return edit.model_copy(update={"current": None})
    return edit


def user_content(
    facts_text: str, problems: list[str], edit: ListingTextEdit | None = None
) -> list[dict[str, Any]]:
    """The facts as data (NF-25), then any seller request with the copy it rewrites; on the
    retry, also why the first answer was rejected."""
    content = [{"type": "text", "text": f"<facts>\n{facts_text}\n</facts>"}]
    if edit is not None:
        if edit.current is not None:
            current = json.dumps(edit.current.model_dump(), ensure_ascii=False, indent=2)
            content.append({"type": "text", "text": f"<current_copy>\n{current}\n</current_copy>"})
        content.append(
            {"type": "text", "text": f"<seller_request>\n{edit.instruction}\n</seller_request>"}
        )
    if problems:
        reasons = "\n".join(f"- {problem}" for problem in problems)
        content.append(
            {
                "type": "text",
                "text": "Your previous answer was rejected for breaking these rules. "
                f"Write the listing again and keep every rule.\n{reasons}",
            }
        )
    return content


def allowed_numbers(facts_text: str) -> set[str]:
    """Every digit run in the facts: the year, the mileage, the engine size, the dates."""
    return set(re.findall(r"\d+", facts_text))


def checked_listing_text(
    output: dict[str, Any] | None, allowed: set[str]
) -> tuple[ListingTextOut | None, list[str]]:
    """The reply as a listing text, or None with the reasons it fails LT-5 or the schema."""
    if output is None:
        return None, ["the answer was not a JSON object in the response format"]
    try:
        text = ListingTextOut.model_validate(output)
    except ValidationError:
        return None, ["the answer did not follow the response format"]
    problems = listing_text_problems(text, allowed)
    return (None, problems) if problems else (text, [])


def listing_text_problems(text: ListingTextOut, allowed: set[str]) -> list[str]:
    """LT-5, for each of the four texts."""
    problems: list[str] = []
    for part, (shortest, longest) in TEXT_LENGTHS.items():
        for language in LANGUAGES:
            name = f"{part}.{language}"
            value: str = getattr(getattr(text, part), language)
            if not shortest <= len(value) <= longest:
                problems.append(
                    f"{name} is {len(value)} characters; it must be {shortest} to {longest}"
                )
            problems += [f"{name} {problem}" for problem in content_problems(value, allowed)]
    return problems


def content_problems(value: str, allowed: set[str]) -> list[str]:
    problems = []
    if "!" in value:
        problems.append("has an exclamation mark")
    if EMOJI.search(value):
        problems.append("has an emoji")
    if any(unicodedata.category(character) == "Sc" for character in value):
        problems.append("has a currency sign")
    if LONG_DIGIT_RUN.search(value):
        problems.append("has a run of 7 or more digits")
    unsupported = numbers_not_in_facts(value, allowed)
    if unsupported:
        problems.append(f"has numbers the facts do not hold: {', '.join(unsupported)}")
    return problems


def numbers_not_in_facts(value: str, allowed: set[str]) -> list[str]:
    """The numbers of four digits or more in a text that the facts do not hold."""
    return [
        number
        for number in (match.replace(",", "") for match in NUMBER.findall(value))
        if len(number) >= CHECKED_NUMBER_DIGITS and number not in allowed
    ]


def unsupported_numbers(text: ListingTextOut, allowed: set[str]) -> list[str]:
    return [
        number
        for part in (text.title, text.description)
        for value in (part.he, part.en)
        for number in numbers_not_in_facts(value, allowed)
    ]
