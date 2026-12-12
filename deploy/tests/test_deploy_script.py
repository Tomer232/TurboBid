"""Spec 011 AC-4 and AC-5 (D-2 to D-6): deploy/deploy.sh run against a temporary directory.

Real bash, git and Python. The commands that would touch the machine or the network are stubs
on PATH: sudo, systemctl, journalctl, uv, npm, aws, caddy and curl. A stub service is healthy
unless its release holds a file HEALTH reading `unhealthy`, so a rollback to the previous
release makes it healthy again, as a real rollback would.
"""

from __future__ import annotations

import getpass
import os
import shutil
import stat
import subprocess
from dataclasses import dataclass
from pathlib import Path

import pytest

DEPLOY_DIR = Path(__file__).resolve().parents[1]
GIT = shutil.which("git") or "git"
BASH = shutil.which("bash") or "bash"

pytestmark = [
    pytest.mark.nodb,
    pytest.mark.skipif(os.name == "nt", reason="the deploy script runs on Linux"),
]

STUB_SERVICES_TABLE = """\
listing-api    services/listing  http://127.0.0.1:8001/healthz  services/listing/alembic.ini
listing-relay  services/listing  -                              -
pricing-api    services/pricing  http://127.0.0.1:8003/healthz  -
"""

SSM_RESPONSE = """{"Parameters": [
  {"Name": "/turbobid/SESSION_SECRET", "Value": "session-secret-for-tests"},
  {"Name": "/turbobid/ADDRESS_HASH_SALT", "Value": "address-hash-salt-for-tests"},
  {"Name": "/turbobid/LISTING_DATABASE_PASSWORD", "Value": "listing-password"},
  {"Name": "/turbobid/AGENT_DATABASE_PASSWORD", "Value": "agent-password"},
  {"Name": "/turbobid/LANGFUSE_PUBLIC_KEY", "Value": "set-by-hand"},
  {"Name": "/turbobid/SITE_ADDRESS", "Value": ":80"}
]}"""

STUBS = {
    # `sudo --user=x --set-home -- command...` runs the command as the test user.
    "sudo": 'while [[ "$1" != "--" ]]; do shift; done; shift; exec "$@"',
    "systemctl": 'echo "systemctl $*" >> "$STUB_LOG"',
    "journalctl": 'echo "stub journal line for $2"',
    "caddy": 'echo "caddy $*" >> "$STUB_LOG"',
    "npm": 'echo "npm $*" >> "$STUB_LOG"',
    "uv": '[[ -e FAIL_INSTALL ]] && exit 1; echo "uv $*" >> "$STUB_LOG"',
    "aws": f"cat <<'EOF'\n{SSM_RESPONSE}\nEOF",
    "curl": (
        'grep -qs unhealthy "$TURBOBID_ROOT/current/HEALTH" && exit 22\n'
        'echo "curl ${*: -1}" >> "$STUB_LOG"'
    ),
}

ALEMBIC_STUB = 'echo "alembic $* with $DATABASE_URL" >> "$STUB_LOG"'


def write_executable(path: Path, body: str) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(f"#!/usr/bin/env bash\n{body}\n", encoding="utf-8")
    path.chmod(path.stat().st_mode | stat.S_IXUSR | stat.S_IXGRP | stat.S_IXOTH)


def git(repo: Path, *args: str) -> str:
    result = subprocess.run(
        [GIT, "-c", "user.name=test", "-c", "user.email=test@example.com", *args],
        cwd=repo,
        check=True,
        capture_output=True,
        text=True,
    )
    return result.stdout.strip()


