"""Find me a car (spec 015a): `POST /internal/v1/find/filters`.

One model call turns a visitor's words into the F-1 filter set, a free-text `query`, the
request's `language` and its `intent` (spec 024 SA-1). The model sees only the visitor's
text (NF-24), and its reply can only ever become F-1 values, each validated here (NF-25).
Nothing is stored in the database; a validated parse is remembered in memory for ten
minutes, so the same words again make no model call (`query_cache`).

A `watch` parse (056I) keeps none of the visitor's words: its trace holds a placeholder in
place of the words, the prompt and the reply, it is never remembered or answered from
memory, and its logs carry no reply values. It is still one trace with the generation's
model, tokens and status.
"""

from __future__ import annotations

import json
import logging
import math
from enum import StrEnum
from typing import Any

from botocore.exceptions import BotoCoreError, ClientError
from fastapi import APIRouter, Request
from pydantic import ValidationError
from tb_common.errors import ProblemError
from tb_common.find_catalog import SIGNALS, find_keys
from tb_common.openapi import errors
from tb_common.vehicle_catalog import vehicle_catalog

from agent.bedrock import BedrockClient, ModelCall, ModelUnavailable
from agent.document_model import load_prompt
from agent.find_equipment import equipment_disagreement, roof_checks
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
    FindPurpose,
    Fuel,
    Gearbox,
    Intent,
    Language,
    UnsupportedRequest,
    UnsupportedTopic,
)

log = logging.getLogger("agent.find_filters")

router = APIRouter(tags=["find"])

# Spec 015 cost line: capped at 1000 tokens, thinking included, about $0.02 a request.
MAX_OUTPUT_TOKENS = 1000
EFFORT = "low"
LANGUAGES = {language.value for language in Language}
# Reply keys that are not F-1 filters.
NOT_FILTERS = {"query", "language", "intent", *EXTRA_REPLY_PROPERTIES}
# 056I: what a watch's trace shows in place of its words; listing-service stores the same.
WATCH_PLACEHOLDER = "[watch]"


def _any_of(values: type[StrEnum]) -> dict[str, Any]:
    return {"type": "array", "items": {"type": "string", "enum": [v.value for v in values]}}


# Bedrock cannot compile the full filter grammar, even with every field required.
# Describe the sparse object in the prompt and validate its contents in Python.
CONDITION_SCHEMA: dict[str, Any] = {
    "type": "object",
    "properties": {
        "body_type": _any_of(BodyType),
        "fuel": _any_of(Fuel),
        "gearbox": {"type": "string", "enum": [g.value for g in Gearbox]},
        "make": {"type": "string"},
        "min_seller_level": {"type": "integer"},
        "no_red": {"type": "boolean"},
        "green": _any_of(BadgeName),
        **EXTRA_REPLY_PROPERTIES,
    },
    "additionalProperties": False,
}


def catalog_vocabulary() -> str:
    """063C: the compact bilingual vocabulary of the catalog keys a request may name, and
    the reviewed signals with what each one scores."""
    catalog = vehicle_catalog()
    fields = [entry for entry in catalog.parser_vocabulary() if entry["key"] in find_keys()]
    signals = [
        {"id": signal.id, "en": signal.label.en, "he": signal.label.he}
        for signal in catalog.signals
        if signal.id in SIGNALS
    ]
    compact = {"catalog_keys": fields, "signals": signals}
    return json.dumps(compact, ensure_ascii=False, separators=(",", ":"))


SYSTEM_PROMPT = (
    load_prompt("find_filters.md").replace("{catalog_vocabulary}", catalog_vocabulary())
    + "\n"
    + json.dumps(CONDITION_SCHEMA, separators=(",", ":"))
)
# A remembered parse is valid for one prompt, one set of signals and one dictionary
# revision only (063C, 065F, 065P).
PARSER_VERSION = f"065P.1/{vehicle_catalog().revision}"
REPLY_SCHEMA: dict[str, Any] = {
    "type": "object",
    "properties": {
        "conditions": {"type": "string"},
        "query": {"type": "string"},
        "language": {"type": "string", "enum": sorted(LANGUAGES)},
        "intent": {"type": "string", "enum": [i.value for i in Intent]},
    },
    "required": ["conditions", "query", "language", "intent"],
    "additionalProperties": False,
}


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
    watch = body.purpose == FindPurpose.watch
    # FA-4: one trace per request, a remembered parse included; no user id reaches Langfuse.
    trace = bedrock.tracer.start_trace(
        "find_filters",
        input_data=WATCH_PLACEHOLDER if watch else body.text,
        metadata={"purpose": FindPurpose.watch.value} if watch else None,
    )
    cache: ExpiringCache[FindFiltersOut] = state.find_filters_cache
    cache_key = (state.find_model_id, PARSER_VERSION, query_key(body.text))
    remembered = None if watch else cache.get(cache_key)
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
        trace_content=not watch,
        trace_input={"system": SYSTEM_PROMPT, "request": WATCH_PLACEHOLDER} if watch else None,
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

    result = find_filters_of_reply(reply.output, log_values=not watch)
    if result is not None:
        result = cross_checked(body.text, result)
    if result is None:
        output = None if watch else reply.output
        bedrock.tracer.end(trace, output=output, error="find_model_invalid")
        raise ProblemError(
            502, "find_model_invalid", "The model's reply did not follow the filter schema."
        )
    if watch:
        _end_watch_trace(bedrock, trace, result)
        return result
    # A `sell` request talks about the visitor's own car: it is no search to repeat.
    if result.intent == Intent.find:
        cache.put(cache_key, result)
    _end_trace(bedrock, trace, result, cache="miss")
    return result


