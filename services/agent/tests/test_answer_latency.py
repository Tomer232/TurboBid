"""050.5 / NF-3, NF-13, NF-29. Scripted time, real answer graph, no live inference."""

from __future__ import annotations

import uuid
from collections.abc import Callable
from concurrent.futures import Future
from contextlib import closing
from typing import Any

import agent.answers
import agent.bedrock
import pytest
from agent.bedrock import BedrockClient, bedrock_runtime_client
from agent.tracing import Tracer
from agent_testkit import (
    AWS_REGION,
    FakeBedrockRuntime,
    FakeLangfuse,
    seed_document_chunks,
    throttling_error,
)
from botocore.exceptions import ClientError, NoCredentialsError, ReadTimeoutError
from fastapi.testclient import TestClient
from test_answers import ANSWERS_PATH, ask, call, final, question_body, tool_calls


class Clock:
    def __init__(self) -> None:
        self.seconds = 0.0

    def now(self) -> float:
        return self.seconds

    def advance(self, seconds: float) -> None:
        self.seconds += seconds


@pytest.fixture
def clock(
    monkeypatch: pytest.MonkeyPatch,
    bedrock: FakeBedrockRuntime,
    install_bedrock: Callable[..., BedrockClient],
) -> Clock:
    clock = Clock()
    monkeypatch.setattr(agent.answers, "monotonic", clock.now)
    monkeypatch.setattr(agent.bedrock, "monotonic", clock.now)
    client_backend = install_bedrock(bedrock, Tracer(FakeLangfuse()))
    monkeypatch.setattr(client_backend, "_sleep", clock.advance)
    return clock


def test_sdk_does_not_multiply_retries(_aws_env: None) -> None:
    """QB-11: inspect the effective SDK configuration without sending a request."""
    with closing(bedrock_runtime_client(AWS_REGION)) as runtime:
        assert runtime.meta.config.retries["total_max_attempts"] == 1


def test_configuration_failure_is_unavailable_without_retry(
    client: TestClient, bedrock: FakeBedrockRuntime
) -> None:
    """NF-3: retrying the same missing credentials cannot recover the question."""
    bedrock.messages_fail_always = NoCredentialsError()
    result = ask(client, question_body(uuid.uuid4()), status=503)
    assert result["code"] == "ai_unavailable"
    assert len(bedrock.message_calls) == 1


def test_pending_call_cancelled_at_deadline(
    client: TestClient, bedrock: FakeBedrockRuntime, clock: Clock, monkeypatch: pytest.MonkeyPatch
) -> None:
    """NF-3: a queued invocation must not start after the caller has given up."""

    class Pending(Future[Any]):
        def result(self, timeout: float | None = None) -> Any:
            assert timeout == 24
            clock.advance(timeout)
            raise TimeoutError

    pending = Pending()
    monkeypatch.setattr(agent.bedrock._ANSWER_CALLS, "submit", lambda invoke: pending)
    result = ask(client, question_body(uuid.uuid4()), status=503)
    assert result["code"] == "ai_unavailable"
    assert pending.cancelled()
    assert bedrock.message_calls == []


def test_retry_recovery_and_stages(
    client: TestClient, bedrock: FakeBedrockRuntime, clock: Clock, monkeypatch: pytest.MonkeyPatch
) -> None:
    """QB-11/12: measure guard, graph including backoff, and checks on one trace."""
    original_guard = agent.answers.listing_guard
    original_check = agent.answers.guarded_answer

    def guard(*args: Any) -> Any:
        clock.advance(0.004)
        return original_guard(*args)

    def check(*args: Any) -> Any:
        clock.advance(0.003)
        return original_check(*args)

    monkeypatch.setattr(agent.answers, "listing_guard", guard)
    monkeypatch.setattr(agent.answers, "guarded_answer", check)
    bedrock.replies = [
        throttling_error(),
        ClientError({"ResponseMetadata": {"HTTPStatusCode": 503}}, "InvokeModel"),
        ReadTimeoutError(endpoint_url="mock"),
        final("declined"),
    ]
    assert ask(client, question_body(uuid.uuid4()))["outcome"] == "declined"
    assert len(bedrock.message_calls) == 4
    (trace,) = client.app.state.bedrock.tracer.langfuse.observations
    assert {
        "metadata": {
            "guard_ms": 4,
            "assistant_ms": 3500,
            "checking_ms": 3,
            "total_ms": 3507,
            "model_steps": 1,
            "sources": 0,
        }
    } in trace.updates


@pytest.mark.parametrize("elapsed", [23.75, 24.25])
def test_exhaustion_then_new_question(
    client: TestClient,
    bedrock: FakeBedrockRuntime,
    clock: Clock,
    monkeypatch: pytest.MonkeyPatch,
    elapsed: float,
) -> None:
    """QA-11 / AC-23: neither a retry past the deadline nor a late seller handoff."""
    invoke = bedrock.invoke_model

    def slow_step(**kwargs: Any) -> Any:
        if len(bedrock.message_calls) == 1:
            clock.advance(elapsed)
        return invoke(**kwargs)

    monkeypatch.setattr(bedrock, "invoke_model", slow_step)
    bedrock.replies = [
        call("ask_seller"),
        throttling_error() if elapsed < 24 else final("declined"),
    ]
    listing = uuid.uuid4()
    response = client.post(ANSWERS_PATH, json=question_body(listing))
    assert response.status_code == 503
    assert response.json()["code"] == "ai_unavailable"
    assert response.headers["Retry-After"] == "10"
    assert len(bedrock.message_calls) == 2
    assert clock.now() == elapsed
    (trace,) = client.app.state.bedrock.tracer.langfuse.observations
    assert trace.ended and all(child.ended for child in trace.children)
    assert sum(child.started["name"] == "ask_seller" for child in trace.children) == 1
    bedrock.replies = [final("declined")]
    assert ask(client, question_body(listing))["outcome"] == "declined"


def test_repeat_search_embeds_once_per_answer(
    client: TestClient, bedrock: FakeBedrockRuntime
) -> None:
    """Q-7 / NF-13: repeated tools reuse a vector, never across questions."""
    search = ("search_chunks", {"query": "טיפול"})
    listing = uuid.uuid4()
    seed_document_chunks(client, uuid.uuid4(), listing, ["טיפול"])
    bedrock.calls.clear()
    for _ in range(2):
        bedrock.replies = [tool_calls(search, search), final("declined")]
        ask(client, question_body(listing, language="he"))
    assert bedrock.calls == ["טיפול", "טיפול"]


def test_optional_translation_has_no_background_retries(
    client: TestClient, bedrock: FakeBedrockRuntime
) -> None:
    """QB-3a: fallback searches the original once even when translation is throttled."""

    def throttle(query: str) -> str:
        raise throttling_error()

    bedrock.translator = throttle
    listing = uuid.uuid4()
    seed_document_chunks(client, uuid.uuid4(), listing, ["clutch"])
    bedrock.calls.clear()
    bedrock.replies = [call("search_chunks", query="clutch"), final("declined")]
    ask(client, question_body(listing))
    assert len(bedrock.translation_calls) == 1
    assert bedrock.calls == ["clutch"]
