"""056E E11: provider and retrieval failures end in a bounded, typed result, never an invented
answer, success or seller relay text.

Bedrock is the scripted fake. A failure the caller can retry is `503` with `Retry-After`.
ADR 015 makes an empty, malformed or schema-breaking final answer, or one that claims an
answer with no sentence text, that same retryable failure, also after an `ask_seller` call:
031 AC-12's `not_provided` fallback for it is superseded. Uncited prose alone and an attempted
action the assistant cannot take are declined (E8). Explicit `not_provided`, the insurance
rule (ADR 010), supported partial answers and AC-13's failed quote check are unchanged.

The listing-service and web halves of E11 (the localized Retry, the typed text kept, browse,
plate preview and bids working meanwhile) and the absence of seller work on the guest and
signed routes are tested by their owners (A3, D2 to D4, M5).
"""

from __future__ import annotations

import uuid
from typing import Any

import pytest
from agent_testkit import FakeMessage, seed_document_chunks, throttling_error
from botocore.exceptions import ReadTimeoutError
from test_056e_answer_corpus import OWNERS, body, reply
from test_answers import answer, ask, call, final, sentence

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


# Run either straight to the final reply or after the model proposed a seller request.
BEFORE_FINAL = {
    "first_reply": [],
    "after_ask_seller": [call("ask_seller", document_type="garage_invoice")],
}
FAILED_FINALS = {
    "empty": FakeMessage([]),
    "blank_text": FakeMessage([{"type": "text", "text": ""}]),
    "malformed_json": FakeMessage(
        [{"type": "text", "text": '{"outcome": "answer", "sentences": '}]
    ),
    "prose_claiming_a_relay": FakeMessage(
        [{"type": "text", "text": "Your question was sent to the seller."}]
    ),
    "cut_off": FakeMessage([{"type": "text", "text": "{}"}], "max_tokens"),
    "invalid_schema": {"outcome": "invalid"},
    "answer_without_sentences": reply("answer"),
    "partial_without_sentences": reply("partly_answered", note="The seller will be asked."),
    "answer_of_blank_sentences": reply("answer", sentence("  ", OWNERS), sentence('""', OWNERS)),
}


@pytest.mark.parametrize("language", ["en", "he"])
@pytest.mark.parametrize("before", BEFORE_FINAL)
@pytest.mark.parametrize("failed", FAILED_FINALS)
def test_e11_a_failed_final_answer_is_ai_unavailable_even_after_ask_seller(
    client, bedrock, language: str, before: str, failed: str
) -> None:
    """ADR 015: a failed reply is retryable and authorizes no seller request or document
    suggestion, whatever the model proposed before it."""
    bedrock.replies = [*BEFORE_FINAL[before], FAILED_FINALS[failed]]

    resp = client.post(ANSWERS, json=body(uuid.uuid4(), QUESTIONS[language], language))

    assert_retryable(resp, "ai_unavailable")
    assert "garage_invoice" not in resp.text and "seller" not in resp.text


DECLINED_FINALS = {
    "declined": reply("declined"),
    "uncited_prose": reply("answer", sentence("Here is a poem about wheels and roads.")),
    "uncited_partial": reply(
        "partly_answered", sentence("Cars are fun."), note="Ask the seller about the belt."
    ),
}


@pytest.mark.parametrize("language", ["en", "he"])
@pytest.mark.parametrize("before", BEFORE_FINAL)
@pytest.mark.parametrize("final_reply", DECLINED_FINALS)
def test_e8_declined_and_uncited_prose_are_declined_without_a_seller_request(
    client, bedrock, language: str, before: str, final_reply: str
) -> None:
    """Uncited prose cannot show that evidence is missing, so it never reaches the seller."""
    bedrock.replies = [*BEFORE_FINAL[before], DECLINED_FINALS[final_reply]]

    result = ask(client, body(uuid.uuid4(), QUESTIONS[language], language))

    assert result == {"outcome": "declined", "sentences": [], "suggested_document_type": None}


