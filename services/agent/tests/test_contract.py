"""OpenAPI contract and CI job: A-1 (AC-1), NF-35."""

from __future__ import annotations

import re
from pathlib import Path

import pytest
from agent import openapi
from fastapi import FastAPI

WORKFLOW = Path(__file__).resolve().parents[3] / ".github" / "workflows" / "ci.yml"


@pytest.mark.nodb
def test_ac1_committed_contract_matches_app():
    """AC-1 / NF-35: contracts/openapi/agent.json equals the app's generated schema."""
    committed = openapi.CONTRACT_PATH.read_text(encoding="utf-8")
    assert not openapi.differs(committed, openapi.generate()), (
        "contracts/openapi/agent.json is stale: run `uv run python -m agent.openapi`"
    )


@pytest.mark.nodb
def test_ac1_changed_route_is_detected():
    """AC-1: changing a route without regenerating the file makes the check fail."""
    committed = openapi.CONTRACT_PATH.read_text(encoding="utf-8")
    app: FastAPI = openapi.create_app(openapi._SCHEMA_ONLY, configure_logs=False)

    @app.get("/internal/v1/extra-route")
    def extra() -> dict:  # pragma: no cover - only its schema matters
        return {}

    assert openapi.differs(committed, openapi.generate(app))


@pytest.mark.nodb
def test_ac1_check_cli_exits_zero_when_current():
    """`python -m agent.openapi --check` exits 0 when the contract is current."""
    assert openapi.main(["--check"]) == 0


@pytest.mark.nodb
def test_ac1_every_route_is_internal():
    """NF-23: every route of this spec is under /internal/v1; /healthz is the only other."""
    paths = set(openapi.generate()["paths"])
    assert paths - {"/healthz"} == {
        "/internal/v1/chunks/documents/{document_id}",
        "/internal/v1/documents/read",
        "/internal/v1/documents/transcribe",
        "/internal/v1/listings/{listing_id}/document-text",
        "/internal/v1/listings/{listing_id}",
        "/internal/v1/chunks/listing-cards/{listing_id}",
        "/internal/v1/chunks/model-stats",
        "/internal/v1/chunks/model-stats/refresh",
        "/internal/v1/retrieval/search",
        "/internal/v1/retrieval/listing-cards",
        "/internal/v1/answers",
        "/internal/v1/find/filters",
        "/internal/v1/listing-texts",
        "/internal/v1/photos/review",
        "/internal/v1/sell/fields",
        "/internal/v1/sell/inspect-file",
        "/internal/v1/sell/plate-photo",
        "/internal/v1/translations",
    }


@pytest.mark.nodb
def test_ac1_agent_has_its_own_ci_job_with_pgvector_and_contract_check():
    """A-1 / AC-1: a separate agent job runs after lint, on Postgres 16 with pgvector, checks
    contracts/openapi/agent.json and runs the agent tests."""
    workflow = WORKFLOW.read_text(encoding="utf-8")
    jobs = re.split(r"\n  (?=[\w-]+:\n)", workflow.split("\njobs:\n", 1)[1])
    (job,) = [j for j in jobs if j.lstrip().startswith("test-agent:")]
    assert "needs: [lint, changes]" in job
    assert "pgvector/pgvector:pg16" in job
    assert "uv run python -m agent.openapi --check" in job
    assert "uv run pytest" in job and "services/agent/tests" in job
