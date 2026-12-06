"""Spec 011 AC-3 (H-2, NF-23.a, U-4): the unit files bind every service to 127.0.0.1 and
restart it on failure; Postgres listens on localhost only."""

from __future__ import annotations

import re
import shlex
from urllib.parse import urlsplit

import pytest
from deploy_files import DEPLOY, ServiceLine, services_table, settings_file, unit_file

pytestmark = pytest.mark.nodb

SERVICES = services_table()


def listen_address(service: ServiceLine) -> str:
    """The address a unit's process listens on, from its command line or its settings."""
    command = shlex.split(unit_file(service.unit)["ExecStart"][0])
    for flag in ("--host", "--hostname"):
        if flag in command:
            return command[command.index(flag) + 1]
    if "worker.main" in command:
        return settings_file()["WORKER_HEALTH_HOST"]
    raise AssertionError(f"{service.unit}: cannot tell what address it listens on")


def test_h2_the_five_processes_have_units() -> None:
    """H-2 and U-4: five units, no pricing-api while pricing-service is on hold."""
    assert [service.unit for service in SERVICES] == [
        "listing-api",
        "listing-relay",
        "agent-api",
        "worker",
        "web",
    ]
    assert not (DEPLOY / "systemd" / "pricing-api.service").exists()


@pytest.mark.parametrize("service", SERVICES, ids=lambda service: service.unit)
def test_ac3_unit_restarts_on_failure_and_logs_to_the_journal(service: ServiceLine) -> None:
    unit = unit_file(service.unit)

    assert unit["Restart"] == ["on-failure"]
    assert unit["StandardOutput"] == ["journal"]
    assert unit["StandardError"] == ["journal"]
    assert unit["User"] == ["turbobid"]
    assert unit["WantedBy"] == ["multi-user.target"]


@pytest.mark.parametrize(
    "service",
    [service for service in SERVICES if service.health_check != "-"],
    ids=lambda service: service.unit,
)
def test_ac3_service_listens_on_localhost_only(service: ServiceLine) -> None:
    """NF-23.a: only the reverse proxy listens publicly."""
    assert listen_address(service) == "127.0.0.1"
    assert urlsplit(service.health_check).hostname == "127.0.0.1"


def test_ac3_no_unit_binds_a_public_address() -> None:
    for unit_path in (DEPLOY / "systemd").glob("*.service"):
        assert "0.0.0.0" not in unit_path.read_text(encoding="utf-8"), unit_path.name


def test_ac3_relay_listens_on_nothing() -> None:
    command = unit_file("listing-relay")["ExecStart"][0]
    assert "--port" not in command
    assert "listing.relay" in command


def test_h5_postgres_listens_on_localhost_only() -> None:
    bootstrap = (DEPLOY / "bootstrap.sh").read_text(encoding="utf-8")
    assert re.search(r"listen_addresses = 'localhost'", bootstrap)
