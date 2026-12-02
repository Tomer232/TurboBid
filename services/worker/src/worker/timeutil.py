"""UTC times (README: times are UTC, ISO 8601 in JSON)."""

from __future__ import annotations

import math
from datetime import UTC, datetime


def utcnow() -> datetime:
    return datetime.now(UTC)


def parse_utc(value: str) -> datetime:
    """Parse ISO 8601; a value without an offset is taken as UTC."""
    parsed = datetime.fromisoformat(value.replace("Z", "+00:00"))
    if parsed.tzinfo is None:
        return parsed.replace(tzinfo=UTC)
    return parsed.astimezone(UTC)


def ceil_to_second(value: datetime) -> datetime:
    """Round up to a whole second, so a schedule never fires before the time it stands for."""
    return datetime.fromtimestamp(math.ceil(value.timestamp()), UTC)
