"""Calls to other services (W-6): request id passed on, 5 s timeout, two retries on
timeouts, transport errors and 5xx, then raise."""

from __future__ import annotations

import logging
import time
from collections.abc import Callable, Sequence
from typing import Any

import httpx
from tb_common.request_id import REQUEST_ID_HEADER, get_request_id, new_request_id

log = logging.getLogger("worker.service_client")


class ServiceUnavailable(RuntimeError):
    """The service kept timing out or answering 5xx after every retry.

    `status_code` and `code` describe the last answer when there was one, so a caller can
    tell a named failure (spec 006c: `503 ai_unavailable`) from any other outage.
    """

    def __init__(
        self, message: str, *, status_code: int | None = None, code: str | None = None
    ) -> None:
        super().__init__(message)
        self.status_code = status_code
        self.code = code


class RejectedRequest(RuntimeError):
    """The service answered a 4xx the calling flow does not expect. Our own request was
    wrong, so retrying cannot help (spec 006c O-7)."""

    def __init__(self, route: str, status_code: int, code: str | None) -> None:
        super().__init__(f"{route} returned {status_code} {code}")
        self.route = route
        self.status_code = status_code
        self.code = code


def response_json(response: httpx.Response) -> dict[str, Any]:
    """The body as a JSON object, or an empty dict when it is not one."""
    try:
        data = response.json()
    except ValueError:
        return {}
    return data if isinstance(data, dict) else {}


def require_status(response: httpx.Response, expected: int, route: str) -> None:
    """Raise RejectedRequest unless the response has the expected status. Statuses of 500
    and above never get here: ServiceClient.request has already raised for them."""
    if response.status_code != expected:
        raise RejectedRequest(route, response.status_code, response_json(response).get("code"))


class ServiceClient:
    def __init__(
        self,
        base_url: str,
        *,
        timeout: float = 5.0,
        retries: int = 2,
        backoff: Sequence[float] = (0.2, 0.5),
        transport: httpx.BaseTransport | None = None,
        sleep: Callable[[float], None] = time.sleep,
    ) -> None:
        self._client = httpx.Client(base_url=base_url, timeout=timeout, transport=transport)
        self._retries = retries
        self._backoff = tuple(backoff) or (0.0,)
        self._sleep = sleep

    def close(self) -> None:
        self._client.close()

    def request(self, method: str, path: str, **kwargs: Any) -> httpx.Response:
        """Send the request; return any response below 500, raise ServiceUnavailable otherwise."""
        headers = dict(kwargs.pop("headers", None) or {})
        headers[REQUEST_ID_HEADER] = get_request_id() or new_request_id()
        attempts = 1 + self._retries
        last_error = ""
        last_response: httpx.Response | None = None
        for attempt in range(1, attempts + 1):
            try:
                response = self._client.request(method, path, headers=headers, **kwargs)
            except httpx.TransportError as exc:
                last_error = type(exc).__name__
                last_response = None
            else:
                if response.status_code < 500:
                    return response
                last_error = f"HTTP {response.status_code}"
                last_response = response
            log.warning(
                "service call failed",
                extra={
                    "method": method,
                    "path": path,
                    "attempt": attempt,
                    "attempts": attempts,
                    "error": last_error,
                },
            )
            if attempt < attempts:
                self._sleep(self._backoff[min(attempt - 1, len(self._backoff) - 1)])
        raise ServiceUnavailable(
            f"{method} {path} failed {attempts} times: {last_error}",
            status_code=last_response.status_code if last_response is not None else None,
            code=response_json(last_response).get("code") if last_response is not None else None,
        )
