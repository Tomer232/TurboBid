"""Spec 011 AC-16 (U-9, H-4): every setting a service reads has a source in the deploy, and
the environment file is assembled as specified (deploy/write_environment.py)."""

from __future__ import annotations

import io
import json
import re

import pytest
import write_environment
from deploy_files import (
    REPO,
    settings_file,
    terraform_secret_placeholder,
    terraform_ssm_settings,
)

pytestmark = pytest.mark.nodb

SETTINGS_MODULES = sorted(REPO.glob("services/*/src/*/settings.py"))
SERVICE_SOURCES = sorted(REPO.glob("services/*/src/**/*.py"))
# Set per service by deploy/with_environment.sh from <SERVICE>_DATABASE_URL.
SET_BY_THE_WRAPPER = {"DATABASE_URL"}


def settings_required_by_services() -> set[str]:
    names = set()
    for source in SERVICE_SOURCES:
        text = source.read_text(encoding="utf-8")
        names |= set(re.findall(r'env_str\(\s*"([A-Z][A-Z0-9_]*)",\s*required=True', text))
        names |= set(re.findall(r'required\(\s*(?:[\w.]+,\s*)?"([A-Z][A-Z0-9_]*)"\s*\)', text))
    return names


def settings_read_by_services() -> set[str]:
    names = settings_required_by_services()
    for module in SETTINGS_MODULES:
        text = module.read_text(encoding="utf-8")
        names |= set(re.findall(r'env_(?:str|int|bool)\(\s*"([A-Z][A-Z0-9_]*)"', text))
    web_example = (REPO / "web" / ".env.example").read_text(encoding="utf-8")
    names |= set(re.findall(r"^([A-Z][A-Z0-9_]*)=", web_example, re.MULTILINE))
    return names


def deploy_sources() -> set[str]:
    account, secrets = terraform_ssm_settings()
    return set(settings_file()) | account | secrets | SET_BY_THE_WRAPPER


def test_ac16_the_scan_finds_the_known_settings() -> None:
    """Guards the scan itself: a renamed helper must not make the next test pass vacuously."""
    assert {"SESSION_SECRET", "DOCUMENT_MODEL_ID", "SCHEDULER_ROLE_ARN", "LISTING_API_URL"} <= (
        settings_read_by_services()
    )
    assert {"SESSION_SECRET", "FILES_BUCKET", "DOCUMENT_MODEL_ID", "EVENTS_QUEUE_URL"} <= (
        settings_required_by_services()
    )


def test_ac16_every_setting_a_service_reads_has_a_source() -> None:
    """AC-16: in deploy/settings.env, an SSM parameter from infra/, or the wrapper."""
    assert settings_read_by_services() - deploy_sources() == set()


def test_ac16_required_settings_are_never_empty_in_the_repo() -> None:
    account, secrets = terraform_ssm_settings()
    repo_settings = settings_file()
    for name in settings_required_by_services():
        assert name in account | secrets or repo_settings.get(name), name


def test_h4_no_secret_or_account_value_is_committed() -> None:
    """NF-22: names that come from SSM are never also given a value in the repo."""
    account, secrets = terraform_ssm_settings()
    assert (account | secrets) & set(settings_file()) == set()


def test_h4_placeholder_and_secret_names_agree_with_terraform() -> None:
    _, secrets = terraform_ssm_settings()
    assert terraform_secret_placeholder() == write_environment.NOT_SET_YET
    assert set(write_environment.REQUIRED_SECRETS) <= secrets
    assert {f"{service}_DATABASE_PASSWORD" for service in write_environment.DATABASE_ROLES} <= (
        secrets
    )


def ssm_response(**values: str) -> dict:
    return {
        "Parameters": [
            {"Name": f"/turbobid/{name}", "Value": value} for name, value in values.items()
        ]
    }


SECRETS = {
    "SESSION_SECRET": "s" * 40,
    "ADDRESS_HASH_SALT": "a" * 40,
    "LISTING_DATABASE_PASSWORD": "listing/pass word",
    "AGENT_DATABASE_PASSWORD": "agent-pass",
}


def test_h4_database_urls_carry_each_role_and_an_encoded_password() -> None:
    environment = write_environment.build_environment(
        REPO / "deploy" / "settings.env", ssm_response(**SECRETS)
    )

    assert environment["LISTING_DATABASE_URL"] == (
        "postgresql+psycopg://turbobid_listing:listing%2Fpass%20word@127.0.0.1:5432/turbobid"
    )
    assert environment["AGENT_DATABASE_URL"].startswith("postgresql+psycopg://turbobid_agent:")


def test_h4_a_required_secret_at_its_placeholder_stops_the_deploy(capsys, monkeypatch) -> None:
    response = ssm_response(**{**SECRETS, "SESSION_SECRET": "set-by-hand"})
    monkeypatch.setattr("sys.stdin", io.StringIO(json.dumps(response)))

    status = write_environment.main(
        ["--settings", str(REPO / "deploy" / "settings.env"), "--output-dir", "unused"]
    )

    assert status == 1
    assert "/turbobid/SESSION_SECRET" in capsys.readouterr().err


def test_u7_langfuse_keys_at_their_placeholder_are_written_empty() -> None:
    response = ssm_response(**SECRETS, LANGFUSE_SECRET_KEY="set-by-hand", SITE_ADDRESS=":80")
    environment = write_environment.build_environment(REPO / "deploy" / "settings.env", response)
    assert environment["LANGFUSE_SECRET_KEY"] == ""


def test_h4_a_parameter_that_is_not_a_variable_name_stops_the_deploy_before_any_write(
    capsys, monkeypatch, tmp_path
) -> None:
    existing = b"SESSION_SECRET='from the last deploy'\n"
    (tmp_path / "turbobid.env").write_bytes(existing)
    (tmp_path / "proxy.env").write_bytes(b"")
    response = ssm_response(**SECRETS)
    response["Parameters"].append(
        {"Name": "/turbobid/demo/seller-1-password", "Value": "value-that-must-not-print"}
    )
    monkeypatch.setattr("sys.stdin", io.StringIO(json.dumps(response)))

    status = write_environment.main(
        ["--settings", str(REPO / "deploy" / "settings.env"), "--output-dir", str(tmp_path)]
    )

    captured = capsys.readouterr()
    assert status == 1
    assert "/turbobid/demo/seller-1-password" in captured.err
    assert "value-that-must-not-print" not in captured.err
    assert (tmp_path / "turbobid.env").read_bytes() == existing
    assert (tmp_path / "proxy.env").read_bytes() == b""


def test_h4_a_value_with_a_quote_is_refused() -> None:
    with pytest.raises(write_environment.DeployEnvironmentError):
        write_environment.render({"NAME": "it's"})
