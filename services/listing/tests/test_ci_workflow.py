"""CI workflow shape: NF-33 (AC-24). The real proof is the check run on the PR."""

from __future__ import annotations

from pathlib import Path

import pytest

WORKFLOW = Path(__file__).resolve().parents[3] / ".github" / "workflows" / "ci.yml"


@pytest.mark.nodb
def test_ac24_ci_runs_on_pull_request_with_lint_and_tests():
    """AC-24 / NF-33: on pull_request, ruff then pytest against Postgres 16 + pgvector."""
    text = WORKFLOW.read_text(encoding="utf-8")
    assert "pull_request:" in text
    assert "ruff check" in text
    assert "ruff format --check" in text
    assert "pytest" in text
    assert "pgvector/pgvector:pg16" in text
    assert text.index("lint:") < text.index("test:")
    assert "needs: [lint, changes]" in text