@dataclass
class Machine:
    """A temporary stand-in for the instance and the repository it deploys from."""

    tmp: Path

    @property
    def origin(self) -> Path:
        return self.tmp / "origin"

    @property
    def root(self) -> Path:
        return self.tmp / "opt"

    @property
    def stub_log(self) -> Path:
        return self.tmp / "stub.log"

    @property
    def config_dir(self) -> Path:
        return self.tmp / "etc"

    def commit(self, *, health: str = "healthy", fail_install: bool = False) -> str:
        """A commit with the real deploy files, the stub service table and one service."""
        if not self.origin.exists():
            self.origin.mkdir()
            git(self.origin, "init", "--quiet", "--initial-branch=main")
            shutil.copytree(
                DEPLOY_DIR,
                self.origin / "deploy",
                ignore=shutil.ignore_patterns("tests", "__pycache__"),
            )
            (self.origin / "deploy" / "services").write_text(STUB_SERVICES_TABLE)
            (self.origin / "services" / "listing").mkdir(parents=True)
            (self.origin / "services" / "listing" / "alembic.ini").write_text("[alembic]\n")
            write_executable(self.origin / ".venv" / "bin" / "alembic", ALEMBIC_STUB)
        (self.origin / "HEALTH").write_text(health)
        marker = self.origin / "FAIL_INSTALL"
        if fail_install:
            marker.write_text("")
        else:
            marker.unlink(missing_ok=True)
        git(self.origin, "add", "--all")
        git(self.origin, "commit", "--quiet", "--allow-empty", "-m", f"release {health}")
        return git(self.origin, "rev-parse", "HEAD")

    def deploy(self, commit: str) -> subprocess.CompletedProcess[str]:
        stubs = self.tmp / "stubs"
        for name, body in STUBS.items():
            write_executable(stubs / name, body)
        environment = {
            **os.environ,
            "PATH": f"{stubs}{os.pathsep}{os.environ['PATH']}",
            "STUB_LOG": str(self.stub_log),
            "TURBOBID_REPO_URL": str(self.origin),
            "TURBOBID_ROOT": str(self.root),
            "TURBOBID_CONFIG_DIR": str(self.config_dir),
            "TURBOBID_RUNTIME_DIR": str(self.tmp),
            "TURBOBID_UNIT_DIR": str(self.tmp / "units"),
            "TURBOBID_PROXY_CONFIG": str(self.tmp / "Caddyfile"),
            "TURBOBID_USER": getpass.getuser(),
            "TURBOBID_HEALTH_TIMEOUT_SECONDS": "2",
        }
        (self.root / "releases").mkdir(parents=True, exist_ok=True)
        (self.tmp / "units").mkdir(exist_ok=True)
        return subprocess.run(
            [BASH, str(DEPLOY_DIR / "deploy.sh"), commit],
            env=environment,
            capture_output=True,
            text=True,
            timeout=120,
        )

    def current_health(self) -> str:
        return (self.root / "current" / "HEALTH").read_text()

    def releases(self) -> list[Path]:
        return sorted((self.root / "releases").iterdir())

    def stub_calls(self) -> str:
        return self.stub_log.read_text() if self.stub_log.exists() else ""


@pytest.fixture
def machine(tmp_path: Path) -> Machine:
    return Machine(tmp_path)


def test_ac4_healthy_deploy_switches_current_and_restarts(machine: Machine) -> None:
    """AC-4, D-2, D-3: every step runs in order and `current` points at the new release."""
    commit = machine.commit()

    result = machine.deploy(commit)

    assert result.returncode == 0, result.stderr
    assert machine.current_health() == "healthy"
    assert (machine.root / "current").resolve().name.endswith(commit[:12])
    calls = machine.stub_calls()
    assert "uv sync --locked --no-dev" in calls
    assert (
        "alembic -c services/listing/alembic.ini upgrade head with postgresql+psycopg://"
        "turbobid_listing:listing-password@127.0.0.1:5432/turbobid" in calls
    )
    assert "systemctl restart listing-api listing-relay" in calls
    assert "curl http://127.0.0.1:8001/healthz" in calls
    assert calls.index("alembic") < calls.index("systemctl restart")


def test_h4_environment_file_is_private_and_complete(machine: Machine) -> None:
    """H-4: the file holds the repo settings and SSM values, readable only by its owner."""
    machine.deploy(machine.commit())

    environment_file = machine.config_dir / "turbobid.env"
    assert stat.S_IMODE(environment_file.stat().st_mode) == 0o600
    content = environment_file.read_text()
    assert "SESSION_SECRET='session-secret-for-tests'" in content
    assert "REGISTRY_BASE_URL='https://data.gov.il'" in content
    assert "LANGFUSE_PUBLIC_KEY=''" in content
    assert (machine.config_dir / "proxy.env").read_text() == "SITE_ADDRESS=':80'\n"


