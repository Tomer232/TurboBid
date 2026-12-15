"""How old a loaded dataset may be (NF-5.a). Its own module so the registry card and the
catalog evidence it reads can both use it."""

from __future__ import annotations

from datetime import UTC, date, datetime


def today_utc() -> date:
    return datetime.now(UTC).date()


def is_stale(data_date: date | None, stale_days: int, today: date | None = None) -> bool:
    """NF-5.a: more than `stale_days` old. A dataset never loaded is stale."""
    if data_date is None:
        return True
    return ((today or today_utc()) - data_date).days > stale_days
