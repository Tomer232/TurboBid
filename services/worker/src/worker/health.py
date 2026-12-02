"""W-8: `GET /healthz` returns 200 while the poll loop ran within the last 60 seconds,
otherwise 503 problem+json. The worker exposes nothing else."""

from __future__ import annotations

import json
import threading
from collections.abc import Callable
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from typing import Any

from tb_common.errors import PROBLEM_CONTENT_TYPE, problem_body
from tb_common.request_id import new_request_id


def make_server(host: str, port: int, is_healthy: Callable[[], bool]) -> ThreadingHTTPServer:
    class HealthHandler(BaseHTTPRequestHandler):
        def do_GET(self) -> None:
            if self.path.split("?", 1)[0] != "/healthz":
                self._problem(404, "not_found", "Unknown route.")
            elif is_healthy():
                self._send(200, {"status": "ok"}, "application/json")
            else:
                self._problem(503, "unhealthy", "The poll loop has not run recently.")

        def _problem(self, status: int, code: str, detail: str) -> None:
            body = problem_body(status, code, detail, request_id=new_request_id())
            self._send(status, body, PROBLEM_CONTENT_TYPE)

        def _send(self, status: int, body: dict[str, Any], content_type: str) -> None:
            data = json.dumps(body).encode()
            self.send_response(status)
            self.send_header("Content-Type", content_type)
            self.send_header("Content-Length", str(len(data)))
            self.end_headers()
            self.wfile.write(data)

        def log_message(self, format: str, *args: object) -> None:
            return  # health probes would flood the log

    server = ThreadingHTTPServer((host, port), HealthHandler)
    server.daemon_threads = True
    return server


def serve_in_background(server: ThreadingHTTPServer) -> threading.Thread:
    thread = threading.Thread(target=server.serve_forever, name="health", daemon=True)
    thread.start()
    return thread
