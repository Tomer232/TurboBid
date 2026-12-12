"""Find me a car (spec 015a): `POST /internal/v1/find/filters`.

One model call turns a visitor's words into the F-1 filter set, a free-text `query`, the
request's `language` and its `intent` (spec 024 SA-1). The model sees only the visitor's
text (NF-24), and its reply can only ever become F-1 values, each validated here (NF-25).
Nothing is stored in the database; a validated parse is remembered in memory for ten
minutes, so the same words again make no model call (`query_cache`).
"""

from __future__ import annotations

import logging
from enum import StrEnum
from typing import Any

from botocore.exceptions import BotoCoreError, ClientError
from fastapi import APIRouter, Request
from pydantic import ValidationError
from tb_common.errors import ProblemError
from tb_common.openapi import errors

from agent.bedrock import BedrockClient, ModelCall, ModelUnavailable
from agent.document_model import load_prompt
from agent.find_interpretation import EXTRA_REPLY_PROPERTIES, interpretation_of_reply
from agent.problems import RETRY_AFTER_SECONDS
from agent.query_cache import ExpiringCache, query_key
from agent.schemas import (
    BadgeName,
    BodyType,
    DroppedFilter,
    FindFilters,
    FindFiltersIn,
    FindFiltersOut,
    Fuel,
    Gearbox,
    Intent,
    Language,
)

log = logging.getLogger("agent.find_filters")

router = APIRouter(tags=["find"])

SYSTEM_PROMPT = load_prompt("find_filters.md")
# Spec 015 cost line: capped at 1000 tokens, thinking included, about $0.02 a request.
MAX_OUTPUT_TOKENS = 1000
EFFORT = "low"
LANGUAGES = {language.value for language in Language}
# Reply keys that are not F-1 filters.
NOT_FILTERS = {"query", "language", "intent", *EXTRA_REPLY_PROPERTIES}


def _any_of(values: type[StrEnum]) -> dict[str, Any]:
    return {"type": "array", "items": {"type": "string", "enum": [v.value for v in values]}}


# FA-1: F-1 plus `query`, `language` and `intent` (spec 024 SA-1). Spec 050.2 moves F-1's
# numbers into `bounds`, worded as the visitor worded them, and adds the conditions F-1 has
# no field for. Bedrock rejected even 19 optional fields for grammar size. Keep every
# object fixed in shape and remove absence markers before validating the public filters.
REPLY_PROPERTIES: dict[str, Any] = {
    "body_type": _any_of(BodyType),
    "fuel": _any_of(Fuel),
    "gearbox": {"type": "string", "enum": ["none", *(g.value for g in Gearbox)]},
    "make": {"type": "string"},
    "min_seller_level": {"type": "integer"},
    "no_red": {"type": "boolean"},
    "green": _any_of(BadgeName),
    **EXTRA_REPLY_PROPERTIES,
    "query": {"type": "string"},
    "language": {"type": "string", "enum": sorted(LANGUAGES)},
    "intent": {"type": "string", "enum": [i.value for i in Intent]},
}
REPLY_SCHEMA: dict[str, Any] = {
    "type": "object",
    "properties": REPLY_PROPERTIES,
    "required": list(REPLY_PROPERTIES),
    "additionalProperties": False,
}


def _conditions(values: dict[str, Any], properties: dict[str, Any]) -> dict[str, Any]:
    """Keep malformed values for FA-3, including empty lists on scalar fields."""
    kept = {}
    for name, value in values.items():
        if value == [] and properties.get(name, {}).get("type") == "array":
            continue
        if name in ("gearbox", "category", "exclude_category") and value == "none":
            continue
        if name == "make" and value == "":
            continue
        if name == "min_seller_level" and value == -1:
            continue
        if name == "no_red" and value is False:
            continue
        if name == "prefer" and "prefer" in properties and isinstance(value, dict):
            value = _conditions(value, properties["prefer"]["properties"])
        if name == "ambiguity" and isinstance(value, dict):
            if value.get("kind") == "none":
                continue
            if value.get("kind") == "gearbox_conflict":
                value = {"kind": "gearbox_conflict"}
        kept[name] = value
    return kept


