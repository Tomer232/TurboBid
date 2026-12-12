"""051d (C-9, NF-24), 011 D-1 to D-5: run the real deploy against a fake host."""

from __future__ import annotations

import json
import os
from pathlib import Path

import pytest
from test_deploy_script import DEPLOY_DIR, SSM_RESPONSE, STUBS, Machine, write_executable

pytestmark = [pytest.mark.nodb, pytest.mark.skipif(os.name == "nt", reason="Linux")]

POSTGRES = """
shift 3
echo "$1 ${2:-}" >> "$STUB_LOG"
case "$1" in
  pg_dump) echo private-dump ;;
  pg_restore) grep -q private-dump && [[ "$FAIL" != restore ]] ;;
  dropdb) [[ "$2" =~ ^tb051_[a-z0-9]{10}$ ]] ;;
  psql)
    case "${*: -1}" in
      *pg_stat_activity*) echo 0 ;;
      *pg_tables*) echo 5 ;;
      *history_vehicles*) if [[ "$FAIL" == genuine ]]; then echo 1; else echo 0; fi ;;
      *pg_database_size*) echo 100 ;;
      *data_directory*) echo "$TURBOBID_ROOT" ;;
      *FILTER*)
        if [[ "$FAIL" == counts && -f "$TURBOBID_ROOT/shadow" ]]; then
          echo '2|4|1|2|3|4|5|7'
        elif [[ "$FAIL" == mismatch && "$*" == *" -d tb051_"* ]]; then
          echo '2|4|1|2|3|4|5|4'
        else
          echo '2|4|1|2|3|4|5|6'
        fi ;;
      *publications*) echo 2 ;;
      CREATE*) [[ "$FAIL" != collision ]] ;;
      REVOKE*|ALTER*) ;;
      *) exit 1 ;;
    esac ;;
  *) exit 1 ;;
esac
"""

SHADOW = """
[[ "$DISCLOSURE_PUBLICATION" == shadow && "$DATABASE_URL" == *turbobid_listing* ]] || exit 1
echo "shadow $*" >> "$STUB_LOG"
touch "$TURBOBID_ROOT/shadow"
if [[ "$FAIL" == shadow ]]; then exit 1; fi
if [[ "$FAIL" == incomplete ]]; then
  echo "{'live': 2, 'evaluated': 1, 'moved': 0}"
else
  echo "{'live': 2, 'evaluated': 2, 'moved': 1}"
fi
"""

SYSTEMCTL = """
echo "systemctl $*" >> "$STUB_LOG"
if [[ "$1" == show ]]; then echo inactive; fi
if [[ "$1" == start && "$2" == "$FAIL" ]]; then exit 1; fi
"""


def configure(monkeypatch: pytest.MonkeyPatch, origin: str = "presentation") -> None:
    response = json.loads(SSM_RESPONSE)
    for key, value in {
        "HISTORY_ORIGIN": origin,
        "DISCLOSURE_PUBLICATION": "live",
        "SELLER_REVIEW_BEFORE_PUBLISH": "true",
    }.items():
        response["Parameters"].append({"Name": "/turbobid/" + key, "Value": value})
    monkeypatch.setitem(STUBS, "aws", f"cat <<'EOF'\n{json.dumps(response)}\nEOF")