def cross_checked(text: str, result: FindFiltersOut) -> FindFiltersOut:
    """063C: the reading checked against the words' own equipment and roof phrases. A
    disagreement about a requirement becomes the one question; nothing is parsed again."""
    if result.intent != Intent.find:
        return result
    question, unsupported = roof_checks(
        text, result.filters, result.constraints, result.preferences, result.unsupported
    )
    question = question or equipment_disagreement(text, result.constraints, result.preferences)
    update: dict[str, Any] = {}
    if unsupported:
        update["unsupported"] = [*result.unsupported, *unsupported]
    if question is not None and result.ambiguity is None:
        log.info("find reading asked about", extra={"kind": question.kind.value})
        update["ambiguity"] = question
    return result.model_copy(update=update) if update else result


def _end_trace(bedrock: BedrockClient, trace: Any, result: FindFiltersOut, cache: str) -> None:
    """A hit has no generation inside the trace, so it carries no tokens of its own."""
    bedrock.tracer.end(
        trace,
        output=result.model_dump(mode="json", exclude_unset=True),
        metadata={"cache": cache},
    )


def _end_watch_trace(bedrock: BedrockClient, trace: Any, result: FindFiltersOut) -> None:
    """A watch's filter values and `query` can echo its words, so its trace keeps only
    which filters were read, in what language, and how many were dropped."""
    filled = result.filters.model_dump(exclude_none=True)
    bedrock.tracer.end(
        trace,
        output={
            "filters": sorted(filled),
            "language": result.language.value,
            "intent": result.intent.value,
            "dropped": len(result.dropped),
        },
        metadata={"cache": "off"},
    )


def _unique_keys(pairs: list[tuple[str, Any]]) -> dict[str, Any]:
    fields = dict(pairs)
    if len(fields) != len(pairs):
        raise ValueError("duplicate condition")
    return fields


def _finite_number(raw: str) -> float:
    value = float(raw)
    if not math.isfinite(value):
        raise ValueError("non-finite condition")
    return value


def _decode_conditions(raw: Any) -> dict[str, Any] | None:
    """Reject broken containers before the interpreter could treat them as absent."""
    if not isinstance(raw, str):
        return None
    try:
        fields = json.loads(
            raw,
            object_pairs_hook=_unique_keys,
            parse_float=_finite_number,
            parse_constant=_finite_number,
        )
    except (ValueError, RecursionError):
        return None
    if not isinstance(fields, dict) or fields.keys() & {"query", "language", "intent"}:
        return None
    for name in ("bounds", "unsupported", "catalog"):
        if name in fields and not isinstance(fields[name], list):
            return None
    prefer = fields.get("prefer", {})
    if not isinstance(prefer, dict):
        return None
    if any(not isinstance(prefer.get(name, []), list) for name in ("bounds", "catalog", "signals")):
        return None
    ambiguity = fields.get("ambiguity", {})
    if not isinstance(ambiguity, dict) or ambiguity.keys() - {"kind", "value", "unit", "thousands"}:
        return None
    if "value" in ambiguity and type(ambiguity["value"]) not in (int, float):
        return None
    if "thousands" in ambiguity and not isinstance(ambiguity["thousands"], bool):
        return None
    for item in fields.get("unsupported", []):
        if not isinstance(item, dict) or set(item) != {"topic", "required"}:
            return None
        if not isinstance(item["required"], bool):
            return None
    return fields


def find_filters_of_reply(
    output: dict[str, Any] | None, *, log_values: bool = True
) -> FindFiltersOut | None:
    """FA-3: the reply's filters, without any whose value fails F-1. None when the reply is
    not a JSON object with a string `query` and a known `language`. `log_values` False
    keeps the reply's values out of the logs."""
    if output is None:
        return None
    query = output.get("query")
    language = output.get("language")
    if not isinstance(query, str) or language not in LANGUAGES:
        return None
    conditions = _decode_conditions(output.get("conditions"))
    if conditions is None:
        return None
    interpretation = interpretation_of_reply(conditions, log_values=log_values)
    # A null filter is the same as an absent one. A number from `bounds` wins over the same
    # F-1 field given directly, as a reply from before spec 050.2 would give it.
    filter_values = {
        k: v for k, v in conditions.items() if k not in NOT_FILTERS and v is not None
    } | interpretation.numeric_filters
    kept: dict[str, Any] = {}
    dropped: list[DroppedFilter] = []
    for name, value in filter_values.items():
        if _is_valid_filter(name, value):
            kept[name] = value
        else:
            details = {"field": name} | ({"value": value} if log_values else {})
            log.warning("find filter dropped", extra=details)
            dropped.append(DroppedFilter(field=name, value=value))
    # A malformed hard filter must never become a broader search (048 S3).
    if dropped and not any(item.required for item in interpretation.unsupported):
        interpretation.unsupported.append(
            UnsupportedRequest(topic=UnsupportedTopic.other, required=True)
        )
    return FindFiltersOut(
        filters=FindFilters.model_validate(kept),
        query=query,
        language=Language(language),
        intent=intent_of_reply(output.get("intent"), log_values=log_values),
        dropped=dropped + interpretation.dropped,
        **interpretation.spec_050_fields(),
    )


def intent_of_reply(value: Any, *, log_values: bool = True) -> Intent:
    """SA-1: a missing or unknown intent is `find`, so the route is never less reliable
    than it was before the intent existed."""
    try:
        return Intent(value)
    except ValueError:
        log.warning("find intent unknown", extra={"value": value} if log_values else {})
        return Intent.find


def _is_valid_filter(name: str, value: Any) -> bool:
    """A field unknown to F-1 fails too: `FindFilters` forbids extra fields."""
    try:
        FindFilters.model_validate({name: value})
    except ValidationError:
        return False
    return True
