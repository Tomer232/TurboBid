"""Spec 011 AC-2 (H-3): no request through the reverse proxy reaches an `/internal/` path.

Runs the real Caddy with deploy/Caddyfile in front of stub upstreams on the service ports,
which record every path they receive. Skipped where Caddy is not installed, except in CI.
"""

from __future__ import annotations

import http.client
import os
import shutil
import socket
import subprocess
import threading
import time
from collections.abc import Iterator
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

import pytest

CADDYFILE = Path(__file__).resolve().parents[1] / "Caddyfile"
UPSTREAM_PORTS = {"listing": 8001, "agent": 8002, "web": 3000}

pytestmark = pytest.mark.nodb

ATTEMPTS_ON_INTERNAL_PATHS = [
    "/internal/v1/listings/due",
    "/INTERNAL/v1/listings/due",
    "//internal/v1/listings/due",
    "/api/listing/internal/v1/listings/due",
    "/api/listing/../../internal/v1/listings/due",
    "/api/listing/..%2f..%2finternal/v1/listings/due",
    "/api/listing/%2e%2e/%2e%2e/internal/v1/listings/due",
    "/api/listing/healthz/../../../internal/v1/registry/load",
    "/api/agent/%69nternal/v1/answers",
    "/api/agent/../../internal/v1/answers",
    "/mcp/../internal/v1/listings/due",
    "/he/../internal/v1/listings/due",
]

ROUTES = [
    ("/api/listing/listings?limit=5", "listing", "/api/v1/listings?limit=5"),
    ("/api/listing/healthz", "listing", "/healthz"),
    ("/api/agent/anything", "agent", "/api/v1/anything"),
    ("/api/agent/healthz", "agent", "/healthz"),
    ("/mcp", "listing", "/mcp"),
    ("/he/listings/42", "web", "/he/listings/42"),
    ("/", "web", "/"),
]


# Spec 033, spec 034: the question routes that change a question, by method.
WRITE_ROUTES = [
    ("DELETE", "/api/listing/questions/q-1", "/api/v1/questions/q-1"),
    ("PATCH", "/api/listing/questions/q-1/reply", "/api/v1/questions/q-1/reply"),
    ("POST", "/api/listing/questions/q-1/accept", "/api/v1/questions/q-1/accept"),
]


class Upstream(ThreadingHTTPServer):
    def __init__(self, name: str, port: int) -> None:
        self.name = name
        self.paths: list[str] = []
        self.methods: list[str] = []
        super().__init__(("127.0.0.1", port), RecordingHandler)


class RecordingHandler(BaseHTTPRequestHandler):
    server: Upstream

    def do_GET(self) -> None:
        self.server.paths.append(self.path)
        self.server.methods.append(self.command)
        body = self.server.name.encode()
        self.send_response(200)
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    do_POST = do_DELETE = do_PATCH = do_GET

    def log_message(self, format: str, *args: object) -> None:
        pass


def free_port() -> int:
    with socket.socket() as probe:
        probe.bind(("127.0.0.1", 0))
        return probe.getsockname()[1]


def wait_for_port(port: int, seconds: float) -> None:
    deadline = time.monotonic() + seconds
    while time.monotonic() < deadline:
        with socket.socket() as probe:
            if probe.connect_ex(("127.0.0.1", port)) == 0:
                return
        time.sleep(0.1)
    raise TimeoutError(f"nothing listens on {port}")


@pytest.fixture(scope="module")
def upstreams() -> Iterator[dict[str, Upstream]]:
    servers = {name: Upstream(name, port) for name, port in UPSTREAM_PORTS.items()}
    for server in servers.values():
        threading.Thread(target=server.serve_forever, daemon=True).start()
    yield servers
    for server in servers.values():
        server.shutdown()
        server.server_close()


@pytest.fixture(scope="module")
def proxy_port(
    upstreams: dict[str, Upstream], tmp_path_factory: pytest.TempPathFactory
) -> Iterator[int]:
    caddy = shutil.which("caddy")
    if caddy is None:
        if os.environ.get("CI"):
            pytest.fail("Caddy must be installed in CI (see .github/workflows/ci.yml)")
        pytest.skip("Caddy is not installed")
    port = free_port()
    data_dir = tmp_path_factory.mktemp("caddy")
    process = subprocess.Popen(
        [caddy, "run", "--adapter", "caddyfile", "--config", str(CADDYFILE)],
        env={
            **os.environ,
            "SITE_ADDRESS": f":{port}",
            "XDG_DATA_HOME": str(data_dir),
            "XDG_CONFIG_HOME": str(data_dir),
        },
        stdout=subprocess.DEVNULL,
        stderr=subprocess.DEVNULL,
    )
    try:
        wait_for_port(port, 15)
        yield port
    finally:
        process.terminate()
        process.wait(timeout=10)


def request(port: int, path: str, method: str = "GET") -> tuple[int, str]:
    """Send `path` exactly as written: no client-side normalising or re-encoding."""
    connection = http.client.HTTPConnection("127.0.0.1", port, timeout=5)
    try:
        connection.request(method, path)
        response = connection.getresponse()
        return response.status, response.read().decode()
    finally:
        connection.close()


def all_paths(upstreams: dict[str, Upstream]) -> list[str]:
    return [path for server in upstreams.values() for path in server.paths]


@pytest.mark.parametrize("path", ATTEMPTS_ON_INTERNAL_PATHS)
def test_ac2_internal_paths_answer_404_and_reach_no_service(
    path: str, proxy_port: int, upstreams: dict[str, Upstream]
) -> None:
    """AC-2, H-3: blocked before any rewrite, however the path is spelled."""
    before = len(all_paths(upstreams))

    status, _ = request(proxy_port, path)

    assert status == 404
    assert all_paths(upstreams)[before:] == []


@pytest.mark.parametrize(("path", "service", "upstream_path"), ROUTES)
def test_h3_routes_reach_the_right_service_and_path(
    path: str, service: str, upstream_path: str, proxy_port: int, upstreams: dict[str, Upstream]
) -> None:
    """H-3: /api/listing and /api/agent map to /api/v1, /mcp to listing-service, the rest to
    the web app. The health routes map to each service's root /healthz (AC-7)."""
    status, body = request(proxy_port, path)

    assert (status, body) == (200, service)
    assert upstreams[service].paths[-1] == upstream_path


@pytest.mark.parametrize(("method", "path", "upstream_path"), WRITE_ROUTES)
def test_question_writes_reach_listing_service_with_their_method(
    method: str, path: str, upstream_path: str, proxy_port: int, upstreams: dict[str, Upstream]
) -> None:
    """Spec 033 and spec 034 section 4: removing a question, editing a reply and publishing
    an answer as it is pass the proxy as sent."""
    status, body = request(proxy_port, path, method)

    assert (status, body) == (200, "listing")
    assert upstreams["listing"].paths[-1] == upstream_path
    assert upstreams["listing"].methods[-1] == method
