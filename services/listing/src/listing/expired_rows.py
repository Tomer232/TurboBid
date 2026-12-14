"""Deleting rows nothing can use any more, while the app runs.

Guest quota rows (056 Demo A) are kept for the rolling hour plus an hour of slack, so no
limit loses a row it still counts. Sign-in challenges and return intents (056 Demo B) hold
nonce hashes and a guest's unsent text, so they go as soon as they expire; until then the
routes already refuse them from their expiry instant, deleted or not. Seller draft receipts
(059F) go once their 24-hour replay window ends, also for an owner who never comes back.
Draft file objects nothing owns any more (059G) are deleted by the same pass.

A background task the app runs for its whole life deletes them, whether or not visitors
arrive. Its first pass runs at startup, so rows left over from downtime go at once. A
quota row is therefore never kept longer than `RETENTION` plus one
`CLEANUP_INTERVAL_SECONDS`, far under the 24 hours 056 allows, and a challenge or intent
never outlives its expiry by more than one interval.

Each batch is its own short transaction, and no connection is held while the task sleeps.
"""

from __future__ import annotations

import asyncio
import logging
import threading
from collections.abc import Callable
from contextlib import suppress
from datetime import datetime, timedelta
from typing import Any

from sqlalchemy import ColumnElement, delete, select, tuple_
from sqlalchemy.orm import InstrumentedAttribute, Session, sessionmaker

from listing.draft_file_cleanup import retire_owed_objects
from listing.file_store import FileStore
from listing.models import GuestQuotaEvent, ReturnIntent, SellerDraftOperation, SignInChallenge
from listing.rate_limit import RATE_LIMIT_WINDOW
from listing.seller_draft_operations import expired as receipt_expired

log = logging.getLogger("listing.expired_rows")

RETENTION = RATE_LIMIT_WINDOW + timedelta(hours=1)
CLEANUP_BATCH = 200
CLEANUP_INTERVAL_SECONDS = 10 * 60

PrimaryKey = tuple[InstrumentedAttribute[Any], ...]

# Each table's whole primary key, and when one of its rows has expired.
EXPIRING_ROWS: tuple[tuple[PrimaryKey, Callable[[datetime], ColumnElement[bool]]], ...] = (
    ((GuestQuotaEvent.id,), lambda now: GuestQuotaEvent.created_at < now - RETENTION),
    ((SignInChallenge.id,), lambda now: SignInChallenge.expires_at <= now),
    ((ReturnIntent.handle_hash,), lambda now: ReturnIntent.expires_at <= now),
    ((SellerDraftOperation.owner_id, SellerDraftOperation.operation_id), receipt_expired),
)


def forget_expired_batch(db: Session, key: PrimaryKey, expired: ColumnElement[bool]) -> int:
    """Delete at most one batch of one table's expired rows and return how many went.
    Rows another cleaner has locked are skipped rather than waited for."""
    batch = select(*key).where(expired).limit(CLEANUP_BATCH).with_for_update(skip_locked=True)
    result = db.execute(
        delete(key[0].class_)
        .where(tuple_(*key).in_(batch))
        .execution_options(synchronize_session=False)
    )
    return result.rowcount


def forget_all_expired(
    sessions: sessionmaker[Session],
    clock: Callable[[], datetime],
    stopping: Callable[[], bool] = lambda: False,
) -> int:
    """Delete every expired row, table by table and one batch per transaction, until each
    table's last batch comes back short or the app is stopping. Returns how many went."""
    deleted = 0
    for key, expired_at in EXPIRING_ROWS:
        while True:
            if stopping():
                return deleted
            with sessions.begin() as db:
                batch = forget_expired_batch(db, key, expired_at(clock()))
            deleted += batch
            if batch < CLEANUP_BATCH:
                break
    return deleted


class ExpiredRowCleaner:
    """Runs `forget_all_expired` at startup and then every `interval_seconds`, off the
    event loop. A failed pass is logged and the next one retries."""

    def __init__(
        self,
        sessions: sessionmaker[Session],
        clock: Callable[[], datetime],
        interval_seconds: float = CLEANUP_INTERVAL_SECONDS,
        file_store: FileStore | None = None,
    ) -> None:
        self._sessions = sessions
        self._clock = clock
        self._file_store = file_store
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
            if self._file_store is not None:
                deleted += await asyncio.to_thread(
                    retire_owed_objects,
                    self._sessions,
                    self._file_store,
                    self._clock,
                    self._stopping.is_set,
                )
        except Exception as exc:  # noqa: BLE001 - the next pass retries; the app runs on
            # The type only: a database message could quote a row's values.
            log.error("expired row cleanup failed", extra={"error": type(exc).__name__})
            return
        if deleted:
            log.info("expired row cleanup", extra={"deleted": deleted})
