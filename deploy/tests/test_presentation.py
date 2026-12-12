"""051d (C-9, NF-24), 011 D-1 to D-5: run the real deploy against a fake host."""

from __future__ import annotations

import json
import os
from pathlib import Path

import pytest
from publication_mode import PROTECTED, deploy_mode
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
      *"sent_at IS NULL"*)
        if [[ "$FAIL" != empty ]]; then echo aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa; fi ;;
      *"sent_at IS NOT NULL"*)
        echo progress >> "$STUB_LOG"
        if [[ "$FAIL" == stalled ]]; then echo f; else echo t; fi ;;
      *badge_catalogue_upgrade*)
        case "$FAIL" in
          version) echo '0004|0026|0' ;;
          pending) echo '0004|0027|1' ;;
          wrong_head) echo '0005|0030|0' ;;
          *) cat "$TURBOBID_ROOT/versions" ;;
        esac ;;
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
      *ends_at*)
        if [[ "$FAIL" == expired ]] ||
            [[ "$FAIL" == expires && -e "$TURBOBID_ROOT/started" ]]; then
          echo f
        else
          echo t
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
if [[ "$1" == start ]]; then touch "$TURBOBID_ROOT/started"; fi
if [[ "$*" == "start caddy" ]]; then
  if grep -q 'bind 127.0.0.1' "$TURBOBID_PROXY_CONFIG"; then
    echo "$PPID" > "$TURBOBID_ROOT/probe-pid"
  else
    echo public-listener >> "$STUB_LOG"
  fi
fi
if [[ "$1" == start && "$2" == "$FAIL" ]]; then exit 1; fi
"""


def configure(monkeypatch: pytest.MonkeyPatch, origin: str = "presentation") -> None:
    response = json.loads(SSM_RESPONSE.replace(":80", "demo.example.org"))
    settings = {"FILES_BUCKET": "test-bucket", "EVENTS_QUEUE_URL": "test-queue"}
    if origin:
        settings.update(
            HISTORY_ORIGIN=origin,
            DISCLOSURE_PUBLICATION="live",
            SELLER_REVIEW_BEFORE_PUBLISH="true",
        )
    for key, value in settings.items():
        response["Parameters"].append({"Name": "/turbobid/" + key, "Value": value})
    monkeypatch.setitem(STUBS, "aws", f"cat <<'EOF'\n{json.dumps(response)}\nEOF")


@pytest.fixture
def host(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> Machine:
    machine = Machine(tmp_path)
    configure(monkeypatch, "")
    assert machine.deploy(machine.commit()).returncode == 0
    (machine.root / "versions").write_text("0004|0027|0")
    machine.stub_log.write_text("")
    (machine.origin / "deploy/services").write_bytes((DEPLOY_DIR / "services").read_bytes())
    for directory in ("services/agent", "services/worker", "web"):
        path = machine.origin / directory
        path.mkdir()
        (path / "placeholder").touch()
    write_executable(machine.origin / ".venv/bin/python", SHADOW)
    write_executable(
        machine.origin / ".venv/bin/alembic",
        """
echo "alembic $*" >> "$STUB_LOG"
case "$4" in
  head) exit 0 ;;
  0005)
    if grep -q '^0004' "$TURBOBID_ROOT/versions"; then
      echo '0005|0027|0' > "$TURBOBID_ROOT/versions"
    fi ;;
  0032)
    if [[ "$FAIL" == migration ]]; then echo listing-password >&2; exit 1; fi
    echo '0005|0032|0' > "$TURBOBID_ROOT/versions" ;;
  *) exit 1 ;;
esac
""",
    )
    monkeypatch.setenv("FAIL", "")
    monkeypatch.setitem(STUBS, "runuser", POSTGRES)
    monkeypatch.setitem(STUBS, "systemctl", SYSTEMCTL)
    monkeypatch.setitem(STUBS, "sync", 'echo "sync $*" >> "$STUB_LOG"')
    monkeypatch.setitem(
        STUBS,
        "curl",
        STUBS["curl"]
        + """
