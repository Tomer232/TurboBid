"""Spec 011 AC-17 and NF-22: the repository is public, so no Terraform or deploy file holds an
account id, an instance id, a key pair's name or an IP address. They are Terraform variables,
GitHub secrets or SSM parameters."""

from __future__ import annotations

import re

import pytest
from deploy_files import DEPLOY, INFRA, REPO

pytestmark = pytest.mark.nodb

CHECKED_FILES = sorted(
    [
        *INFRA.rglob("*.tf"),
        *INFRA.rglob("*.tftest.hcl"),
        *INFRA.glob("*.example"),
        *(
            path
            for path in DEPLOY.rglob("*")
            if path.is_file() and not {"tests", "__pycache__"} & set(path.parts)
        ),
        REPO / ".github" / "workflows" / "deploy.yml",
    ]
)

ACCOUNT_ID = re.compile(r"(?<![\d.])\d{12}(?![\d.])")
INSTANCE_ID = re.compile(r"\bi-[0-9a-f]{8,17}\b")
IPV4 = re.compile(r"\b\d{1,3}(?:\.\d{1,3}){3}\b")
# Anywhere and this machine are not addresses of the account.
ALLOWED_ADDRESSES = {"0.0.0.0", "127.0.0.1"}
# key_name or ssh_key_name set to a string: only a <placeholder> or a test's ...-under-test.
KEY_NAME = re.compile(r'key_name\s*=\s*"(?!<)(?![^"]*-under-test")[^"]*"')


@pytest.mark.parametrize("path", CHECKED_FILES, ids=lambda path: str(path.relative_to(REPO)))
def test_ac17_no_account_id_instance_id_or_address(path) -> None:
    text = path.read_text(encoding="utf-8")

    assert ACCOUNT_ID.findall(text) == []
    assert INSTANCE_ID.findall(text) == []
    assert set(IPV4.findall(text)) <= ALLOWED_ADDRESSES
    assert KEY_NAME.findall(text) == []


def test_ac17_ssh_key_name_has_no_default() -> None:
    variables = (INFRA / "variables.tf").read_text(encoding="utf-8")
    block = re.search(r'variable "ssh_key_name" \{\n(.*?)\n\}', variables, re.DOTALL)

    assert block, "infra/variables.tf has no ssh_key_name variable"
    assert "default" not in block.group(1)
