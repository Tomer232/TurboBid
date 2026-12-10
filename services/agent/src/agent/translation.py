"""Translate user-written text (spec 040 part 040b): `POST /internal/v1/translations`.

One model call translates a buyer's question or a seller's reply into the site language,
under the rules in `prompts/translation.md` (TR-4). Nothing is stored.
"""

from __future__ import annotations

from typing import Any

from botocore.exceptions import BotoCoreError, ClientError
from fastapi import APIRouter, Request
from tb_common.errors import ProblemError
from tb_common.openapi import errors
from tb_common.request_id import get_request_id

from agent.bedrock import BedrockClient, ModelCall, ModelUnavailable
from agent.document_model import load_prompt
from agent.problems import RETRY_AFTER_SECONDS
from agent.schemas import Language, TranslationIn, TranslationOut

router = APIRouter(tags=["translation"])

SYSTEM_PROMPT = load_prompt("translation.md")
# Spec 040 cost line: at most about 1,000 tokens out, thinking included.
MAX_OUTPUT_TOKENS = 1000
EFFORT = "low"
LANGUAGE_NAMES = {Language.he: "Hebrew", Language.en: "English"}

REPLY_SCHEMA: dict[str, Any] = {
    "type": "object",
    "properties": {"text": {"type": "string"}},
    "required": ["text"],
    "additionalProperties": False,
}


@router.post(
    "/translations",
    response_model=TranslationOut,
    responses=errors((422, "validation_error"), (503, "model_unavailable")),
)
def translate(body: TranslationIn, request: Request) -> TranslationOut:
    """TR-4, TR-5: one model call, traced as `translation`."""
    state = request.app.state
    bedrock: BedrockClient = state.bedrock
    # The text is already public on the listing, so the trace may hold it (TR-5).
    trace = bedrock.tracer.start_trace(
        "translation",
        metadata={
            "request_id": get_request_id(),
            "target": body.target.value,
            "text_length": len(body.text),
        },
        input_data=body.text,
    )
    call = ModelCall(
        model_id=state.translation_model_id,
        system=SYSTEM_PROMPT,
        content=user_content(body),
        reply_schema=REPLY_SCHEMA,
        max_tokens=MAX_OUTPUT_TOKENS,
        effort=EFFORT,
    )
    try:
        reply = bedrock.ask_json(call, trace, "translate")
    except (ModelUnavailable, ClientError, BotoCoreError) as exc:
        bedrock.tracer.end(trace, error=type(exc).__name__)
        raise model_unavailable() from exc
    translation = (reply.output or {}).get("text")
    if not isinstance(translation, str) or not translation.strip():
        # A refusal or a cut-off reply leaves nothing to show; the user can press again.
        bedrock.tracer.end(trace, metadata={"stop_reason": reply.stop_reason}, error="no_text")
        raise model_unavailable()
    bedrock.tracer.end(trace, output=translation)
    return TranslationOut(text=translation)


def user_content(body: TranslationIn) -> list[dict[str, Any]]:
    """The target language as an instruction and the text as data (NF-25)."""
    language = LANGUAGE_NAMES[body.target]
    return [{"type": "text", "text": f"Translate into {language}.\n<text>\n{body.text}\n</text>"}]


def model_unavailable() -> ProblemError:
    return ProblemError(
        503,
        "model_unavailable",
        "The translation model is unavailable. Try again later.",
        headers={"Retry-After": str(RETRY_AFTER_SECONDS)},
    )
