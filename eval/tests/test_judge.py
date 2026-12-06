"""Spec 013 EV-11 and AC-8: the judge request and its verdict. Bedrock is stubbed: botocore's
Stubber checks the request against the Converse API model and returns a canned reply, so
nothing leaves the machine."""

from __future__ import annotations

import json

import boto3
import pytest
from botocore.stub import Stubber
from eval.judge import (
    VERDICT_SCHEMA,
    CitedSentence,
    Judge,
    JudgeVerdict,
    MalformedVerdict,
    judge_request,
    parse_verdict,
)
from eval_testkit import JUDGE_MODEL_ID, verdict_reply

SENTENCES = [CitedSentence("The brake pads are at 40%.", ["brake pads at 40%"])]


@pytest.fixture(autouse=True)
def _no_real_credentials(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("AWS_ACCESS_KEY_ID", "testing")
    monkeypatch.setenv("AWS_SECRET_ACCESS_KEY", "testing")
    monkeypatch.delenv("AWS_PROFILE", raising=False)


def test_ac8_the_request_names_the_configured_model_and_a_structured_verdict() -> None:
    request = judge_request(JUDGE_MODEL_ID, "How are the brakes?", SENTENCES)

    assert request["modelId"] == JUDGE_MODEL_ID
    text_format = request["outputConfig"]["textFormat"]
    assert text_format["type"] == "json_schema"
    assert json.loads(text_format["structure"]["jsonSchema"]["schema"]) == VERDICT_SCHEMA
    assert request["additionalModelRequestFields"] == {"text": {"format": {"strict": True}}}
    prompt = request["messages"][0]["content"][0]["text"]
    assert "How are the brakes?" in prompt
    assert "source: brake pads at 40%" in prompt


def test_ac8_the_request_is_valid_for_converse_and_the_verdict_is_read() -> None:
    runtime = boto3.client("bedrock-runtime", region_name="us-east-1")
    request = judge_request(JUDGE_MODEL_ID, "How are the brakes?", SENTENCES)
    reply = verdict_reply(False, ["The brake pads are at 40%."])
    reply["usage"] = {"inputTokens": 10, "outputTokens": 5, "totalTokens": 15}
    reply["metrics"] = {"latencyMs": 1}
    with Stubber(runtime) as stub:
        stub.add_response("converse", reply, request)
        verdict = Judge(runtime, JUDGE_MODEL_ID).judge("How are the brakes?", SENTENCES)

    assert verdict == JudgeVerdict(False, ["The brake pads are at 40%."])


@pytest.mark.parametrize(
    "response",
    [
        {"stopReason": "max_tokens", "output": {"message": {"content": [{"text": "{"}]}}},
        {"stopReason": "end_turn", "output": {"message": {"content": [{"text": "not json"}]}}},
        {"stopReason": "end_turn", "output": {"message": {"content": []}}},
        {"stopReason": "end_turn", "output": {"message": {"content": [{"text": "[true]"}]}}},
        {
            "stopReason": "end_turn",
            "output": {
                "message": {"content": [{"text": '{"faithful": "yes", "unsupported": []}'}]}
            },
        },
        {
            "stopReason": "end_turn",
            "output": {
                "message": {"content": [{"text": '{"faithful": true, "unsupported": [1]}'}]}
            },
        },
    ],
)
def test_ac8_a_malformed_verdict_is_refused(response: dict) -> None:
    with pytest.raises(MalformedVerdict):
        parse_verdict(response)
