"""Deleting guest quota rows that no limit can count any more (056 Demo A).

Rows are kept for the rolling hour plus an hour of slack, then deleted by a background task
the app runs for its whole life, whether or not visitors arrive. Its first pass runs at
startup, so rows left over from downtime go at once. A row is therefore never kept longer
than `RETENTION` plus one `CLEANUP_INTERVAL_SECONDS`, far under the 24 hours 056 allows.

Each batch is its own short transaction, and no connection is held while the task sleeps.
"""

from __future__ import annotations

import asyncio
import logging
import threading
from collections.abc import Callable
from contextlib import suppress
from datetime import datetime, timedelta

from sqlalchemy import delete, select
from sqlalchemy.orm import Session, sessionmaker

from listing.models import GuestQuotaEvent
from listing.rate_limit import RATE_LIMIT_WINDOW

log = logging.getLogger("listing.guest_quota")

RETENTION = RATE_LIMIT_WINDOW + timedelta(hours=1)
CLEANUP_BATCH = 200
CLEANUP_INTERVAL_SECONDS = 10 * 60


def forget_expired_batch(db: Session, now: datetime) -> int:
    """Delete at most one batch of expired rows and return how many went. Rows another
    cleaner has locked are skipped rather than waited for."""
    expired = (
        select(GuestQuotaEvent.id)
        .where(GuestQuotaEvent.created_at < now - RETENTION)
        .order_by(GuestQuotaEvent.created_at)
        .limit(CLEANUP_BATCH)
        .with_for_update(skip_locked=True)
    )
    result = db.execute(
        delete(GuestQuotaEvent)
        .where(GuestQuotaEvent.id.in_(expired.scalar_subquery()))
        .execution_options(synchronize_session=False)
    )
    return result.rowcount


def forget_all_expired(
    sessions: sessionmaker[Session],
    clock: Callable[[], datetime],
    stopping: Callable[[], bool] = lambda: False,
) -> int:
    """Delete every expired row, one batch per transaction, until a batch comes back short
    or the app is stopping. Returns how many rows went."""
    deleted = 0
    while not stopping():
        with sessions.begin() as db:
            batch = forget_expired_batch(db, clock())
        deleted += batch
        if batch < CLEANUP_BATCH:
            break
    return deleted


class GuestQuotaCleaner:
    """Runs `forget_all_expired` at startup and then every `interval_seconds`, off the
    event loop. A failed pass is logged and the next one retries."""

    def __init__(
        self,
        sessions: sessionmaker[Session],
        clock: Callable[[], datetime],
        interval_seconds: float = CLEANUP_INTERVAL_SECONDS,
    ) -> None:
        self._sessions = sessions
        self._clock = clock
        self._interval_seconds = interval_seconds
        self._stopping = threading.Event()  # read by the pass, in its worker thread
        self._wake: asyncio.Event | None = None
        self._task: asyncio.Task[None] | None = None

    def start(self) -> None:
        self._wake = asyncio.Event()
        self._task = asyncio.create_task(self._run())

    async def stop(self) -> None:
        """Wait for the batch in progress, if any, to commit; then end the task."""
        self._stopping.set()
        if self._wake is not None:
            self._wake.set()
        if self._task is not None:
            await self._task

    async def _run(self) -> None:
        assert self._wake is not None
        while not self._stopping.is_set():
            await self._pass()
            with suppress(TimeoutError):
                await asyncio.wait_for(self._wake.wait(), self._interval_seconds)

    async def _pass(self) -> None:
        try:
            deleted = await asyncio.to_thread(
                forget_all_expired, self._sessions, self._clock, self._stopping.is_set
            )
        except Exception as exc:  # noqa: BLE001 - the next pass retries; the app runs on
            # The type only: a database message could quote a row's values.
            log.error("guest quota cleanup failed", extra={"error": type(exc).__name__})
            return
        if deleted:
            log.info("guest quota cleanup", extra={"deleted": deleted})
