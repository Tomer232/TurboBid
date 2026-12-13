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
    ("/api/listing/live/publications?since=4", "listing", "/api/v1/live/publications?since=4"),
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


LIVE_EVENTS_PATH = "/api/v1/live/events"


class Upstream(ThreadingHTTPServer):
    def __init__(self, name: str, port: int) -> None:
        self.name = name
        self.paths: list[str] = []
        self.methods: list[str] = []
        self.last_event_ids: list[str | None] = []
        self.release_stream = threading.Event()
        super().__init__(("127.0.0.1", port), RecordingHandler)


class RecordingHandler(BaseHTTPRequestHandler):
    server: Upstream

    def do_GET(self) -> None:
        self.server.paths.append(self.path)
        self.server.methods.append(self.command)
        if self.server.name == "listing" and self.path.startswith(LIVE_EVENTS_PATH):
            self._stream_events()
            return
        body = self.server.name.encode()
        self.send_response(200)
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    do_POST = do_DELETE = do_PATCH = do_GET

    def _stream_events(self) -> None:
        """Like the live feed: one frame now, the next only when the test releases it."""
        self.server.last_event_ids.append(self.headers.get("Last-Event-ID"))
        self.send_response(200)
        self.send_header("Content-Type", "text/event-stream")
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(b"retry: 3000\n\nid: 7\nevent: ready\ndata: {}\n\n")
        self.wfile.flush()
        self.server.release_stream.wait(10)
        self.wfile.write(b"id: 7\nevent: heartbeat\ndata: {}\n\n")
        self.wfile.flush()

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


def test_live_events_stream_through_the_proxy_frame_by_frame(
    proxy_port: int, upstreams: dict[str, Upstream]
) -> None:
    """056 Demo F: the first frame reaches the browser while the upstream still holds the
    stream open, with the cursor header and query passed through."""
    listing = upstreams["listing"]
    listing.release_stream.clear()
    connection = http.client.HTTPConnection("127.0.0.1", proxy_port, timeout=5)
    try:
        path = "/api/listing/live/events?after=7"
        connection.request("GET", path, headers={"Last-Event-ID": "7"})
        response = connection.getresponse()
        assert response.status == 200
        assert response.getheader("Content-Type", "").startswith("text/event-stream")
        assert response.getheader("Cache-Control") == "no-store"
        received = b""
        while b"event: ready" not in received:
            chunk = response.read1(65536)  # times out if the proxy buffers
            assert chunk, "the stream ended before its first frame"
            received += chunk
        assert not listing.release_stream.is_set()
        assert listing.paths[-1] == "/api/v1/live/events?after=7"
        assert listing.last_event_ids[-1] == "7"
        listing.release_stream.set()
        assert b"event: heartbeat" in received + response.read()
    finally:
        listing.release_stream.set()
        connection.close()
