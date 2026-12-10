"""Translation route: spec 040b, TR-AC-2 (TR-4, TR-5).

Bedrock and Langfuse are fakes (NF-34); nothing is stored.
"""

from __future__ import annotations

from dataclasses import replace
from typing import Any

import pytest
from agent.app import create_app
from agent.tracing import Tracer
from agent.translation import SYSTEM_PROMPT
from agent_testkit import DOCUMENT_MODEL_ID, REFUSAL, FakeLangfuse, throttling_error

URL = "/internal/v1/translations"
QUESTION_HE = 'האם הוחלפה רצועת התזמון לפני 120,000 ק"מ?'
QUESTION_EN = "Was the timing belt replaced before 120,000 km?"


def translate(client, text: str = QUESTION_HE, target: str = "en") -> Any:
    return client.post(URL, json={"text": text, "target": target})


def test_tr_ac2_one_model_call_returns_the_translation(client, bedrock):
    """TR-AC-2 / TR-4: one model call; the reply's text is returned."""
    bedrock.replies = [{"text": QUESTION_EN}]

    resp = translate(client)

    assert resp.status_code == 200, resp.text
    assert resp.json() == {"text": QUESTION_EN}
    (call,) = bedrock.message_calls
    assert call["system"] == SYSTEM_PROMPT
    assert call["max_tokens"] == 1000
    assert "tools" not in call and "temperature" not in call and "thinking" not in call


@pytest.mark.parametrize("target, language", [("en", "English"), ("he", "Hebrew")])
def test_tr_ac2_the_target_language_and_the_text_are_in_the_prompt(
    client, bedrock, target, language
):
    """TR-AC-2: the user message names the target language and holds the text as data."""
    bedrock.replies = [{"text": "translated"}]

    translate(client, target=target)

    (call,) = bedrock.message_calls
    (message,) = call["messages"]
    prompt = message["content"][0]["text"]
    assert f"Translate into {language}." in prompt
    assert f"<text>\n{QUESTION_HE}\n</text>" in prompt


def test_tr4_text_over_2000_characters_is_422(client, bedrock):
    """TR-AC-2: 2,001 characters is 422 with no model call; 2,000 is accepted."""
    resp = translate(client, text="x" * 2001)

    assert resp.status_code == 422
    assert resp.json()["code"] == "validation_error"
    assert bedrock.message_calls == []

    bedrock.replies = [{"text": "y"}]
    assert translate(client, text="x" * 2000).status_code == 200


@pytest.mark.parametrize(
    "body",
    [
        {"text": "", "target": "en"},
        {"text": QUESTION_HE, "target": "fr"},
        {"text": QUESTION_HE},
        {"text": QUESTION_HE, "target": "en", "listing_id": "x"},
    ],
    ids=["empty_text", "unknown_target", "no_target", "extra_field"],
)
def test_tr4_request_validation(client, bedrock, body):
    resp = client.post(URL, json=body)

    assert resp.status_code == 422
    assert bedrock.message_calls == []


def test_tr_ac2_bedrock_failing_is_503_model_unavailable(client, bedrock):
    """TR-AC-2: after the client's retries, 503 model_unavailable with Retry-After."""
    bedrock.messages_fail_always = throttling_error()

    resp = translate(client)

    assert resp.status_code == 503
    assert resp.json()["code"] == "model_unavailable"
    assert "Retry-After" in resp.headers


@pytest.mark.parametrize("reply", [REFUSAL, {"text": "  "}], ids=["refusal", "empty"])
def test_tr4_a_reply_with_no_translation_is_503(client, bedrock, reply):
    bedrock.replies = [reply]

    resp = translate(client)

    assert resp.status_code == 503
    assert resp.json()["code"] == "model_unavailable"


def test_tr4_translation_model_falls_back_to_the_document_model(settings):
    """TR-4: TRANSLATION_MODEL_ID, else DOCUMENT_MODEL_ID."""
    apps = [
        create_app(replace(settings, **overrides), configure_logs=False)
        for overrides in ({}, {"translation_model_id": "test.translation-model"})
    ]
    try:
        model_ids = [app.state.translation_model_id for app in apps]
    finally:
        for app in apps:
            app.state.engine.dispose()

    assert model_ids == [DOCUMENT_MODEL_ID, "test.translation-model"]


def test_tr_ac2_one_translation_trace(client, bedrock, install_bedrock):
    """TR-AC-2 / TR-5: one trace `translation` with the request id, the target and the text
    length, started and ended, with the model call as a generation inside it."""
    langfuse = FakeLangfuse()
    install_bedrock(bedrock, Tracer(langfuse))
    bedrock.replies = [{"text": QUESTION_EN}]

    resp = client.post(
        URL, json={"text": QUESTION_HE, "target": "en"}, headers={"X-Request-Id": "req-040b"}
    )

    assert resp.status_code == 200
    (trace,) = langfuse.observations
    assert trace.started["name"] == "translation"
    assert trace.started["metadata"] == {
        "request_id": "req-040b",
        "target": "en",
        "text_length": len(QUESTION_HE),
    }
    (output_update,) = [u for u in trace.updates if "output" in u]
    assert output_update["output"] == QUESTION_EN
    (generation,) = trace.children
    assert generation.started["as_type"] == "generation"
    assert generation.ended and trace.ended


def test_tr5_a_failed_call_ends_the_trace_with_an_error(client, bedrock, install_bedrock):
    langfuse = FakeLangfuse()
    install_bedrock(bedrock, Tracer(langfuse))
    bedrock.messages_fail_always = throttling_error()

    translate(client)

    (trace,) = langfuse.observations
    assert any(update.get("level") == "ERROR" for update in trace.updates)
    assert trace.ended
