"""The queue message as a handler sees it (W-1, W-5)."""

from __future__ import annotations

import json
from collections.abc import Callable
from dataclasses import dataclass, field
from typing import Any

from tb_common.request_id import accept_or_create


class BadMessage(ValueError):
    """The body is not `{event_type: str, payload: object}`."""


@dataclass(frozen=True)
class Message:
    """One event taken off the queue.

    `extend_visibility(seconds)` asks SQS to keep this message hidden for `seconds` more
    from now, for handlers that run longer than the queue's visibility timeout (W-5).
    """

    event_type: str
    payload: dict[str, Any]
    request_id: str
    message_id: str
    receive_count: int
    _extend: Callable[[int], None] = field(repr=False, compare=False)

    def extend_visibility(self, seconds: int) -> None:
        if not 0 <= seconds <= 43200:
            raise ValueError("visibility timeout must be between 0 and 43200 seconds")
        self._extend(seconds)


class InvalidPayload(ValueError):
    """The payload lacks a field the handler needs. Raised so the message is redelivered
    and ends in the dead-letter queue instead of disappearing (NF-7)."""


def payload_id(message: Message, name: str) -> str:
    """A non-empty string field of the payload, for example `listing_id`."""
    value = message.payload.get(name)
    if not isinstance(value, str) or not value:
        raise InvalidPayload(f"payload.{name} is missing")
    return value


def parse_body(body: str) -> tuple[str, dict[str, Any]]:
    """Return (event_type, payload) or raise BadMessage."""
    try:
        data = json.loads(body)
    except (TypeError, ValueError) as exc:
        raise BadMessage("body is not JSON") from exc
    if not isinstance(data, dict):
        raise BadMessage("body is not a JSON object")
    event_type = data.get("event_type")
    payload = data.get("payload")
    if not isinstance(event_type, str) or not event_type:
        raise BadMessage("event_type is missing or not a string")
    if not isinstance(payload, dict):
        raise BadMessage("payload is missing or not an object")
    return event_type, payload


def request_id_of(payload: dict[str, Any] | None) -> str:
    """The payload's request_id when it is usable, otherwise a new one (W-6, NF-30)."""
    value = payload.get("request_id") if payload else None
    return accept_or_create(value if isinstance(value, str) else None)


def encode(event_type: str, payload: dict[str, Any]) -> str:
    return json.dumps({"event_type": event_type, "payload": payload}, separators=(",", ":"))
