"""Find's filters route for a watch: spec 056I (watch these cars).

A `purpose: watch` parse is the same single model call as a search, but none of the
visitor's words, the model's reply or the values it echoes reach Langfuse, the logs or
the shared parse cache. Its trace still carries the model, the tokens and the status.
Bedrock and Langfuse are fakes (NF-34).
"""

from __future__ import annotations

import json
import logging
from typing import Any

import pytest
from agent.tracing import Tracer
from agent_testkit import DOCUMENT_MODEL_ID, NOT_JSON, FakeLangfuse, throttling_error

URL = "/internal/v1/find/filters"
# Every word below that could leak carries this marker, so one substring check finds a leak.
MARKER = "ZQX"
WATCH_TEXT = f"{MARKER} quiet family car, automatic, up to 80 thousand"


def model_reply(query: str = f"{MARKER} quiet", intent: str = "find", **filters: Any) -> dict:
    return {
        "conditions": json.dumps(filters),
        "query": query,
        "language": "en",
        "intent": intent,
    }


def everything_traced(langfuse: FakeLangfuse) -> str:
    """Every value any observation was started or updated with, at any depth."""

    def observed(observation: Any) -> list[Any]:
        values = [observation.started, *observation.updates]
        for child in observation.children:
            values += observed(child)
        return values

    return repr([observed(observation) for observation in langfuse.observations])


def everything_logged(caplog: pytest.LogCaptureFixture) -> str:
    return repr([(record.getMessage(), vars(record)) for record in caplog.records])


@pytest.fixture
def langfuse(bedrock, install_bedrock) -> FakeLangfuse:
    fake = FakeLangfuse()
    install_bedrock(bedrock, Tracer(fake))
    return fake


def watch(client, text: str = WATCH_TEXT):
    return client.post(URL, json={"text": text, "purpose": "watch"})


def test_watch_success_traces_no_words_but_keeps_model_usage_and_status(
    client, bedrock, langfuse, caplog
):
    """056I: the reply's filters reach the caller; the trace holds a placeholder for the
    words, the prompt and the reply, plus the model, tokens and which filters were read."""
    bedrock.replies = [model_reply(max_price=73519, gearbox="automatic")]

    with caplog.at_level(logging.DEBUG):
        resp = watch(client)

    assert resp.status_code == 200, resp.text
    body = resp.json()
    assert body["filters"] == {"max_price": 73519, "gearbox": "automatic"}
    assert body["query"] == f"{MARKER} quiet"
    assert len(bedrock.message_calls) == 1
    assert MARKER in json.dumps(bedrock.message_calls[0]["messages"])

    (trace,) = langfuse.observations
    assert trace.started["name"] == "find_filters"
    assert trace.started["input"] == "[watch]"
    assert trace.started["metadata"] == {"purpose": "watch"}
    (output_update,) = [update for update in trace.updates if "output" in update]
    assert output_update["output"] == {
        "filters": ["gearbox", "max_price"],
        "language": "en",
        "intent": "find",
        "dropped": 0,
    }
    assert {"metadata": {"cache": "off"}} in trace.updates
    assert not any(update.get("level") == "ERROR" for update in trace.updates)
    (generation,) = trace.children
    assert generation.started["model"] == DOCUMENT_MODEL_ID
    assert generation.started["input"]["request"] == "[watch]"
    assert {"usage_details": {"input": 1200, "output": 300}} in generation.updates
    assert not any("output" in update for update in generation.updates)
    assert generation.ended and trace.ended

    assert MARKER not in everything_traced(langfuse)
    assert "73519" not in everything_traced(langfuse)
    assert MARKER not in everything_logged(caplog)


def test_watch_is_never_remembered_or_answered_from_memory(client, bedrock, langfuse):
    """056I: a watch's words never enter the shared parse cache, nor are they answered
    from it; each parse is exactly one model call, and a search still caches as before."""
    reply = model_reply(max_price=80000)
    bedrock.replies = [reply, reply, reply, reply]

    assert watch(client).status_code == 200
    assert watch(client).status_code == 200
    assert len(bedrock.message_calls) == 2

    assert client.post(URL, json={"text": WATCH_TEXT}).status_code == 200
    assert len(bedrock.message_calls) == 3

    # The search above is remembered, yet the same words as a watch still ask the model.
    assert watch(client).status_code == 200
    assert len(bedrock.message_calls) == 4
    assert client.post(URL, json={"text": WATCH_TEXT}).status_code == 200
    assert len(bedrock.message_calls) == 4


