"""Spec 011 section 10: Terraform creates one instance of its own and its own role, and never
reads another project's instance, role or security group (AC-18, AC-19, AC-21). The behaviour
of those resources is tested with the mocked provider in infra/tests."""

from __future__ import annotations

import re
from pathlib import Path

import pytest
from deploy_files import DEPLOY, INFRA

pytestmark = pytest.mark.nodb

# A top-level Terraform block: its kind, type, name and body up to the closing brace.
TERRAFORM_BLOCK = re.compile(
    r'^(resource|data) "(\w+)" "(\w+)" \{\n(.*?)^\}', re.MULTILINE | re.DOTALL
)
# Data sources that would read an existing instance, role or security group of the account.
FORBIDDEN_DATA_SOURCES = {
    "aws_instance",
    "aws_instances",
    "aws_iam_role",
    "aws_iam_roles",
    "aws_iam_instance_profile",
    "aws_iam_instance_profiles",
    "aws_security_group",
    "aws_security_groups",
}
# Every way a policy can be attached to or written into a role.
ROLE_POLICY_RESOURCES = {
    "aws_iam_role_policy",
    "aws_iam_role_policy_attachment",
    "aws_iam_role_policies_exclusive",
    "aws_iam_role_policy_attachments_exclusive",
}
# The course's other instance, written so this file does not mention it.
OTHER_INSTANCE = re.compile(r"rag\s*flow", re.IGNORECASE)


def terraform_blocks() -> dict[tuple[str, str, str], str]:
    """Each block's body, keyed by (kind, type, name)."""
    text = "\n".join(path.read_text(encoding="utf-8") for path in sorted(INFRA.glob("*.tf")))
    return {(kind, type_, name): body for kind, type_, name, body in TERRAFORM_BLOCK.findall(text)}


def repository_files(folder: Path) -> list[Path]:
    skipped = {".terraform", "__pycache__"}
    return sorted(
        path for path in folder.rglob("*") if path.is_file() and not skipped & set(path.parts)
    )


def test_ac18_exactly_one_instance() -> None:
    blocks = terraform_blocks()
    instances = [key for key in blocks if key[:2] == ("resource", "aws_instance")]

    assert instances == [("resource", "aws_instance", "site")]
    assert not re.search(r"^\s*(count|for_each)\s*=", blocks[instances[0]], re.MULTILINE)


def test_ac19_only_the_turbobid_policy_on_the_instance_role() -> None:
    blocks = terraform_blocks()
    on_instance_role = [
        (type_, name)
        for (kind, type_, name), body in blocks.items()
        if type_ in ROLE_POLICY_RESOURCES and "aws_iam_role.instance." in body
    ]
    role = blocks[("resource", "aws_iam_role", "instance")]

    assert on_instance_role == [("aws_iam_role_policy_attachment", "instance")]
    assert "managed_policy_arns" not in role
    assert "inline_policy" not in role


def test_ac21_no_data_source_for_an_instance_role_or_security_group() -> None:
    data_sources = {type_ for kind, type_, _ in terraform_blocks() if kind == "data"}

    assert data_sources & FORBIDDEN_DATA_SOURCES == set()


@pytest.mark.parametrize("folder", [INFRA, DEPLOY], ids=["infra", "deploy"])
def test_ac21_no_mention_of_the_course_instance(folder: Path) -> None:
    mentions = [
        str(path.relative_to(folder))
        for path in repository_files(folder)
        if OTHER_INSTANCE.search(path.read_text(encoding="utf-8", errors="replace"))
    ]

    assert mentions == []