if [[ "$*" == *--write-out* ]]; then
  [[ "$*" == *"--resolve demo.example.org:443:127.0.0.1"* ]] || exit 1
  if [[ "$*" == */en && "$FAIL" == killed ]]; then
    if [[ -e "$TURBOBID_ROOT/retrying" ]]; then
      kill -KILL "$(cat "$TURBOBID_ROOT/probe-pid")"
    fi
    touch "$TURBOBID_ROOT/retrying"
    echo 503
  elif [[ "$*" == */en && "$FAIL" == proxy ]]; then echo 503; else echo 200; fi
fi
""",
    )
    monkeypatch.setitem(STUBS, "df", "echo available; echo 4000000000")
    configure(monkeypatch)
    (machine.config_dir / "presentation.request").touch(mode=0o600)
    return machine


@pytest.mark.parametrize("revision", ["0030", "0031", "0032"])
def test_054_retry_requires_auction_ledger_before_shadow(host: Machine, revision: str) -> None:
    versions = host.root / "versions"
    versions.write_text(f"0005|{revision}|0")
    result = host.deploy(host.commit())
    assert result.returncode == 0, result.stderr
    assert versions.read_text().strip() == "0005|0032|0"
    calls = host.stub_calls()
    assert calls.index("upgrade 0032") < calls.index("shadow -m listing.publication_upgrade")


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
        "progress",
        "start web",
        "sync -f",
        "start caddy",
        "curl https://demo.example.org/api/listing/healthz",
        "curl https://demo.example.org/api/agent/healthz",
        "curl https://demo.example.org/he",
        "curl https://demo.example.org/en",
        "stop caddy",
        "public-listener",
    ):
        assert token in calls
        calls = calls.split(token, 1)[1]
    attempt = next((host.config_dir / "presentation-backups").glob("attempt.*"))
    assert (attempt / "turbobid.env").read_bytes() == old
    assert (attempt / "database.dump").stat().st_mode & 0o777 == 0o600
    assert "DISCLOSURE_PUBLICATION='live'" in (host.config_dir / "turbobid.env").read_text()
    assert (host.config_dir / "presentation.live").exists()
    assert (host.tmp / "Caddyfile").read_bytes() == (DEPLOY_DIR / "Caddyfile").read_bytes()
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
        "pending",
        "version",
        "wrong_head",
        "expired",
        "expires",
        "migration",
        "shadow",
        "counts",
        "incomplete",
        "worker",
        "readiness",
        "listing-relay",
        "stalled",
        "web",
    ],
)
def test_hold_on_failure(host: Machine, monkeypatch: pytest.MonkeyPatch, failure: str) -> None:
    monkeypatch.setenv("FAIL", failure)
    if failure == "disk":
        monkeypatch.setitem(STUBS, "df", "echo available; echo 10")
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
    if failure in {"pending", "version"}:
        assert "pg_dump" not in calls and "alembic" not in calls
    if failure in {"migration", "wrong_head"}:
        assert "shadow" not in calls
    if failure == "migration":
        assert (host.root / "versions").read_text().strip() == "0005|0027|0"
    if failure == "readiness":
        assert "start listing-api" not in calls
    if failure == "expired":
        assert "start agent-api" not in calls
    if failure == "expires":
        assert "start web" in calls
    if failure == "counts":
        assert host.deploy(commit).returncode != 0
        assert host.stub_calls().count("pg_dump") == 1
    if failure in {"worker", "migration"}:
        monkeypatch.setenv("FAIL", "")
        retry = host.deploy(commit)
        assert retry.returncode == 0, retry.stderr
        assert host.stub_calls().count("pg_dump") == 2


@pytest.mark.parametrize("changed", [*PROTECTED, "proxy.env"])
@pytest.mark.parametrize("stage", ["first", "retry", "repeat"])
def test_protected_settings(tmp_path: Path, changed: str, stage: str) -> None:
    candidate = tmp_path / "candidate"
    candidate.mkdir()
    marker = "presentation.live" if stage == "repeat" else "presentation.request"
    (tmp_path / marker).touch(mode=0o600)
    settings = "".join(f"{name}='original'\n" for name in PROTECTED)
    flags = (
        "HISTORY_ORIGIN='presentation'\nDISCLOSURE_PUBLICATION='live'\n"
        "SELLER_REVIEW_BEFORE_PUBLISH='true'\n"
    )
    (tmp_path / "turbobid.env").write_text(settings + (flags if stage != "first" else ""))
    (tmp_path / "proxy.env").write_text("original")
    (candidate / "proxy.env").write_text("replacement" if changed == "proxy.env" else "original")
    (candidate / "turbobid.env").write_text(
        settings.replace(f"{changed}='original'", f"{changed}='replacement'") + flags
    )
    with pytest.raises(SystemExit) as error:
        deploy_mode(tmp_path, candidate)
    assert "original" not in str(error.value) and "replacement" not in str(error.value)


def test_pin_survives_failed_attempts_and_pruning(
    host: Machine, monkeypatch: pytest.MonkeyPatch
) -> None:
    original = (host.root / "current").resolve()
    commit = host.commit()
    monkeypatch.setenv("FAIL", "worker")
    for _ in range(2):
        assert host.deploy(commit).returncode != 0
    monkeypatch.setenv("FAIL", "")
    assert host.deploy(commit).returncode == 0
    assert host.deploy(commit).returncode == 0
    assert original.is_dir()
    (host.config_dir / "presentation-backups/pinned").unlink()
    assert host.deploy(commit).returncode == 0
    assert not original.exists()


@pytest.mark.parametrize("failure", ["proxy", "signal"])
def test_interrupted_live_activation_retries_behind_gates(
    host: Machine, monkeypatch: pytest.MonkeyPatch, failure: str
) -> None:
    commit = host.commit()
    monkeypatch.setenv("FAIL", failure)
    monkeypatch.setitem(
        STUBS,
        "sync",
        """
