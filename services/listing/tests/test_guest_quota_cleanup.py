"""056 Demo A review: expired guest quota rows go while the service runs, whether or not
visitors arrive, within the under-24-hour retention bound (A2, A3).

Postgres is real. The cleaner runs on its own engine where a test measures connections,
so the app's pool and other tests' clients do not blur the count.
"""

from __future__ import annotations

import asyncio
import hashlib
import logging
import time
from collections.abc import Callable, Iterator
from datetime import datetime, timedelta

import pytest
from fastapi.testclient import TestClient
from listing.db import make_engine, make_sessionmaker
from listing.expired_rows import (
    CLEANUP_BATCH,
    CLEANUP_INTERVAL_SECONDS,
    RETENTION,
    ExpiredRowCleaner,
    forget_all_expired,
)
from listing.models import GuestQuotaEvent
from listing.rate_limit import RATE_LIMIT_WINDOW
from sqlalchemy import Engine, event, func, insert, select
from sqlalchemy.orm import Session, sessionmaker

KEY = hashlib.sha256(b"a guest").hexdigest()


@pytest.fixture
def cleaner_engine(database_url) -> Iterator[Engine]:
    engine = make_engine(database_url)
    yield engine
    engine.dispose()


def add_rows(engine: Engine, created_at: datetime, count: int = 1) -> None:
    rows = [
        {"purpose": "search", "guest_key": KEY, "address_key": KEY, "created_at": created_at}
    ] * count
    with engine.begin() as conn:
        conn.execute(insert(GuestQuotaEvent), rows)


def ages(engine: Engine, now: datetime) -> list[timedelta]:
    with Session(engine) as db:
        stamps = db.scalars(select(GuestQuotaEvent.created_at)).all()
    return sorted(now - stamp for stamp in stamps)


def row_count(engine: Engine) -> int:
    with Session(engine) as db:
        return db.scalar(select(func.count()).select_from(GuestQuotaEvent))


def wait_until(condition: Callable[[], bool], seconds: float = 10.0) -> bool:
    deadline = time.monotonic() + seconds
    while time.monotonic() < deadline:
        if condition():
            return True
        time.sleep(0.02)
    return condition()


class FailingOnce:
    """A session factory whose first transaction fails, as a dropped database would."""

    def __init__(self, sessions: sessionmaker[Session]) -> None:
        self.sessions = sessions
        self.failures_left = 1

    def begin(self):
        if self.failures_left:
            self.failures_left -= 1
            raise ConnectionError("database unavailable")
        return self.sessions.begin()


@pytest.mark.nodb
def test_a2_retention_keeps_the_hour_and_stays_under_a_day():
    assert RETENTION > RATE_LIMIT_WINDOW
    assert RETENTION + timedelta(seconds=CLEANUP_INTERVAL_SECONDS) < timedelta(hours=24)


def test_a2_an_idle_running_service_forgets_downtime_rows_at_startup(app, engine, clock):
    """Rows from before a restart, and no visitor afterwards: the app's own startup pass
    deletes what has expired and keeps what any limit still counts."""
    now = clock()
    add_rows(engine, now - timedelta(hours=30), count=3)
    add_rows(engine, now - RETENTION - timedelta(seconds=1))
    add_rows(engine, now - RETENTION)  # exactly at the edge: kept
    add_rows(engine, now - timedelta(minutes=59, seconds=59))

    with TestClient(app):
        cleaned = wait_until(lambda: row_count(engine) == 2)

    assert cleaned, ages(engine, now)
    assert ages(engine, now) == [timedelta(minutes=59, seconds=59), RETENTION]


def test_a2_a_backlog_larger_than_one_batch_goes_in_bounded_transactions(
    engine, cleaner_engine, clock
):
    now = clock()
    backlog = 2 * CLEANUP_BATCH + 50
    add_rows(engine, now - timedelta(hours=5), count=backlog)
    add_rows(engine, now - timedelta(minutes=30))
    deletes: list[int] = []
    commits: list[int] = []

    def record_delete(conn, cursor, statement, *args) -> None:
        if statement.lstrip().upper().startswith("DELETE"):
            deletes.append(cursor.rowcount)

    event.listen(cleaner_engine, "after_cursor_execute", record_delete)
    event.listen(cleaner_engine, "commit", lambda conn: commits.append(1))
    try:
        deleted = forget_all_expired(make_sessionmaker(cleaner_engine), clock)
    finally:
        event.remove(cleaner_engine, "after_cursor_execute", record_delete)

    assert deleted == backlog
    # One batch per statement, then one empty pass each over challenges, intents and
    # seller draft receipts (059F).
    assert deletes == [CLEANUP_BATCH, CLEANUP_BATCH, 50, 0, 0, 0]
    assert len(commits) == 6  # and per transaction
    assert row_count(engine) == 1
    assert cleaner_engine.pool.checkedout() == 0


