"""Spec 013 EV-11, AC-8 and AC-12 to AC-16: the judge's requests, verdicts, chain and settings.
Bedrock is stubbed: botocore's Stubber checks each request against the Converse API model and
returns a canned reply, so nothing leaves the machine."""

from __future__ import annotations

import json

import boto3
import pytest
from botocore.stub import Stubber
from eval.judge import (
    NOVA_VERDICT_SCHEMA,
    VERDICT_SCHEMA,
    CitedSentence,
    Judge,
    JudgeFailed,
    JudgeVerdict,
    MalformedVerdict,
    judge_request,
    parse_verdict,
)
from eval.settings import EvalSettings
from eval_testkit import (
    JUDGE_BACKUP_MODEL_IDS,
    JUDGE_MODEL_ID,
    MALFORMED_REPLY,
    FakeJudgeRuntime,
    bedrock_error,
    nova_verdict_reply,
    verdict_reply,
)
from tb_common.settings import SettingsError

NOVA_PRO, NOVA_LITE = JUDGE_BACKUP_MODEL_IDS
CHAIN = [JUDGE_MODEL_ID, NOVA_PRO, NOVA_LITE]
SENTENCES = [CitedSentence("The brake pads are at 40%.", ["brake pads at 40%"])]


@pytest.fixture(autouse=True)
def _no_real_credentials(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("AWS_ACCESS_KEY_ID", "testing")
    monkeypatch.setenv("AWS_SECRET_ACCESS_KEY", "testing")
    monkeypatch.delenv("AWS_PROFILE", raising=False)


def with_usage(reply: dict) -> dict:
    """The fields a real Converse reply always has, which the Stubber requires."""
    return {
        **reply,
        "usage": {"inputTokens": 10, "outputTokens": 5, "totalTokens": 15},
        "metrics": {"latencyMs": 1},
    }


def test_ac8_the_request_names_the_configured_model_and_a_structured_verdict() -> None:
    request = judge_request(JUDGE_MODEL_ID, "How are the brakes?", SENTENCES)

    assert request["modelId"] == JUDGE_MODEL_ID
    prompt = request["messages"][0]["content"][0]["text"]
    assert "How are the brakes?" in prompt
    assert "source: brake pads at 40%" in prompt


def test_ac12_a_claude_request_carries_the_schema_in_output_config_only() -> None:
    request = judge_request(JUDGE_MODEL_ID, "How are the brakes?", SENTENCES)

    text_format = request["outputConfig"]["textFormat"]
    assert text_format["type"] == "json_schema"
    assert json.loads(text_format["structure"]["jsonSchema"]["schema"]) == VERDICT_SCHEMA
    assert "toolConfig" not in request
    assert "additionalModelRequestFields" not in request


@pytest.mark.parametrize("model_id", JUDGE_BACKUP_MODEL_IDS)
def test_ac12_a_nova_request_forces_the_verdict_tool_and_has_no_output_config(
    model_id: str,
) -> None:
    request = judge_request(model_id, "How are the brakes?", SENTENCES)

    [tool] = request["toolConfig"]["tools"]
    assert tool["toolSpec"]["name"] == "verdict"
    assert tool["toolSpec"]["inputSchema"]["json"] == NOVA_VERDICT_SCHEMA
    assert NOVA_VERDICT_SCHEMA["required"] == ["faithful", "unsupported"]
    assert "additionalProperties" not in NOVA_VERDICT_SCHEMA
    assert request["toolConfig"]["toolChoice"] == {"tool": {"name": "verdict"}}
    assert "outputConfig" not in request
    assert "additionalModelRequestFields" not in request


@pytest.mark.parametrize(
    ("model_id", "reply"),
    [
        (JUDGE_MODEL_ID, verdict_reply(False, ["The brake pads are at 40%."])),
        (NOVA_PRO, nova_verdict_reply(False, ["The brake pads are at 40%."])),
    ],
)
def test_ac12_each_request_is_valid_for_converse_and_its_verdict_is_read_from_its_block(
    model_id: str, reply: dict
) -> None:
    runtime = boto3.client("bedrock-runtime", region_name="us-east-1")
    request = judge_request(model_id, "How are the brakes?", SENTENCES)
    with Stubber(runtime) as stub:
        stub.add_response("converse", with_usage(reply), request)
        verdict = Judge(runtime, [model_id]).judge("How are the brakes?", SENTENCES)

    assert verdict == JudgeVerdict(False, ["The brake pads are at 40%."], model_id)


def test_ac12_each_family_reads_only_its_own_block() -> None:
    with pytest.raises(MalformedVerdict):
        parse_verdict(JUDGE_MODEL_ID, nova_verdict_reply(True))
    with pytest.raises(MalformedVerdict):
        parse_verdict(NOVA_PRO, verdict_reply(True))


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
def test_ac8_a_malformed_claude_verdict_is_refused(response: dict) -> None:
    with pytest.raises(MalformedVerdict):
        parse_verdict(JUDGE_MODEL_ID, response)


@pytest.mark.parametrize(
    "response",
    [
        {"stopReason": "max_tokens", "output": {"message": {"content": []}}},
        {
            "stopReason": "tool_use",
            "output": {
                "message": {
                    "content": [{"toolUse": {"name": "other", "input": {"faithful": True}}}]
                }
            },
        },
        {
            "stopReason": "tool_use",
            "output": {
                "message": {
                    "content": [{"toolUse": {"name": "verdict", "input": {"faithful": "yes"}}}]
                }
            },
        },
    ],
)
def test_ac8_a_malformed_nova_verdict_is_refused(response: dict) -> None:
    with pytest.raises(MalformedVerdict):
        parse_verdict(NOVA_PRO, response)


def test_ac13_the_main_judge_answers_in_one_call() -> None:
    runtime = FakeJudgeRuntime(verdict_reply(True))

    verdict = Judge(runtime, CHAIN).judge("How are the brakes?", SENTENCES)

    assert runtime.models_called == [JUDGE_MODEL_ID]
    assert verdict.judge_model_id == JUDGE_MODEL_ID


@pytest.mark.parametrize("failure", [bedrock_error(), MALFORMED_REPLY])
def test_ac14_a_failed_main_judge_hands_the_case_to_the_first_backup_only_for_that_case(
    failure: dict | Exception,
) -> None:
    runtime = FakeJudgeRuntime(failure, nova_verdict_reply(False, ["x"]), verdict_reply(True))
    judge = Judge(runtime, CHAIN)

    first = judge.judge("How are the brakes?", SENTENCES)
    second = judge.judge("How are the brakes?", SENTENCES)

    assert runtime.models_called == [JUDGE_MODEL_ID, NOVA_PRO, JUDGE_MODEL_ID]
    assert first == JudgeVerdict(False, ["x"], NOVA_PRO)
    assert second.judge_model_id == JUDGE_MODEL_ID


def test_ac15_when_every_model_fails_the_judgement_fails_naming_each() -> None:
    runtime = FakeJudgeRuntime(bedrock_error(), MALFORMED_REPLY, bedrock_error())

    with pytest.raises(JudgeFailed) as failed:
        Judge(runtime, CHAIN).judge("How are the brakes?", SENTENCES)

    assert runtime.models_called == CHAIN
    for model_id in CHAIN:
        assert model_id in str(failed.value)


@pytest.mark.parametrize(
    ("setting", "value", "refused"),
    [
        ("JUDGE_MODEL_ID", "us.openai.gpt-6.2-sol", "us.openai.gpt-6.2-sol"),
        (
            "JUDGE_BACKUP_MODEL_IDS",
            "us.amazon.nova-pro-v1:0, meta.llama3-70b-instruct-v1:0",
            "meta.llama3-70b-instruct-v1:0",
        ),
    ],
)
def test_ac16_a_judge_of_another_family_is_refused_when_the_settings_load(
    monkeypatch: pytest.MonkeyPatch, setting: str, value: str, refused: str
) -> None:
    monkeypatch.setenv("JUDGE_MODEL_ID", JUDGE_MODEL_ID)
    monkeypatch.setenv(setting, value)

    with pytest.raises(SettingsError, match=refused):
        EvalSettings.from_env()


def test_ac16_the_backups_load_in_order_after_the_main_judge(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setenv("JUDGE_MODEL_ID", JUDGE_MODEL_ID)
    monkeypatch.setenv("JUDGE_BACKUP_MODEL_IDS", ",".join(JUDGE_BACKUP_MODEL_IDS))

    assert EvalSettings.from_env().judge_chain == CHAIN


def test_ac16_an_empty_backup_list_is_valid_and_leaves_the_main_judge_alone(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setenv("JUDGE_MODEL_ID", JUDGE_MODEL_ID)
    monkeypatch.setenv("JUDGE_BACKUP_MODEL_IDS", "")

    assert EvalSettings.from_env().judge_chain == [JUDGE_MODEL_ID]


def test_d9_without_a_main_judge_the_backups_do_not_run(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.delenv("JUDGE_MODEL_ID", raising=False)
    monkeypatch.setenv("JUDGE_BACKUP_MODEL_IDS", ",".join(JUDGE_BACKUP_MODEL_IDS))

    assert EvalSettings.from_env().judge_chain == []
