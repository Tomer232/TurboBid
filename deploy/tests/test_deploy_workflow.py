"""Spec 011 AC-15 (U-8, D-1): the deploy workflow's shape. The real proof is the run on
`main` after the merge: skipped with a notice while the secrets are missing."""

from __future__ import annotations

import re

import pytest
import yaml
from deploy_files import REPO

pytestmark = pytest.mark.nodb

WORKFLOW = REPO / ".github" / "workflows" / "deploy.yml"


@pytest.fixture(scope="module")
def workflow() -> dict:
    return yaml.safe_load(WORKFLOW.read_text(encoding="utf-8"))


def test_d1_deploys_main_only_after_ci_passed(workflow: dict) -> None:
    # YAML reads the key `on` as the boolean true.
    trigger = workflow[True]["workflow_run"]
    assert trigger == {"workflows": ["CI"], "types": ["completed"], "branches": ["main"]}
    condition = workflow["jobs"]["configuration"]["if"]
    assert "github.event.workflow_run.conclusion == 'success'" in condition
    assert "github.event.workflow_run.event == 'push'" in condition


def test_ac15_without_the_secrets_the_deploy_job_is_skipped_with_a_notice(
    workflow: dict,
) -> None:
    configuration = workflow["jobs"]["configuration"]
    check = configuration["steps"][0]["run"]
    assert '[ -n "$EC2_HOST" ] && [ -n "$EC2_SSH_KEY" ]' in check
    assert "::notice" in check
    assert "configured=false" in check

    deploy = workflow["jobs"]["deploy"]
    assert deploy["needs"] == "configuration"
    assert deploy["if"] == "needs.configuration.outputs.configured == 'true'"


def test_d1_deploys_the_commit_ci_tested_with_the_two_secrets(workflow: dict) -> None:
    steps = workflow["jobs"]["deploy"]["steps"]
    assert steps[0]["with"]["ref"] == "${{ github.event.workflow_run.head_sha }}"
    text = WORKFLOW.read_text(encoding="utf-8")
    assert set(_secret_names(text)) == {"EC2_HOST", "EC2_SSH_KEY"}
    assert "< deploy/deploy.sh" in steps[-1]["run"]


def _secret_names(text: str) -> list[str]:
    return re.findall(r"secrets\.([A-Z0-9_]+)", text)
