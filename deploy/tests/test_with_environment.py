"""NF-29 (spec 008, QB-12): identify the service that emitted a trace."""

from __future__ import annotations

import os
import shutil
import subprocess
from pathlib import Path

import pytest

WRAPPER = Path(__file__).resolve().parents[1] / "with_environment.sh"
BASH = shutil.which("bash") or "bash"

pytestmark = [
    pytest.mark.nodb,
    pytest.mark.skipif(os.name == "nt", reason="the deploy wrapper runs on Linux"),
]


@pytest.mark.parametrize(
    ("caller_name", "file_contents", "expected_name"),
    [
        pytest.param(None, "", "turbobid-agent", id="service-default"),
        pytest.param("caller-agent", "", "caller-agent", id="caller-override"),
        pytest.param(None, "OTEL_SERVICE_NAME=file-agent\n", "file-agent", id="file-override"),
    ],
)
def test_qb12_trace_service_name(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
    caller_name: str | None,
    file_contents: str,
    expected_name: str,
) -> None:
    environment_file = tmp_path / "turbobid.env"
    environment_file.write_text(file_contents, encoding="utf-8")
    monkeypatch.setenv("TURBOBID_ENVIRONMENT_FILE", str(environment_file))
    if caller_name is None:
        monkeypatch.delenv("OTEL_SERVICE_NAME", raising=False)
    else:
        monkeypatch.setenv("OTEL_SERVICE_NAME", caller_name)

    result = subprocess.run(
        [BASH, str(WRAPPER), "agent", BASH, "-c", 'printf "%s" "${OTEL_SERVICE_NAME-}"'],
        check=True,
        capture_output=True,
        text=True,
        timeout=10,
    )

    assert result.stdout == expected_name
