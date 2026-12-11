"""Spec 013 AC-24 and AC-30: cleanup only calls the signed-in asker's existing route."""

from __future__ import annotations

import json
from dataclasses import asdict
from pathlib import Path
from uuid import uuid4

import pytest
from eval.cli import main
from eval.runner import CaseResult
from eval.settings import EvalSettings
from eval_testkit import EVAL_SESSION_COOKIE, SETTINGS, FakeServices


def test_ac24_cleanup_removes_two_questions_reports_the_gone_one_and_never_calls_a_model(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch, capsys: pytest.CaptureFixture[str]
) -> None:
    first, gone, last = (str(uuid4()) for _ in range(3))
    cases = [
        CaseResult("answers", "a-1", True, "answered", details={"question_id": first}),
        CaseResult("answers", "a-2", True, "answered", details={"question_id": gone}),
        CaseResult("answers", "a-3", False, "missing fact", details={"question_id": last}),
        CaseResult("answers", "a-4", False, "error", error="ask answered 503"),
        CaseResult("retrieval", "r-1", True, "hit"),
    ]
    path = tmp_path / "results.json"
    path.write_text(json.dumps({"cases": [asdict(case) for case in cases]}), encoding="utf-8")

    services = FakeServices()
    services.signed_up = True
    services.secure_cookie = True
    services.question_ids = {first, last}
    monkeypatch.setattr("eval.cleanup.Services", lambda listing_url, agent_url: services.services())
    monkeypatch.setenv("EVAL_USER_EMAIL", SETTINGS.eval_user_email or "")
    monkeypatch.setenv("EVAL_USER_PASSWORD", SETTINGS.eval_user_password or "")
    monkeypatch.setenv("JUDGE_MODEL_ID", "not-a-judge")

    def unexpected_call(*args: object, **kwargs: object) -> None:
        pytest.fail("Cleanup must not connect to Bedrock or Langfuse")

    monkeypatch.setattr("eval.judge.Judge.on_bedrock", unexpected_call)
    monkeypatch.setattr("eval.cli.traces_from_settings", unexpected_call)

    assert main(["cleanup", str(path)]) == 1
    assert services.question_ids == set()
    sign_in, *deletes = services.requests
    assert (sign_in.method, sign_in.url.path) == ("POST", "/api/v1/sessions")
    assert json.loads(sign_in.content) == {
        "email": SETTINGS.eval_user_email,
        "password": SETTINGS.eval_user_password,
    }
    assert [
        (request.method, request.url.path, request.headers["cookie"]) for request in deletes
    ] == [
        ("DELETE", f"/api/v1/questions/{question_id}", EVAL_SESSION_COOKIE)
        for question_id in (first, gone, last)
    ]
    printed = capsys.readouterr().out
    assert f"a-2 ({gone}): remove question answered 404 question_not_found" in printed
    assert "Removed 2 questions." in printed


def test_ac30_cleanup_skips_a_declined_question_without_a_call(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch, capsys: pytest.CaptureFixture[str]
) -> None:
    first, declined, last = (str(uuid4()) for _ in range(3))
    cases = [
        CaseResult("answers", "a-1", True, "passed", details={"question_id": first}),
        CaseResult(
            "answers",
            "v-1",
            True,
            "passed",
            details={"question_id": declined, "outcome": "declined"},
        ),
        CaseResult(
            "answers",
            "a-2",
            True,
            "passed",
            details={"question_id": last, "outcome": "not_provided"},
        ),
    ]
    path = tmp_path / "results.json"
    path.write_text(json.dumps({"cases": [asdict(case) for case in cases]}), encoding="utf-8")
    services = FakeServices()
    services.signed_up = True
    services.question_ids = {first, last}
    monkeypatch.setattr("eval.cleanup.Services", lambda listing_url, agent_url: services.services())
    monkeypatch.setattr(EvalSettings, "from_env", lambda **kwargs: SETTINGS)

    assert main(["cleanup", str(path)]) == 0
    assert services.question_ids == set()
    deleted = [request.url.path for request in services.requests if request.method == "DELETE"]
    assert deleted == [f"/api/v1/questions/{first}", f"/api/v1/questions/{last}"]
    printed = capsys.readouterr().out
    assert "Skipped 1 declined questions" in printed
    assert "Removed 2 questions." in printed


def test_ac24_cleanup_does_not_create_an_account_on_failed_sign_in(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch, capsys: pytest.CaptureFixture[str]
) -> None:
    path = tmp_path / "results.json"
    case = CaseResult("answers", "a-1", True, "answered", details={"question_id": str(uuid4())})
    path.write_text(json.dumps({"cases": [asdict(case)]}), encoding="utf-8")
    services = FakeServices()
    monkeypatch.setattr("eval.cleanup.Services", lambda listing_url, agent_url: services.services())
    monkeypatch.setattr(EvalSettings, "from_env", lambda **kwargs: SETTINGS)

    assert main(["cleanup", str(path)]) == 1
    assert [request.url.path for request in services.requests] == ["/api/v1/sessions"]
    assert "Evaluation sign-in failed" in capsys.readouterr().out
