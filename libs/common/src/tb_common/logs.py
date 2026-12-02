"""JSON logs: one line per event with service, request_id, level, message."""

from __future__ import annotations

import json
import logging
import sys
from datetime import UTC, datetime

from tb_common.request_id import get_request_id

_STD_ATTRS = set(logging.LogRecord("", 0, "", 0, "", (), None).__dict__.keys()) | {
    "message",
    "asctime",
    "request_id",
    "service",
}

# Keys that must never reach a log line, whatever a caller passes as `extra`.
_REDACTED_KEYS = {"password", "password_hash", "cookie", "set-cookie", "tb_session", "token"}


class RequestIdFilter(logging.Filter):
    def __init__(self, service: str) -> None:
        super().__init__()
        self.service = service

    def filter(self, record: logging.LogRecord) -> bool:
        record.service = self.service
        record.request_id = get_request_id()
        return True


class JsonFormatter(logging.Formatter):
    def format(self, record: logging.LogRecord) -> str:
        payload = {
            "time": datetime.fromtimestamp(record.created, UTC).isoformat(),
            "service": getattr(record, "service", None),
            "request_id": getattr(record, "request_id", None),
            "level": record.levelname.lower(),
            "logger": record.name,
            "message": record.getMessage(),
        }
        for key, value in record.__dict__.items():
            if key in _STD_ATTRS or key.startswith("_"):
                continue
            payload[key] = "[redacted]" if key.lower() in _REDACTED_KEYS else value
        if record.exc_info:
            payload["exc_type"] = record.exc_info[0].__name__ if record.exc_info[0] else None
            payload["exc"] = self.formatException(record.exc_info)
        return json.dumps(payload, ensure_ascii=False, default=str)


def make_handler(service: str, stream=None) -> logging.Handler:
    handler = logging.StreamHandler(stream or sys.stdout)
    handler.setFormatter(JsonFormatter())
    handler.addFilter(RequestIdFilter(service))
    return handler


def configure_logging(service: str, level: str = "INFO") -> None:
    """Send all logs as JSON to stdout. Safe to call more than once."""
    root = logging.getLogger()
    for h in list(root.handlers):
        if getattr(h, "_tb_json", False):
            root.removeHandler(h)
    handler = make_handler(service)
    handler._tb_json = True  # type: ignore[attr-defined]
    root.addHandler(handler)
    root.setLevel(level.upper())
    # uvicorn's access log would print the raw request line; ours is enough.
    logging.getLogger("uvicorn.access").disabled = True