@router.post(
    "/find/filters",
    response_model=FindFiltersOut,
    response_model_exclude_unset=True,
    responses=errors(
        (422, "validation_error"), (502, "find_model_invalid"), (503, "find_unavailable")
    ),
)
def fill_find_filters(body: FindFiltersIn, request: Request) -> FindFiltersOut:
    """Fill the F-1 filters from the visitor's words with one model call (FA-1 to FA-5)."""
    state = request.app.state
    bedrock: BedrockClient = state.bedrock
    # FA-4: one trace per request, a remembered parse included; no user id reaches Langfuse.
    trace = bedrock.tracer.start_trace("find_filters", input_data=body.text)
    cache: ExpiringCache[FindFiltersOut] = state.find_filters_cache
    cache_key = (state.find_model_id, query_key(body.text))
    remembered = cache.get(cache_key)
    if remembered is not None:
        _end_trace(bedrock, trace, remembered, cache="hit")
        return remembered
    call = ModelCall(
        model_id=state.find_model_id,
        system=SYSTEM_PROMPT,
        content=[{"type": "text", "text": f"<request>{body.text}</request>"}],
        reply_schema=REPLY_SCHEMA,
        max_tokens=MAX_OUTPUT_TOKENS,
        effort=EFFORT,
    )
    try:
        reply = bedrock.ask_json(call, trace, "fill filters")
    except (ModelUnavailable, ClientError, BotoCoreError) as exc:
        # FA-5: a Bedrock error that is not retried (a refused request) is unavailable too.
        if isinstance(exc, ClientError):
            code = exc.response.get("Error", {}).get("Code")
            log.warning("Bedrock refused find filters", extra={"provider_code": code})
        bedrock.tracer.end(trace, error=type(exc).__name__)
        raise ProblemError(
            503,
            "find_unavailable",
            "Bedrock is throttling or unavailable. Try again later.",
            headers={"Retry-After": str(RETRY_AFTER_SECONDS)},
        ) from exc

    result = find_filters_of_reply(reply.output)
    if result is None:
        bedrock.tracer.end(trace, output=reply.output, error="find_model_invalid")
        raise ProblemError(
            502, "find_model_invalid", "The model's reply did not follow the filter schema."
        )
    # A `sell` request talks about the visitor's own car: it is no search to repeat.
    if result.intent == Intent.find:
        cache.put(cache_key, result)
    _end_trace(bedrock, trace, result, cache="miss")
    return result


def _end_trace(bedrock: BedrockClient, trace: Any, result: FindFiltersOut, cache: str) -> None:
    """A hit has no generation inside the trace, so it carries no tokens of its own."""
    bedrock.tracer.end(
        trace,
        output=result.model_dump(mode="json", exclude_unset=True),
        metadata={"cache": cache},
    )


def find_filters_of_reply(output: dict[str, Any] | None) -> FindFiltersOut | None:
    """FA-3: the reply's filters, without any whose value fails F-1. None when the reply is
    not a JSON object with a string `query` and a known `language`."""
    if output is None:
        return None
    query = output.get("query")
    language = output.get("language")
    if not isinstance(query, str) or language not in LANGUAGES:
        return None
    output = _conditions(output, REPLY_PROPERTIES)
    interpretation = interpretation_of_reply(output)
    # A null filter is the same as an absent one. A number from `bounds` wins over the same
    # F-1 field given directly, as a reply from before spec 050.2 would give it.
    filter_values = {
        k: v for k, v in output.items() if k not in NOT_FILTERS and v is not None
    } | interpretation.numeric_filters
    kept: dict[str, Any] = {}
    dropped: list[DroppedFilter] = []
    for name, value in filter_values.items():
        if _is_valid_filter(name, value):
            kept[name] = value
        else:
            log.warning("find filter dropped", extra={"field": name, "value": value})
            dropped.append(DroppedFilter(field=name, value=value))
    return FindFiltersOut(
        filters=FindFilters.model_validate(kept),
        query=query,
        language=Language(language),
        intent=intent_of_reply(output.get("intent")),
        dropped=dropped + interpretation.dropped,
        **interpretation.spec_050_fields(),
    )


def intent_of_reply(value: Any) -> Intent:
    """SA-1: a missing or unknown intent is `find`, so the route is never less reliable
    than it was before the intent existed."""
    try:
        return Intent(value)
    except ValueError:
        log.warning("find intent unknown", extra={"value": value})
        return Intent.find


def _is_valid_filter(name: str, value: Any) -> bool:
    """A field unknown to F-1 fails too: `FindFilters` forbids extra fields."""
    try:
        FindFilters.model_validate({name: value})
    except ValidationError:
        return False
    return True
