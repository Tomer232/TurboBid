"""Settings (NF-22) and the worker's CI job (AC-18)."""

from __future__ import annotations

import re
from pathlib import Path

import pytest
from tb_common.settings import SettingsError
from worker.settings import Settings, queue_arn_from_url

WORKFLOW = Path(__file__).resolve().parents[3] / ".github" / "workflows" / "ci.yml"


def test_ac18_worker_has_its_own_ci_job_with_lint_and_tests():
    """AC-18: a separate worker job runs on every PR, after lint, and runs the worker tests."""
    text = WORKFLOW.read_text(encoding="utf-8")
    assert "pull_request:" in text
    assert "ruff check" in text and "ruff format --check" in text
    jobs = re.split(r"\n  (?=[\w-]+:\n)", text.split("\njobs:\n", 1)[1])
    (job,) = [j for j in jobs if j.lstrip().startswith("test-worker:")]
    assert "needs: [lint, changes]" in job
    assert "uv run pytest" in job and "services/worker/tests" in job
    assert "services:" not in job  # no database: everything external is mocked (NF-34)


def test_nf22_settings_come_from_the_environment(monkeypatch):
    """NF-22: queue URL, scheduler group and role, region and service URLs from settings."""
    monkeypatch.setenv("EVENTS_QUEUE_URL", "https://sqs.il-central-1.amazonaws.com/123/events")
    monkeypatch.setenv("AWS_REGION", "il-central-1")
    monkeypatch.setenv("SCHEDULER_GROUP_NAME", "turbobid")
    monkeypatch.setenv("SCHEDULER_ROLE_ARN", "arn:aws:iam::123:role/sched")
    monkeypatch.setenv("LISTING_SERVICE_URL", "http://127.0.0.1:9001")
    monkeypatch.setenv("AGENT_SERVICE_URL", "http://127.0.0.1:9002")
    monkeypatch.setenv("NOTIFICATIONS_TOPIC_ARN", "arn:aws:sns:il-central-1:123:notifications")
    s = Settings.from_env()
    assert s.notifications_topic_arn == "arn:aws:sns:il-central-1:123:notifications"  # NF-22
    assert s.events_queue_url.endswith("/events")
    assert s.aws_region == "il-central-1"
    assert s.scheduler_group == "turbobid"
    assert s.scheduler_role_arn.endswith("role/sched")
    assert s.listing_service_url == "http://127.0.0.1:9001"
    assert s.agent_service_url == "http://127.0.0.1:9002"
    assert (s.max_in_flight, s.sweep_interval_seconds, s.shutdown_grace_seconds) == (5, 30, 30)
    assert (s.http_timeout_seconds, s.http_retries, s.health_port) == (5.0, 2, 8004)


def test_build_wires_the_worker_from_settings(aws):
    """main.build: every handler registered, sweeper on, clients pointed at the settings."""
    from worker.handlers import HANDLERS
    from worker.main import build

    worker = build(
        Settings(
            events_queue_url="https://sqs.eu-west-1.amazonaws.com/123456789012/events",
            aws_region="eu-west-1",
            scheduler_group="turbobid",
            scheduler_role_arn="arn:aws:iam::123456789012:role/sched",
        )
    )
    try:
        assert worker.sweeper is not None
        assert set(worker.consumer._handlers) == set(HANDLERS)
        assert worker.consumer._deps.scheduler._queue_arn == (
            "arn:aws:sqs:eu-west-1:123456789012:events"
        )
        worker.stop()
        assert worker.consumer.stopping
    finally:
        worker.consumer.drain(1)
        for client in worker.service_clients:
            client.close()


def test_nf22_missing_queue_url_refuses_to_start(monkeypatch):
    monkeypatch.delenv("EVENTS_QUEUE_URL", raising=False)
    with pytest.raises(SettingsError):
        Settings.from_env()


def test_queue_arn_derived_from_url():
    assert (
        queue_arn_from_url("https://sqs.il-central-1.amazonaws.com/123456789012/turbobid-events")
        == "arn:aws:sqs:il-central-1:123456789012:turbobid-events"
    )