def test_build_cannot_replace_privileged_helpers(
    machine: Machine, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setitem(
        STUBS,
        "uv",
        """
echo 'raise SystemExit(1)' > deploy/write_environment.py
echo 'raise SystemExit(1)' > deploy/publication_mode.py
echo 'exit 1' > deploy/install_configuration.sh
echo 'exit 1' > deploy/backup.sh
""",
    )
    result = machine.deploy(machine.commit())
    assert result.returncode == 0, result.stderr
    expected = (DEPLOY_DIR / "backup.sh").read_bytes()
    assert (machine.config_dir / "backup.sh").read_bytes() == expected


def test_ac4_unhealthy_deploy_rolls_back_and_fails(machine: Machine) -> None:
    """AC-4, D-4: a release that never becomes healthy is switched back, with its logs."""
    assert machine.deploy(machine.commit()).returncode == 0
    good_release = (machine.root / "current").resolve()

    result = machine.deploy(machine.commit(health="unhealthy"))

    assert result.returncode != 0
    assert (machine.root / "current").resolve() == good_release
    assert machine.current_health() == "healthy"
    assert "FAILED at step: check health" in result.stderr
    assert "stub journal line for listing-api" in result.stderr
    assert "the previous release is serving again" in result.stderr
    assert machine.releases() == [good_release]
    assert machine.stub_calls().count("systemctl restart listing-api listing-relay") == 3


def test_d4_failed_step_before_the_switch_leaves_current_alone(machine: Machine) -> None:
    """D-4: a failing step names itself; the running release is not touched."""
    assert machine.deploy(machine.commit()).returncode == 0
    good_release = (machine.root / "current").resolve()

    result = machine.deploy(machine.commit(fail_install=True))

    assert result.returncode != 0
    assert "FAILED at step: install dependencies" in result.stderr
    assert (machine.root / "current").resolve() == good_release
    assert machine.releases() == [good_release]
    assert machine.stub_calls().count("systemctl restart") == 1


@pytest.mark.parametrize("failure", ["migration", "health"])
def test_d4_restore_both_settings_files(
    machine: Machine, monkeypatch: pytest.MonkeyPatch, failure: str
) -> None:
    assert machine.deploy(machine.commit()).returncode == 0
    original = (machine.root / "current").resolve()
    files = [machine.config_dir / name for name in ("turbobid.env", "proxy.env")]
    before = [path.read_bytes() for path in files]
    monkeypatch.setitem(STUBS, "aws", STUBS["aws"].replace(":80", ":8080"))
    if failure == "migration":
        write_executable(machine.origin / ".venv/bin/alembic", "exit 1")
    result = machine.deploy(machine.commit(health="unhealthy"))
    assert result.returncode != 0
    assert ("run the migrations" if failure == "migration" else "check health") in result.stderr
    assert [path.read_bytes() for path in files] == before
    assert (machine.root / "current").resolve() == original


def test_first_legacy_rollback_preserves_nightly_backup(
    machine: Machine, monkeypatch: pytest.MonkeyPatch
) -> None:
    response = STUBS["aws"].replace(
        '"Parameters": [',
        '"Parameters": ['
        '{"Name": "/turbobid/FILES_BUCKET", "Value": "test-files"},'
        '{"Name": "/turbobid/AWS_REGION", "Value": "us-east-1"},',
    )
    monkeypatch.setitem(STUBS, "aws", response)
    assert machine.deploy(machine.commit()).returncode == 0
    old = (machine.root / "current").resolve()
    (machine.config_dir / "deployments" / old.name).rename(machine.tmp / "unused")
    backup = machine.config_dir / "backup.env"
    backup.unlink()
    result = machine.deploy(machine.commit(health="unhealthy"))
    assert result.returncode != 0
    assert "the previous release is serving again" in result.stderr
    assert (machine.root / "current").resolve() == old
    assert backup.read_text() == "AWS_REGION='us-east-1'\nFILES_BUCKET='test-files'\n"
    assert stat.S_IMODE(backup.stat().st_mode) == 0o600
    assert (machine.config_dir / "backup.sh").is_file()


def test_ac5_service_without_its_directory_is_skipped(machine: Machine) -> None:
    """AC-5, D-6: pricing-api is in the table but services/pricing is not in the release."""
    result = machine.deploy(machine.commit())

    assert result.returncode == 0, result.stderr
    assert "skipping pricing-api" in result.stderr
    assert "pricing-api" not in machine.stub_calls()


def test_d3_keeps_the_last_three_releases(machine: Machine) -> None:
    """D-3: after a healthy deploy, releases beyond the last three are removed."""
    for _ in range(4):
        assert machine.deploy(machine.commit()).returncode == 0

    releases = machine.releases()
    assert len(releases) == 3
    assert (machine.root / "current").resolve() == releases[-1]


MANY_SETTINGS = 'for i in $(seq 500); do echo "setting$i value"; done'


def run_password_login_check(tmp_path: Path, sshd_body: str) -> subprocess.CompletedProcess[str]:
    """Runs check_password_login_off from bootstrap.sh under pipefail, with a stub sshd."""
    write_executable(tmp_path / "stubs" / "sshd", sshd_body)
    function_source = f"sed -n '/^check_password_login_off()/,/^}}/p' {DEPLOY_DIR / 'bootstrap.sh'}"
    script = (
        "set -Eeuo pipefail\n"
        'log() { echo "[bootstrap] $*" >&2; }\n'
        f'eval "$({function_source})"\n'
        "check_password_login_off\n"
    )
    return subprocess.run(
        [BASH, "-c", script],
        env={**os.environ, "PATH": f"{tmp_path / 'stubs'}{os.pathsep}{os.environ['PATH']}"},
        capture_output=True,
        text=True,
        timeout=30,
    )


def test_password_check_passes_when_the_match_comes_before_a_long_output(tmp_path: Path) -> None:
    """grep -q must not make sshd die of SIGPIPE under pipefail."""
    sshd_body = f"echo 'passwordauthentication no'\n{MANY_SETTINGS}"

    assert run_password_login_check(tmp_path, sshd_body).returncode == 0


def test_password_check_fails_when_password_login_is_on(tmp_path: Path) -> None:
    sshd_body = f"echo 'passwordauthentication yes'\n{MANY_SETTINGS}"

    result = run_password_login_check(tmp_path, sshd_body)

    assert result.returncode == 1
    assert "SSH password login is on" in result.stderr


def test_password_check_fails_when_sshd_itself_fails(tmp_path: Path) -> None:
    assert run_password_login_check(tmp_path, "exit 1").returncode == 1
