"""The one clock (spec 002 NF-11).

Every time comparison in the auction rules (the bid deadline, the close check, which
listings are due, `server_time`, and `ends_at` itself) reads `app.state.clock`. It is
server time in UTC; tests replace it to stand exactly at, before or after `ends_at`.
"""

from __future__ import annotations

from collections.abc import Callable
from datetime import UTC, datetime
from typing import Annotated

from fastapi import Depends, Request

ClockFn = Callable[[], datetime]


def system_clock() -> datetime:
    return datetime.now(UTC)


def get_clock(request: Request) -> ClockFn:
    return request.app.state.clock


Clock = Annotated[ClockFn, Depends(get_clock)]