def test_a2_cleanup_stops_between_batches(engine, cleaner_engine, clock):
    now = clock()
    add_rows(engine, now - timedelta(hours=5), count=CLEANUP_BATCH + 50)
    asked = iter([False, True])

    deleted = forget_all_expired(make_sessionmaker(cleaner_engine), clock, lambda: next(asked))

    assert deleted == CLEANUP_BATCH and row_count(engine) == 50


def test_a2_while_idle_the_cleaner_keeps_pruning_without_holding_a_connection(
    engine, cleaner_engine, clock
):
    """No reservation is ever made. As the clock moves, each pass removes what has expired;
    between passes the cleaner holds no connection."""
    interval = 0.3
    now = clock()
    add_rows(engine, now - timedelta(minutes=10))
    add_rows(engine, now)
    between_passes: list[int] = []

    async def scenario() -> None:
        cleaner = ExpiredRowCleaner(make_sessionmaker(cleaner_engine), clock, interval)
        cleaner.start()
        await asyncio.sleep(interval / 2)
        between_passes.append(cleaner_engine.pool.checkedout())
        assert row_count(engine) == 2  # nothing has expired yet
        clock.advance(RETENTION - timedelta(minutes=5))  # the older row is now expired
        assert await asyncio.to_thread(wait_until, lambda: row_count(engine) == 1, 5)
        await asyncio.sleep(interval / 3)
        between_passes.append(cleaner_engine.pool.checkedout())
        clock.advance(timedelta(minutes=5, seconds=1))
        assert await asyncio.to_thread(wait_until, lambda: row_count(engine) == 0, 5)
        await cleaner.stop()

    asyncio.run(scenario())

    assert between_passes == [0, 0]
    assert cleaner_engine.pool.checkedout() == 0


def test_a2_a_failed_pass_is_logged_and_the_next_one_recovers(
    engine, cleaner_engine, clock, caplog
):
    caplog.set_level(logging.INFO, logger="listing.expired_rows")
    now = clock()
    add_rows(engine, now - timedelta(hours=3), count=5)
    sessions = FailingOnce(make_sessionmaker(cleaner_engine))

    async def scenario() -> None:
        cleaner = ExpiredRowCleaner(sessions, clock, 0.05)  # type: ignore[arg-type]
        cleaner.start()
        assert await asyncio.to_thread(wait_until, lambda: row_count(engine) == 0, 5)
        await cleaner.stop()

    asyncio.run(scenario())

    failed = [r for r in caplog.records if r.getMessage() == "expired row cleanup failed"]
    cleaned = [r for r in caplog.records if r.getMessage() == "expired row cleanup"]
    assert [r.error for r in failed] == ["ConnectionError"]
    assert sum(r.deleted for r in cleaned) == 5
    assert cleaner_engine.pool.checkedout() == 0


def test_a2_shutdown_is_prompt_while_the_cleaner_sleeps(cleaner_engine, clock):
    async def scenario() -> float:
        cleaner = ExpiredRowCleaner(make_sessionmaker(cleaner_engine), clock)  # 10 min
        cleaner.start()
        await asyncio.sleep(0.2)  # the startup pass is done; the cleaner sleeps
        started = time.monotonic()
        await cleaner.stop()
        return time.monotonic() - started

    assert asyncio.run(scenario()) < 1.0
    assert cleaner_engine.pool.checkedout() == 0


def test_a2_app_shutdown_ends_the_cleaner(app, engine, clock):
    """The app starts and stops its cleaner with each lifespan; rows that expire after the
    app stops are left for the next startup pass."""
    with TestClient(app):
        pass
    now = clock()
    add_rows(engine, now - timedelta(hours=3))
    time.sleep(0.2)
    assert row_count(engine) == 1
    with TestClient(app):
        assert wait_until(lambda: row_count(engine) == 0)
