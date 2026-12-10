"""The Hebrew wording of one assistant search (spec 008 QB-3a).

Most documents are Hebrew, so a search in English alone can miss the page that answers the
question. One small model call puts the search text, and nothing else, into Hebrew. The
search never waits long for it nor fails because of it: after TIMEOUT_SECONDS, on a Bedrock
error or on an empty reply, the caller searches with the original text alone.
"""

from __future__ import annotations

import logging
from concurrent.futures import ThreadPoolExecutor
from contextvars import copy_context
from typing import Any

from botocore.exceptions import BotoCoreError, ClientError

from agent.bedrock import BedrockClient, ModelCall, ModelUnavailable
from agent.document_model import load_prompt

log = logging.getLogger("agent.query_translation")

SYSTEM_PROMPT = load_prompt("query_translation.md")
# Spec 008 cost line: at most 200 output tokens per translation.
MAX_OUTPUT_TOKENS = 200
EFFORT = "low"
TIMEOUT_SECONDS = 2.0

REPLY_SCHEMA: dict[str, Any] = {
    "type": "object",
    "properties": {"text": {"type": "string"}},
    "required": ["text"],
    "additionalProperties": False,
}


def hebrew_query(
    bedrock: BedrockClient, model_id: str, query: str, trace_parent: Any | None
) -> str | None:
    """`query` in Hebrew, traced as a generation inside `trace_parent`. None, with a warning
    in the log, when the translation fails, times out or comes back empty."""
    call = ModelCall(
        model_id=model_id,
        system=SYSTEM_PROMPT,
        content=[{"type": "text", "text": query}],
        reply_schema=REPLY_SCHEMA,
        max_tokens=MAX_OUTPUT_TOKENS,
        effort=EFFORT,
        thinking=False,
    )
    # A thread of its own lets the search stop waiting after TIMEOUT_SECONDS; a late reply
    # is dropped. The copied context keeps the question's Langfuse session (QB-12).
    executor = ThreadPoolExecutor(max_workers=1)
    translation = executor.submit(
        copy_context().run, bedrock.ask_json, call, trace_parent, "translate query"
    )
    executor.shutdown(wait=False)
    try:
        reply = translation.result(timeout=TIMEOUT_SECONDS)
    except (TimeoutError, ModelUnavailable, ClientError, BotoCoreError) as exc:
        log.warning(
            "query translation failed; searching with the original query alone",
            extra={"error": type(exc).__name__},
        )
        return None
    hebrew = (reply.output or {}).get("text")
    if not isinstance(hebrew, str) or not hebrew.strip():
        log.warning(
            "query translation came back empty; searching with the original query alone",
            extra={"stop_reason": reply.stop_reason},
        )
        return None
    return hebrew.strip()
