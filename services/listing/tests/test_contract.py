"""OpenAPI contract: NF-35 (AC-23)."""

from __future__ import annotations

import pytest
from fastapi import FastAPI
from listing import openapi


@pytest.mark.nodb
def test_ac23_committed_contract_matches_app():
    """AC-23 / NF-35: contracts/openapi/listing.json equals the app's generated schema."""
    committed = openapi.CONTRACT_PATH.read_text(encoding="utf-8")
    assert not openapi.differs(committed, openapi.generate()), (
        "contracts/openapi/listing.json is stale: run `uv run python -m listing.openapi`"
    )


@pytest.mark.nodb
def test_ac23_changed_route_is_detected():
    """AC-23: changing a route without regenerating the file makes the check fail."""
    committed = openapi.CONTRACT_PATH.read_text(encoding="utf-8")
    app: FastAPI = openapi.create_app(openapi._SCHEMA_ONLY, configure_logs=False)

    @app.get("/api/v1/extra-route")
    def extra() -> dict:  # pragma: no cover - only its schema matters
        return {}

    assert openapi.differs(committed, openapi.generate(app))


@pytest.mark.nodb
def test_nf35_check_cli(capsys):
    """`python -m listing.openapi --check` exits 0 when the contract is current."""
    assert openapi.main(["--check"]) == 0
