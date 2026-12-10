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


def test_ac3_web_treats_sigterm_exit_status_as_success() -> None:
    assert unit_file("web").get("SuccessExitStatus") == ["143"]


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


def test_ac14_worker_starts_after_both_api_units() -> None:
    """Boot and deploy order the worker after both API start jobs (spec 011 AC-14)."""
    worker = unit_file("worker")
    api_units = {"listing-api.service", "agent-api.service"}

    assert api_units.issubset(" ".join(worker["After"]).split())
    assert api_units.issubset(" ".join(worker["Wants"]).split())


def test_ac14_worker_waits_for_both_api_health_checks_with_a_deadline() -> None:
    """Spec 011 AC-14: run both probes before starting, even if an API needs time to listen."""
    (pre_start,) = unit_file("worker")["ExecStartPre"]
    timeout, duration, shell, flag, script = shlex.split(pre_start)
    assert (timeout, duration, shell, flag) == ("-/usr/bin/timeout", "30s", "/bin/sh", "-c")

    condition, retry_loop = script.split(";", maxsplit=1)
    health_checks = [
        service.health_check for service in SERVICES if service.unit in {"listing-api", "agent-api"}
    ]
    assert condition.startswith("until ")
    assert retry_loop.strip() == "do sleep 1; done"
    assert [shlex.split(probe) for probe in condition.removeprefix("until ").split("&&")] == [
        ["/usr/bin/curl", "--fail", "--silent", "--max-time", "2", "--output", "/dev/null", url]
        for url in health_checks
    ]


def test_h5_postgres_listens_on_localhost_only() -> None:
    bootstrap = (DEPLOY / "bootstrap.sh").read_text(encoding="utf-8")
    assert re.search(r"listen_addresses = 'localhost'", bootstrap)