@pytest.fixture
def host(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> Machine:
    machine = Machine(tmp_path)
    assert machine.deploy(machine.commit()).returncode == 0
    machine.stub_log.write_text("")
    (machine.origin / "deploy/services").write_bytes((DEPLOY_DIR / "services").read_bytes())
    for directory in ("services/agent", "services/worker", "web"):
        path = machine.origin / directory
        path.mkdir()
        (path / "placeholder").touch()
    write_executable(machine.origin / ".venv/bin/python", SHADOW)
    monkeypatch.setenv("FAIL", "")
    monkeypatch.setitem(STUBS, "runuser", POSTGRES)
    monkeypatch.setitem(STUBS, "systemctl", SYSTEMCTL)
    monkeypatch.setitem(STUBS, "df", "echo available; echo 4000000000")
    configure(monkeypatch)
    (machine.config_dir / "presentation.request").touch(mode=0o600)
    return machine


def test_cutover_then_normal_deploy(host: Machine) -> None:
    old = (host.config_dir / "turbobid.env").read_bytes()
    commit = host.commit()
    result = host.deploy(commit)
    assert result.returncode == 0, result.stderr
    calls = host.stub_calls()
    for token in (
        "npm run build",
        "stop caddy",
        "stop listing-relay",
        "stop worker",
        "stop listing-api",
        "stop agent-api",
        "pg_dump",
        "pg_restore",
        "dropdb tb051_",
        "alembic -c services/agent",
        "alembic -c services/listing",
        "shadow -m listing.publication_upgrade",
        "start agent-api",
        "curl http://127.0.0.1:8002",
        "start listing-api",
        "curl http://127.0.0.1:8001",
        "start worker",
        "curl http://127.0.0.1:8004",
        "start listing-relay",
        "start web",
        "start caddy",
    ):
        assert token in calls
        calls = calls.split(token, 1)[1]
    attempt = next((host.config_dir / "presentation-backups").glob("attempt.*"))
    assert (attempt / "turbobid.env").read_bytes() == old
    assert (attempt / "database.dump").stat().st_mode & 0o777 == 0o600
    assert "DISCLOSURE_PUBLICATION='live'" in (host.config_dir / "turbobid.env").read_text()
    assert (host.config_dir / "presentation.live").exists()
    assert host.deploy(commit).returncode == 0
    assert host.stub_calls().count("pg_dump") == 1


@pytest.mark.parametrize("failure", ["unarmed", "genuine", "public"])
def test_deny_before_pause(host: Machine, monkeypatch: pytest.MonkeyPatch, failure: str) -> None:
    marker = host.config_dir / "presentation.request"
    if failure == "unarmed":
        marker.unlink()
    elif failure == "genuine":
        configure(monkeypatch, "genuine")
    else:
        marker.chmod(0o644)
    old = (host.config_dir / "turbobid.env").read_bytes()
    assert host.deploy(host.commit()).returncode != 0
    assert (host.config_dir / "turbobid.env").read_bytes() == old
    assert "systemctl" not in host.stub_calls()


@pytest.mark.parametrize(
    "failure",
    [
        "genuine",
        "disk",
        "collision",
        "restore",
        "mismatch",
        "migration",
        "shadow",
        "counts",
        "incomplete",
        "worker",
        "readiness",
        "listing-relay",
        "web",
    ],
)
def test_hold_on_failure(host: Machine, monkeypatch: pytest.MonkeyPatch, failure: str) -> None:
    monkeypatch.setenv("FAIL", failure)
    if failure == "disk":
        monkeypatch.setitem(STUBS, "df", "echo available; echo 10")
    if failure == "migration":
        write_executable(host.origin / ".venv/bin/alembic", "echo listing-password >&2; exit 1")
    if failure == "readiness":
        monkeypatch.setitem(STUBS, "curl", '[[ "$*" != *8002* ]]')
    commit = host.commit()
    result = host.deploy(commit)
    assert result.returncode != 0
    assert "Never restart old consumers" in result.stderr
    assert "listing-password" not in result.stderr + result.stdout
    assert (host.config_dir / "presentation.request").exists()
    assert len(list(host.config_dir.glob("hold-*"))) == 6
    calls = host.stub_calls()
    assert "restart" not in calls and "start caddy" not in calls
    if failure in {"genuine", "disk", "collision", "restore", "mismatch"}:
        assert "alembic" not in calls
    if failure == "collision":
        assert "dropdb" not in calls
    if failure == "migration":
        assert "shadow" not in calls
    if failure == "readiness":
        assert "start listing-api" not in calls
    if failure == "counts":
        assert host.deploy(commit).returncode != 0
        assert host.stub_calls().count("pg_dump") == 1
    if failure == "worker":
        monkeypatch.setenv("FAIL", "")
        retry = host.deploy(commit)
        assert retry.returncode == 0, retry.stderr
        assert host.stub_calls().count("pg_dump") == 2