if [[ "$FAIL" == signal && -f "$TURBOBID_CONFIG_DIR/presentation.live" ]]; then
  kill -TERM "$PPID"
fi
""",
    )
    assert host.deploy(commit).returncode != 0
    assert (host.config_dir / "presentation.live").exists()
    assert "public-listener" not in host.stub_calls()
    assert (host.config_dir / "hold-caddy").exists()
    assert not (host.tmp / "turbobid-proxy-probe").exists()
    gate = (host.tmp / "units/caddy.service.d/051.conf").read_text()
    assert "presentation.activating" in gate and "turbobid-proxy-probe" in gate
    if failure == "signal":
        assert "start caddy" not in host.stub_calls()
    monkeypatch.setenv("FAIL", "empty")
    host.stub_log.write_text("")
    retry = host.deploy(commit)
    assert retry.returncode == 0, retry.stderr
    assert "pg_dump" in host.stub_calls() and "progress" not in host.stub_calls()
    assert not list(host.config_dir.glob("hold-*"))
    assert not (host.config_dir / "presentation.activating").exists()


def test_killed_during_english_probe_leaves_only_loopback(
    host: Machine, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setenv("FAIL", "killed")
    commit = host.commit()
    assert host.deploy(commit).returncode == -9
    assert host.stub_calls().count("curl https://demo.example.org/en") == 2
    assert "public-listener" not in host.stub_calls()
    config = (host.tmp / "Caddyfile").read_text()
    assert "bind 127.0.0.1" in config and "auto_https disable_redirects" in config
    assert (host.config_dir / "presentation.activating").exists()
    monkeypatch.setenv("FAIL", "")
    retry = host.deploy(commit)
    assert retry.returncode == 0, retry.stderr
    assert host.stub_calls().count("public-listener") == 1