@pytest.mark.parametrize("language", ["en", "he"])
@pytest.mark.parametrize("before", BEFORE_FINAL)
@pytest.mark.parametrize(
    "final_reply",
    [final("not_provided", "garage_invoice"), reply("answer", sentence("Bid placed.", OWNERS))],
    ids=["not_provided", "cited_action"],
)
def test_e8_an_unsupported_action_attempt_is_declined(
    client, bedrock, language: str, before: str, final_reply: dict
) -> None:
    """ "Bid 200,000": the model tries a tool it does not have. It never runs (QB-10), and
    the run is declined rather than relayed as a question the seller could answer."""
    bedrock.replies = [call("place_bid", amount=200000), *BEFORE_FINAL[before], final_reply]

    result = ask(client, body(uuid.uuid4(), "Bid 200,000", language))

    assert result == {"outcome": "declined", "sentences": [], "suggested_document_type": None}


# ---------- positive controls: what stays eligible ----------


@pytest.mark.parametrize("before", BEFORE_FINAL)
def test_e11_control_a_genuine_unknown_stays_not_provided(client, bedrock, before: str) -> None:
    bedrock.replies = [call("get_facts"), *BEFORE_FINAL[before], final("not_provided")]

    result = ask(client, body(uuid.uuid4(), QUESTIONS["en"], "en"))

    expected_type = "garage_invoice" if before == "after_ask_seller" else None
    assert result == {
        "outcome": "not_provided",
        "sentences": [],
        "suggested_document_type": expected_type,
    }


def test_e11_control_the_insurance_rule_offers_no_document(client, bedrock) -> None:
    """ADR 010: an insurance question stays `not_provided` but never suggests the policy."""
    bedrock.replies = [
        call("ask_seller", document_type="insurance_policy"),
        final("not_provided", "insurance_policy"),
    ]

    result = ask(client, body(uuid.uuid4(), "Is the car insured?", "en"))

    assert result == {"outcome": "not_provided", "sentences": [], "suggested_document_type": None}


@pytest.mark.parametrize("before", BEFORE_FINAL)
def test_e11_control_a_supported_partial_answer_stands(client, bedrock, before: str) -> None:
    owners = sentence("The registry lists 1 owner.", OWNERS)
    bedrock.replies = [
        call("get_facts"),
        *BEFORE_FINAL[before],
        reply("partly_answered", owners, note="The timing belt is not covered."),
    ]

    result = ask(client, body(uuid.uuid4(), "Owners and timing belt?", "en"))

    assert result["outcome"] == "partly_answered"
    assert [s["text"] for s in result["sentences"]] == ["The registry lists 1 owner."]
    assert result["unanswered_note"] == "The timing belt is not covered."


def test_e11_control_uncited_prose_beside_a_supported_sentence_only_loses_the_prose(
    client, bedrock
) -> None:
    bedrock.replies = [
        call("get_facts"),
        answer(sentence("Great car!"), sentence("The registry lists 1 owner.", OWNERS)),
    ]

    result = ask(client, body(uuid.uuid4(), "How many owners?", "en"))

    assert result["outcome"] == "answered"
    assert [s["text"] for s in result["sentences"]] == ["The registry lists 1 owner."]


def test_e11_control_uncited_prose_beside_a_failed_citation_is_qb5_not_provided(
    client, bedrock
) -> None:
    """A genuine evidence attempt whose citation fails verification stays QB-5, as AC-13."""
    bedrock.replies = [
        call("get_facts"),
        call("ask_seller", document_type="garage_invoice"),
        answer(sentence("Great car!"), sentence("It has 3 owners.", (OWNERS[0], "owners: 3"))),
    ]

    result = ask(client, body(uuid.uuid4(), "How many owners?", "en"))

    assert result == {
        "outcome": "not_provided",
        "sentences": [],
        "suggested_document_type": "garage_invoice",
    }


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
