"""Hourly request limits, counted on stored request rows (spec 015 FB-1, spec 021 LS-3,
spec 008 QA-2).

The caller takes `lock_requester` first, in the same transaction that counts and then stores
the new request, so one requester sending in parallel cannot slip past the limit.
"""

from __future__ import annotations

import math
from datetime import datetime, timedelta
from typing import Any

from sqlalchemy import ColumnElement, func, select
from sqlalchemy.orm import InstrumentedAttribute, Session
from tb_common.errors import ProblemError

RATE_LIMIT_WINDOW = timedelta(hours=1)


def lock_requester(db: Session, requester_key: str) -> None:
    db.execute(select(func.pg_advisory_xact_lock(func.hashtext(requester_key))))


def hourly_limit_wait(
    db: Session,
    created_at: InstrumentedAttribute[Any] | ColumnElement[datetime],
    counted_by: ColumnElement[bool],
    now: datetime,
    limit: int,
) -> timedelta | None:
    """Every stored request counts, whatever its outcome. None while under the limit, else
    the wait until the oldest of the last `limit` requests is an hour old."""
    recent = db.scalars(
        select(created_at)
        .where(counted_by, created_at > now - RATE_LIMIT_WINDOW)
        .order_by(created_at.desc())
        .limit(limit)
    ).all()
    if len(recent) < limit:
        return None
    return recent[-1] + RATE_LIMIT_WINDOW - now


def rate_limited(wait: timedelta, refusal: str) -> ProblemError:
    return ProblemError(
        429,
        "rate_limited",
        refusal,
        headers={"Retry-After": str(max(1, math.ceil(wait.total_seconds())))},
    )


def check_hourly_limit(
    db: Session,
    created_at: InstrumentedAttribute[Any] | ColumnElement[datetime],
    counted_by: ColumnElement[bool],
    now: datetime,
    limit: int,
    refusal: str,
) -> None:
    wait = hourly_limit_wait(db, created_at, counted_by, now, limit)
    if wait is not None:
        raise rate_limited(wait, refusal)
