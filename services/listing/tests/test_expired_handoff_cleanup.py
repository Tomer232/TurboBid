"""056 Demo B local review: expired sign-in challenges and return intents hold private text
and secrets' hashes, so the app's cleanup task deletes them while it runs, at startup and
through quiet periods, not only when the next visitor keeps an action. Logical expiry stays
exact: a row is unusable from its expiry instant, whether or not it has been deleted yet.

Postgres is real; Google is not involved."""

from __future__ import annotations

import asyncio
import hashlib
import logging
import time
import uuid
from collections.abc import Callable, Iterator
from datetime import datetime, timedelta

import pytest
from fastapi.testclient import TestClient
from google_testkit import ORIGIN
from listing.db import make_engine, make_sessionmaker
from listing.expired_rows import CLEANUP_BATCH, ExpiredRowCleaner, forget_all_expired
from listing.models import ReturnIntent, SignInChallenge
from listing_testkit import sign_up
from sqlalchemy import Engine, event, func, insert, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session, sessionmaker

PRIVATE_TEXT = "I want to sell my car 12-345-67"


@pytest.fixture
def cleaner_engine(database_url) -> Iterator[Engine]:
    engine = make_engine(database_url)
    yield engine
    engine.dispose()


def _key(label: str) -> str:
    return hashlib.sha256(label.encode()).hexdigest()


def add_intents(engine: Engine, expires_at: datetime, count: int = 1) -> None:
    rows = [
        {
            "handle_hash": _key(f"handle-{uuid.uuid4()}"),
            "browser_key": _key(f"browser-{uuid.uuid4()}"),
            "action": "sell",
            "payload": {"action": "sell", "locale": "en", "text": PRIVATE_TEXT},
            "expires_at": expires_at,
        }
        for _ in range(count)
    ]
    with engine.begin() as conn:
        conn.execute(insert(ReturnIntent), rows)


def add_challenges(engine: Engine, expires_at: datetime, count: int = 1) -> None:
    rows = [
        {
            "id": uuid.uuid4(),
            "purpose": "sign_in",
            "browser_key": _key(f"browser-{uuid.uuid4()}"),
            "nonce_hash": _key(f"nonce-{uuid.uuid4()}"),
            "locale": "he",
            "expires_at": expires_at,
        }
        for _ in range(count)
    ]
    with engine.begin() as conn:
        conn.execute(insert(SignInChallenge), rows)


def expiries(engine: Engine, model: type[ReturnIntent] | type[SignInChallenge]) -> list:
    with Session(engine) as db:
        return sorted(db.scalars(select(model.expires_at)))


def counts(engine: Engine) -> tuple[int, int]:
    with Session(engine) as db:
        return (
            db.scalar(select(func.count()).select_from(ReturnIntent)),
            db.scalar(select(func.count()).select_from(SignInChallenge)),
        )


def wait_until(condition: Callable[[], bool], seconds: float = 10.0) -> bool:
    deadline = time.monotonic() + seconds
    while time.monotonic() < deadline:
        if condition():
            return True
        time.sleep(0.02)
    return condition()


def test_startup_deletes_expired_intents_and_challenges_without_any_visitor(app, engine, clock):
    now = clock()
    for add in (add_intents, add_challenges):
        add(engine, now - timedelta(hours=2), count=3)
        add(engine, now)  # expires at this instant: already unusable, so it goes
        add(engine, now + timedelta(seconds=1))  # still usable: kept

    with TestClient(app):
        cleaned = wait_until(lambda: counts(engine) == (1, 1))

    assert cleaned, counts(engine)
    assert expiries(engine, ReturnIntent) == [now + timedelta(seconds=1)]
    assert expiries(engine, SignInChallenge) == [now + timedelta(seconds=1)]


def test_a_quiet_running_service_keeps_deleting_as_rows_expire(engine, cleaner_engine, clock):
    now = clock()
    add_intents(engine, now + timedelta(minutes=10))
    add_challenges(engine, now + timedelta(minutes=10))

    async def scenario() -> None:
        cleaner = ExpiredRowCleaner(make_sessionmaker(cleaner_engine), clock, 0.1)
        cleaner.start()
        await asyncio.sleep(0.3)
        assert counts(engine) == (1, 1)  # nothing expired yet
        clock.advance(timedelta(minutes=10))
        assert await asyncio.to_thread(wait_until, lambda: counts(engine) == (0, 0), 5)
        await cleaner.stop()

    asyncio.run(scenario())
    assert cleaner_engine.pool.checkedout() == 0


def test_a_backlog_goes_in_bounded_batches(engine, cleaner_engine, clock):
    now = clock()
    add_intents(engine, now - timedelta(minutes=1), count=CLEANUP_BATCH + 20)
    add_challenges(engine, now - timedelta(minutes=1), count=CLEANUP_BATCH + 30)
    deletes: list[int] = []

    def record_delete(conn, cursor, statement, *args) -> None:
        if statement.lstrip().upper().startswith("DELETE"):
            deletes.append(cursor.rowcount)

    event.listen(cleaner_engine, "after_cursor_execute", record_delete)
    try:
        deleted = forget_all_expired(make_sessionmaker(cleaner_engine), clock)
    finally:
        event.remove(cleaner_engine, "after_cursor_execute", record_delete)

    assert deleted == 2 * CLEANUP_BATCH + 50
    assert max(deletes) == CLEANUP_BATCH
    assert counts(engine) == (0, 0)


def test_expiry_is_exact_before_cleanup_runs(client, clock):
    """No cleaner pass between keeping and redeeming: the expiry instant alone decides."""
    kept = client.post(
        "/api/v1/sessions/return-intents",
        json={"action": "sell", "locale": "en", "text": PRIVATE_TEXT},
        headers=ORIGIN,
    )
    handle = kept.json()["handle"]
    sign_up(client)
    clock.advance(timedelta(minutes=10))
    resp = client.post(
        "/api/v1/sessions/return-intents/redeem", json={"handle": handle}, headers=ORIGIN
    )
    assert resp.status_code == 410
    assert resp.json()["code"] == "return_expired"


class FailingWithParameters:
    """A session factory whose first transaction fails with a database error quoting the
    statement's parameters, as a real one would."""

    def __init__(self, sessions: sessionmaker[Session]) -> None:
        self.sessions = sessions
        self.failures_left = 1

    def begin(self):
        if self.failures_left:
            self.failures_left -= 1
            raise IntegrityError(
                "DELETE FROM listing.return_intents",
                {"text": PRIVATE_TEXT},
                Exception(PRIVATE_TEXT),
            )
        return self.sessions.begin()


def test_a_failed_pass_logs_no_private_text_and_the_next_pass_recovers(
    engine, cleaner_engine, clock, caplog
):
    caplog.set_level(logging.DEBUG)
    add_intents(engine, clock() - timedelta(minutes=1))
    sessions = FailingWithParameters(make_sessionmaker(cleaner_engine))

    async def scenario() -> None:
        cleaner = ExpiredRowCleaner(sessions, clock, 0.05)  # type: ignore[arg-type]
        cleaner.start()
        assert await asyncio.to_thread(wait_until, lambda: counts(engine) == (0, 0), 5)
        await cleaner.stop()

    asyncio.run(scenario())
    assert any(getattr(r, "error", None) == "IntegrityError" for r in caplog.records)
    for record in caplog.records:
        rendered = f"{record.getMessage()} {record.__dict__} {record.exc_info}"
        assert PRIVATE_TEXT not in rendered
        assert "return_intents" not in rendered
