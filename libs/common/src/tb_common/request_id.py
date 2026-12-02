"""Request id: read X-Request-Id or create one, expose it to logs and errors."""

from __future__ import annotations

import re
import uuid
from contextvars import ContextVar

REQUEST_ID_HEADER = "X-Request-Id"
_SAFE = re.compile(r"^[A-Za-z0-9._:-]{1,128}$")

_request_id: ContextVar[str | None] = ContextVar("request_id", default=None)


def get_request_id() -> str | None:
    """Return the request id of the request being handled, if any."""
    return _request_id.get()


def set_request_id(value: str | None):
    """Set the current request id; returns a token for reset."""
    return _request_id.set(value)


def reset_request_id(token) -> None:
    _request_id.reset(token)


def new_request_id() -> str:
    return uuid.uuid4().hex


def accept_or_create(incoming: str | None) -> str:
    """Keep a caller's id when it is short and plain; otherwise make a new one."""
    if incoming and _SAFE.match(incoming):
        return incoming
    return new_request_id()
