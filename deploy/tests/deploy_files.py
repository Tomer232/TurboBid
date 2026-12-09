"""Readers for the deploy and infra files, shared by the tests in this folder."""

from __future__ import annotations

import re
from dataclasses import dataclass
from pathlib import Path

REPO = Path(__file__).resolve().parents[2]
DEPLOY = REPO / "deploy"
INFRA = REPO / "infra"


@dataclass(frozen=True)
class ServiceLine:
    unit: str
    directory: str
    health_check: str
    migrations: str


def services_table() -> list[ServiceLine]:
    lines = (DEPLOY / "services").read_text(encoding="utf-8").splitlines()
    return [ServiceLine(*line.split()) for line in lines if line and not line.startswith("#")]


def settings_file() -> dict[str, str]:
    settings = {}
    for line in (DEPLOY / "settings.env").read_text(encoding="utf-8").splitlines():
        if line and not line.startswith("#"):
            name, _, value = line.partition("=")
            settings[name] = value
    return settings


def unit_file(name: str) -> dict[str, list[str]]:
    """Each `Key=value` of a systemd unit, all sections together."""
    entries: dict[str, list[str]] = {}
    contents = (DEPLOY / "systemd" / f"{name}.service").read_text(encoding="utf-8")
    for line in contents.replace("\\\n", " ").splitlines():
        if "=" in line and not line.startswith("#"):
            key, _, value = line.partition("=")
            entries.setdefault(key, []).append(value)
    return entries


def _terraform_block(text: str, opening: str, closing: str) -> str:
    start = text.index(opening)
    return text[start : text.index(closing, start)]


def terraform_ssm_settings() -> tuple[set[str], set[str]]:
    """(account settings, secret settings): the SSM parameter names infra/parameters.tf creates."""
    text = (INFRA / "parameters.tf").read_text(encoding="utf-8")
    account = _terraform_block(text, "account_settings = {", "\n  }")
    secrets = _terraform_block(text, "secret_settings = [", "]")
    return (
        set(re.findall(r"^\s+([A-Z][A-Z0-9_]*)\s+=", account, re.MULTILINE)),
        set(re.findall(r'"([A-Z][A-Z0-9_]*)"', secrets)),
    )


def terraform_secret_placeholder() -> str:
    text = (INFRA / "parameters.tf").read_text(encoding="utf-8")
    match = re.search(r'secret_placeholder\s+=\s+"([^"]+)"', text)
    assert match, "infra/parameters.tf has no secret_placeholder"
    return match.group(1)
