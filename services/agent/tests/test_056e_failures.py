"""056E E11: provider and retrieval failures end in a bounded, typed result, never an invented
answer, success or seller relay text.

Bedrock is the scripted fake. A failure the caller can retry is `503` with `Retry-After`; a
reply that does not fit the answer schema has no sentence to show (008b QB-4). The
listing-service and web halves of E11 (the localized Retry, the typed text kept, browse,
plate preview and bids working meanwhile) are tested by their owners (A3, D4, M5).
"""

from __future__ import annotations

import uuid
from typing import Any

import pytest
from agent_testkit import FakeMessage, seed_document_chunks, throttling_error
from botocore.exceptions import ReadTimeoutError
from test_056e_answer_corpus import body
from test_answers import call

ANSWERS = "/internal/v1/answers"
FIND = "/internal/v1/find/filters"
QUESTIONS = {"en": "Was the timing belt replaced?", "he": "האם הוחלפה רצועת הטיימינג?"}
FIND_TEXT = {"en": "manual sports car, 2 seats", "he": "רכב ספורט ידני, 2 מושבים"}


def timeout() -> ReadTimeoutError:
    return ReadTimeoutError(endpoint_url="https://bedrock-runtime.test")


def assert_retryable(resp: Any, code: str) -> None:
    assert resp.status_code == 503, resp.text
    assert resp.headers["content-type"].startswith("application/problem+json")
    assert resp.json()["code"] == code
    assert int(resp.headers["Retry-After"]) > 0
    assert "sentences" not in resp.json() and "filters" not in resp.json()


@pytest.mark.parametrize("language", ["en", "he"])
@pytest.mark.parametrize("failure", [throttling_error, timeout], ids=["throttling", "timeout"])
def test_e11_a_provider_that_keeps_failing_is_ai_unavailable(
    client, bedrock, language: str, failure
) -> None:
    bedrock.messages_fail_always = failure()

    resp = client.post(ANSWERS, json=body(uuid.uuid4(), QUESTIONS[language], language))

    assert_retryable(resp, "ai_unavailable")


@pytest.mark.parametrize("language", ["en", "he"])
def test_e11_a_retrieval_outage_is_ai_unavailable(client, bedrock, language: str) -> None:
    listing_id = uuid.uuid4()
    seed_document_chunks(client, uuid.uuid4(), listing_id, ["Timing belt replaced"])
    bedrock.fail_always = throttling_error()
    bedrock.replies = [call("search_chunks", query="timing belt")]

    resp = client.post(ANSWERS, json=body(listing_id, QUESTIONS[language], language))

    assert_retryable(resp, "ai_unavailable")


@pytest.mark.parametrize("language", ["en", "he"])
@pytest.mark.parametrize(
    "reply",
    [
        FakeMessage([]),
        FakeMessage([{"type": "text", "text": ""}]),
        FakeMessage([{"type": "text", "text": '{"outcome": "answer", "sentences": '}]),
        FakeMessage([{"type": "text", "text": "Your question was sent to the seller."}]),
    ],
    ids=["empty", "blank_text", "malformed_json", "prose_claiming_a_relay"],
)
def test_e11_an_empty_or_malformed_reply_shows_nothing(
    client, bedrock, language: str, reply: FakeMessage
) -> None:
    bedrock.replies = [reply]

    resp = client.post(ANSWERS, json=body(uuid.uuid4(), QUESTIONS[language], language))

    assert resp.status_code == 200, resp.text
    result = resp.json()
    assert result["outcome"] == "not_provided" and result["sentences"] == []
    assert "sent to the seller" not in resp.text


@pytest.mark.parametrize("language", ["en", "he"])
@pytest.mark.parametrize("failure", [throttling_error, timeout], ids=["throttling", "timeout"])
def test_e11_find_unavailable_is_retryable_and_holds_no_filters(
    client, bedrock, language: str, failure
) -> None:
    bedrock.messages_fail_always = failure()

    resp = client.post(FIND, json={"text": FIND_TEXT[language]})

    assert_retryable(resp, "find_unavailable")


@pytest.mark.parametrize("language", ["en", "he"])
@pytest.mark.parametrize(
    "reply",
    [FakeMessage([]), FakeMessage([{"type": "text", "text": "{not json"}])],
    ids=["empty", "malformed"],
)
def test_e11_a_malformed_find_reply_is_502_and_never_cached(
    client, bedrock, language: str, reply: FakeMessage
) -> None:
    bedrock.replies = [reply, reply]

    first = client.post(FIND, json={"text": FIND_TEXT[language]})
    second = client.post(FIND, json={"text": FIND_TEXT[language]})

    assert first.status_code == second.status_code == 502
    assert first.json()["code"] == "find_model_invalid"
    assert len(bedrock.message_calls) == 2
