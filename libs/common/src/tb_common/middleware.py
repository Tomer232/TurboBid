"""ASGI middleware shared by every service: request id, access log, body size limit."""

from __future__ import annotations

import logging
import re
import time
from collections.abc import Sequence
from dataclasses import dataclass

from starlette.routing import Match
from starlette.types import ASGIApp, Message, Receive, Scope, Send

from tb_common.errors import problem_response
from tb_common.request_id import (
    REQUEST_ID_HEADER,
    accept_or_create,
    reset_request_id,
    set_request_id,
)

log = logging.getLogger("tb_common.access")

DEFAULT_MAX_BODY = 64 * 1024
UNMATCHED_ROUTE = "unmatched"


def route_label(scope: Scope) -> str:
    """The route template a request belongs to, such as /registry/plates/{plate}.

    The access log records this instead of the request path, so path values such as a
    typed plate never reach the logs (ADR 015). A request refused before routing, by
    the body limit for example, is matched against the app's routes here.
    """
    route = scope.get("route")
    if route is None:
        router = getattr(scope.get("app"), "router", None)
        partial = None
        for candidate in getattr(router, "routes", []):
            match, _ = candidate.matches(scope)
            if match is Match.FULL:
                route = candidate
                break
            if match is Match.PARTIAL and partial is None:
                partial = candidate
        route = route or partial
    return getattr(route, "path", None) or UNMATCHED_ROUTE


class RequestIdMiddleware:
    """Outermost middleware: sets the request id, logs the request, and turns
    an unhandled exception into a 500 problem+json that still carries the id."""

    def __init__(self, app: ASGIApp) -> None:
        self.app = app

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] != "http":
            await self.app(scope, receive, send)
            return
        incoming = None
        for name, value in scope.get("headers", []):
            if name.lower() == b"x-request-id":
                incoming = value.decode("latin-1")
                break
        request_id = accept_or_create(incoming)
        scope.setdefault("state", {})["request_id"] = request_id
        token = set_request_id(request_id)
        started = time.perf_counter()
        status_holder = {"status": 500, "started": False}

        async def send_wrapper(message: Message) -> None:
            if message["type"] == "http.response.start":
                status_holder["status"] = message["status"]
                status_holder["started"] = True
                headers = [
                    (k, v) for k, v in message.get("headers", []) if k.lower() != b"x-request-id"
                ]
                headers.append((REQUEST_ID_HEADER.lower().encode(), request_id.encode()))
                message["headers"] = headers
            await send(message)

        try:
            await self.app(scope, receive, send_wrapper)
        except Exception:
            log.exception("unhandled error")
            if status_holder["started"]:
                raise
            response = problem_response(
                500, "internal_error", "Unexpected error.", request_id=request_id
            )
            await response(scope, receive, send_wrapper)
        finally:
            log.info(
                "request",
                extra={
                    "method": scope.get("method"),
                    "route": route_label(scope),
                    "status": status_holder["status"],
                    "duration_ms": round((time.perf_counter() - started) * 1000, 1),
                },
            )
            reset_request_id(token)


@dataclass(frozen=True)
class PathBodyLimit:
    """A different body limit, and the 413 code that goes with it, for matching paths."""

    path: re.Pattern[str]
    max_bytes: int
    code: str


class BodySizeLimitMiddleware:
    """Refuse request bodies larger than the limit with 413, without reading past it.

    The limit is `max_bytes` with code payload_too_large, unless the path matches one of
    `path_limits` (file uploads, for example, which need a larger limit).
    """

    def __init__(
        self,
        app: ASGIApp,
        max_bytes: int = DEFAULT_MAX_BODY,
        path_limits: Sequence[PathBodyLimit] = (),
    ) -> None:
        self.app = app
        self.max_bytes = max_bytes
        self.path_limits = path_limits

    def _limit_for(self, path: str) -> tuple[int, str]:
        for limit in self.path_limits:
            if limit.path.fullmatch(path):
                return limit.max_bytes, limit.code
        return self.max_bytes, "payload_too_large"

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] != "http":
            await self.app(scope, receive, send)
            return
        max_bytes, code = self._limit_for(scope.get("path", ""))
        for name, value in scope.get("headers", []):
            if name.lower() == b"content-length":
                try:
                    declared = int(value)
                except ValueError:
                    declared = 0
                if declared > max_bytes:
                    await self._refuse(scope, receive, send, max_bytes, code)
                    return

        # Read the body up to the limit, then replay it to the app.
        chunks: list[bytes] = []
        total = 0
        more = True
        while more:
            message = await receive()
            if message["type"] == "http.disconnect":
                return
            body = message.get("body", b"")
            total += len(body)
            if total > max_bytes:
                await self._refuse(scope, receive, send, max_bytes, code)
                return
            chunks.append(body)
            more = message.get("more_body", False)

        replayed = False

        async def replay() -> Message:
            nonlocal replayed
            if not replayed:
                replayed = True
                return {"type": "http.request", "body": b"".join(chunks), "more_body": False}
            return await receive()

        await self.app(scope, replay, send)

    async def _refuse(
        self, scope: Scope, receive: Receive, send: Send, max_bytes: int, code: str
    ) -> None:
        response = problem_response(
            413, code, f"Request bodies here are limited to {max_bytes} bytes."
        )
        await response(scope, receive, send)