def test_watch_dropped_values_reach_the_caller_but_not_the_logs_or_trace(
    client, bedrock, langfuse, caplog
):
    """056I with FA-3: an invalid value is still dropped and named to the caller, but its
    value, which can echo the words, stays out of the logs and Langfuse."""
    bedrock.replies = [model_reply(max_price=80000, gearbox=f"{MARKER}-cvt", intent="other")]

    with caplog.at_level(logging.DEBUG):
        resp = watch(client)

    assert resp.status_code == 200, resp.text
    assert resp.json()["dropped"] == [{"field": "gearbox", "value": f"{MARKER}-cvt"}]
    dropped_logs = [r for r in caplog.records if r.getMessage() == "find filter dropped"]
    assert [record.field for record in dropped_logs] == ["gearbox"]
    assert not hasattr(dropped_logs[0], "value")
    assert any(r.getMessage() == "find intent unknown" for r in caplog.records)
    assert MARKER not in everything_logged(caplog)
    assert MARKER not in everything_traced(langfuse)


def test_watch_invalid_reply_is_traced_as_an_error_without_the_reply(
    client, bedrock, langfuse, caplog
):
    """056I with FA-4: a reply outside the schema is 502 find_model_invalid; the trace
    keeps the error status and tokens, not the reply."""
    bedrock.replies = [{"query": f"{MARKER} quiet", "language": "xx", "conditions": "{}"}]

    with caplog.at_level(logging.DEBUG):
        resp = watch(client)

    assert resp.status_code == 502
    assert resp.json()["code"] == "find_model_invalid"
    assert MARKER not in resp.text
    (trace,) = langfuse.observations
    assert {"level": "ERROR", "status_message": "find_model_invalid"} in trace.updates
    assert not any("output" in update for update in trace.updates)
    (generation,) = trace.children
    assert {"usage_details": {"input": 1200, "output": 300}} in generation.updates
    assert MARKER not in everything_traced(langfuse)
    assert MARKER not in everything_logged(caplog)


def test_watch_reply_that_is_not_json_is_find_model_invalid(client, bedrock, langfuse):
    bedrock.replies = [NOT_JSON]

    resp = watch(client)

    assert resp.status_code == 502
    assert "I cannot help" not in everything_traced(langfuse)


def test_watch_bedrock_failure_is_find_unavailable_without_the_words(
    client, bedrock, langfuse, caplog
):
    """056I with FA-5: throttling is 503 find_unavailable after the usual retries; the
    trace and logs keep the failure status and no words."""
    bedrock.messages_fail_always = throttling_error()

    with caplog.at_level(logging.DEBUG):
        resp = watch(client)

    assert resp.status_code == 503
    assert resp.json()["code"] == "find_unavailable"
    assert len(bedrock.message_calls) == 4
    (trace,) = langfuse.observations
    assert {"level": "ERROR", "status_message": "ModelUnavailable"} in trace.updates
    (generation,) = trace.children
    assert {"level": "ERROR", "status_message": "ai_unavailable"} in generation.updates
    assert generation.started["model"] == DOCUMENT_MODEL_ID
    assert MARKER not in everything_traced(langfuse)
    assert MARKER not in everything_logged(caplog)


def test_search_purpose_is_the_default_and_keeps_its_trace(client, bedrock, langfuse):
    """056I: `purpose: search` is the same as no purpose: the words and the reply are
    traced and the parse is remembered, as before."""
    bedrock.replies = [model_reply(max_price=80000)]

    resp = client.post(URL, json={"text": WATCH_TEXT, "purpose": "search"})
    again = client.post(URL, json={"text": WATCH_TEXT})

    assert resp.status_code == again.status_code == 200
    assert resp.json() == again.json()
    assert len(bedrock.message_calls) == 1
    first, second = langfuse.observations
    assert first.started["input"] == second.started["input"] == WATCH_TEXT
    assert first.started["metadata"] == {}
    assert MARKER in repr(first.children[0].started["input"])
    assert {"metadata": {"cache": "miss"}} in first.updates
    assert {"metadata": {"cache": "hit"}} in second.updates


@pytest.mark.parametrize("purpose", ["sell", "", None, 1])
def test_unknown_purpose_is_a_validation_error(client, bedrock, purpose):
    resp = client.post(URL, json={"text": WATCH_TEXT, "purpose": purpose})

    assert resp.status_code == 422
    assert resp.json()["code"] == "validation_error"
    assert MARKER not in resp.text
    assert bedrock.message_calls == []
