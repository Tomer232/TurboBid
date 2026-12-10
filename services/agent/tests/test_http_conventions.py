"""Cross-cutting rules: A-1 (AC-1), NF-1, NF-22, NF-31."""

from __future__ import annotations

from importlib.metadata import version

import pytest
from agent.app import create_app
from agent.settings import Settings
from agent_testkit import AWS_REGION, DOCUMENT_MODEL_ID
from fastapi import FastAPI
from fastapi.testclient import TestClient
from tb_common.settings import SettingsError


def test_app_reports_installed_version(app: FastAPI) -> None:
    assert app.version == version("turbobid-agent")
    assert app.version != "0.1.0"


def _assert_problem(resp, code: str) -> dict:
    assert resp.headers["content-type"].startswith("application/problem+json"), resp.headers
    body = resp.json()
    for key in ("type", "title", "status", "detail", "code", "request_id"):
        assert key in body, key
    assert body["status"] == resp.status_code
    assert body["code"] == code
    assert body["request_id"] == resp.headers["x-request-id"]
    return body


def test_ac1_healthz(client):
    """AC-1 / NF-31: GET /healthz returns 200 when the service and database are reachable."""
    resp = client.get("/healthz")
    assert resp.status_code == 200
    assert resp.json() == {"status": "ok"}


def test_ac1_unknown_route_is_problem_json_not_found(client):
    """AC-1 / NF-1: an unknown route answers problem+json with code not_found."""
    resp = client.get("/internal/v1/nope", headers={"X-Request-Id": "ac1-unknown"})
    assert resp.status_code == 404
    assert _assert_problem(resp, "not_found")["request_id"] == "ac1-unknown"


def test_nf1_validation_errors_are_problem_json(client):
    """NF-1: a body that does not match the schema is 422 validation_error with fields."""
    resp = client.post("/internal/v1/retrieval/search", json={"query": "x", "top_k": 21})
    body = _assert_problem(resp, "validation_error")
    assert {e["field"] for e in body["errors"]} >= {"listing_id", "top_k"}


def test_nf31_healthz_unhealthy_when_db_down(_aws_env):
    """NF-31: GET /healthz returns 503 unhealthy when the database is unreachable."""
    app = create_app(
        Settings(
            database_url="postgresql+psycopg://nobody:x@127.0.0.1:1/none?connect_timeout=1",
            aws_region=AWS_REGION,
            document_model_id=DOCUMENT_MODEL_ID,
        ),
        configure_logs=False,
    )
    with TestClient(app) as c:
        resp = c.get("/healthz")
    assert resp.status_code == 503
    _assert_problem(resp, "unhealthy")


@pytest.mark.nodb
def test_nf22_refuses_to_start_without_region(monkeypatch):
    """NF-22: Bedrock needs AWS_REGION; credentials come from the environment, never settings."""
    monkeypatch.delenv("AWS_REGION", raising=False)
    with pytest.raises(SettingsError, match="AWS_REGION"):
        create_app(configure_logs=False)


@pytest.mark.nodb
def test_br1_refuses_to_start_without_document_model_id(monkeypatch):
    """BR-1: DOCUMENT_MODEL_ID is required and has no default in code."""
    monkeypatch.setenv("AWS_REGION", AWS_REGION)
    monkeypatch.delenv("DOCUMENT_MODEL_ID", raising=False)
    assert Settings.from_env().document_model_id is None
    with pytest.raises(SettingsError, match="DOCUMENT_MODEL_ID"):
        create_app(configure_logs=False)


@pytest.mark.nodb
def test_br2_document_effort_setting(monkeypatch):
    """BR-2: DOCUMENT_EFFORT defaults to low; a value the API does not know is refused."""
    monkeypatch.delenv("DOCUMENT_EFFORT", raising=False)
    assert Settings.from_env().document_effort == "low"
    monkeypatch.setenv("DOCUMENT_EFFORT", "medium")
    assert Settings.from_env().document_effort == "medium"
    monkeypatch.setenv("DOCUMENT_EFFORT", "extreme")
    with pytest.raises(SettingsError, match="DOCUMENT_EFFORT"):
        Settings.from_env()


@pytest.mark.nodb
def test_r3a_embedding_settings(monkeypatch):
    """R-3.a: model id and dimension are settings, Titan Embed v2 at 1024 by default; a
    dimension the column cannot hold is refused at start."""
    monkeypatch.delenv("EMBEDDING_MODEL_ID", raising=False)
    monkeypatch.delenv("EMBEDDING_DIMENSION", raising=False)
    defaults = Settings.from_env()
    assert (defaults.embedding_model_id, defaults.embedding_dimension) == (
        "amazon.titan-embed-text-v2:0",
        1024,
    )
    monkeypatch.setenv("EMBEDDING_MODEL_ID", "cohere.embed-v4:0")
    assert Settings.from_env().embedding_model_id == "cohere.embed-v4:0"
    monkeypatch.setenv("EMBEDDING_DIMENSION", "512")
    with pytest.raises(SettingsError, match="EMBEDDING_DIMENSION"):
        Settings.from_env()
