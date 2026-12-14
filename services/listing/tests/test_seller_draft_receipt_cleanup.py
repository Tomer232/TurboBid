"""059F F4 review correction 2: seller draft receipts expire for idle owners too.

A receipt is unusable from 24 hours on, and the expired row cleaner reclaims it without
another request from its owner. Postgres is real; the cleaner runs on its own engine where a
test counts statements, so the app's pool does not blur the count.
"""

from __future__ import annotations

import asyncio
import time
import uuid
from collections.abc import Callable, Iterator
from dataclasses import replace
from datetime import datetime, timedelta

import pytest
from draft_testkit import change, new_id, remove, start, started
from fastapi.testclient import TestClient
from listing.db import make_engine, make_sessionmaker
from listing.expired_rows import CLEANUP_BATCH, ExpiredRowCleaner, forget_all_expired
from listing.models import SellerDraftOperation, User
from listing.seller_draft_operations import REPLAY_WINDOW
from listing_testkit import sign_up
from sqlalchemy import Engine, event, func, insert, select
from sqlalchemy.orm import Session, sessionmaker

PLATE = "4100001"


@pytest.fixture
def drafts_on(app) -> Iterator[None]:
    original = app.state.settings
    app.state.settings = replace(original, seller_drafts_enabled=True)
    yield
    app.state.settings = original


@pytest.fixture
def cleaner_engine(database_url) -> Iterator[Engine]:
    engine = make_engine(database_url)
    yield engine
    engine.dispose()


def add_owner(engine: Engine) -> uuid.UUID:
    owner_id = uuid.uuid4()
    with engine.begin() as conn:
        conn.execute(
            insert(User).values(
                id=owner_id,
                email=f"{owner_id.hex[:12]}@example.com",
                display_name="Seller",
                password_hash="x",
            )
        )
    return owner_id


def add_receipts(
    engine: Engine,
    owner_id: uuid.UUID,
    created_at: datetime,
    count: int = 1,
    operation_id: uuid.UUID | None = None,
) -> None:
    rows = [
        {
            "owner_id": owner_id,
            "operation_id": operation_id or uuid.uuid4(),
            "draft_id": uuid.uuid4(),
            "request_digest": "0" * 64,
            "status_code": 200,
            "created_at": created_at,
        }
        for _ in range(count)
    ]
    with engine.begin() as conn:
        conn.execute(insert(SellerDraftOperation), rows)


def receipt_keys(engine: Engine) -> set[tuple[uuid.UUID, uuid.UUID]]:
    with Session(engine) as db:
        rows = db.execute(select(SellerDraftOperation.owner_id, SellerDraftOperation.operation_id))
        return {tuple(row) for row in rows}


def receipt_count(engine: Engine) -> int:
    with Session(engine) as db:
        return db.scalar(select(func.count()).select_from(SellerDraftOperation))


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


def test_f4_ten_receipts_of_an_idle_owner_go_a_day_later(
    client, drafts_on, add_vehicle, engine, cleaner_engine, clock
):
    """The reproduction: ten accepted operations, then the owner goes quiet. Twenty-five
    hours on, one cleaner pass reclaims all ten without a request from the owner."""
    add_vehicle(PLATE)
    sign_up(client)
    draft = started(client, PLATE)
    for mileage in range(70_000, 70_008):
        resp = change(client, draft, mileage=mileage)
        assert resp.status_code == 200, resp.text
        draft = resp.json()
    assert remove(client, draft["id"], draft["revision"]).status_code == 204
    assert receipt_count(engine) == 10
    clock.advance(timedelta(hours=25))

    forget_all_expired(make_sessionmaker(cleaner_engine), clock)

    assert receipt_count(engine) == 0


def test_f4_a_receipt_is_unusable_and_reclaimable_at_exactly_a_day(
    client, drafts_on, add_vehicle, engine, cleaner_engine, clock
):
    add_vehicle(PLATE)
    sign_up(client)
    operation = new_id()
    first = start(client, PLATE, operation)
    assert first.status_code == 201
    clock.advance(REPLAY_WINDOW - timedelta(seconds=1))
    forget_all_expired(make_sessionmaker(cleaner_engine), clock)
    assert receipt_count(engine) == 1  # an unexpired receipt stays usable
    assert start(client, PLATE, operation).status_code == 201
    clock.advance(timedelta(seconds=1))
    forget_all_expired(make_sessionmaker(cleaner_engine), clock)
    assert receipt_count(engine) == 0


def test_f4_owners_sharing_an_operation_id_expire_independently(engine, cleaner_engine, clock):
    """The key is owner and operation together: one owner's expired receipt goes, another
    owner's receipt with the same operation ID stays until its own expiry."""
    now = clock()
    shared = uuid.uuid4()
    early, late = add_owner(engine), add_owner(engine)
    add_receipts(engine, early, now - REPLAY_WINDOW - timedelta(minutes=1), operation_id=shared)
    add_receipts(engine, late, now - timedelta(hours=23), operation_id=shared)

    forget_all_expired(make_sessionmaker(cleaner_engine), clock)
    assert receipt_keys(engine) == {(late, shared)}

    clock.advance(timedelta(hours=1))
    forget_all_expired(make_sessionmaker(cleaner_engine), clock)
    assert receipt_keys(engine) == set()


def test_f4_a_receipt_backlog_goes_in_bounded_batches(engine, cleaner_engine, clock):
    now = clock()
    owners = [add_owner(engine) for _ in range(3)]
    backlog = 2 * CLEANUP_BATCH + 50
    add_receipts(engine, owners[0], now - timedelta(days=3), count=CLEANUP_BATCH)
    add_receipts(engine, owners[1], now - timedelta(days=2), count=CLEANUP_BATCH)
    add_receipts(engine, owners[2], now - timedelta(hours=25), count=50)
    add_receipts(engine, owners[2], now - timedelta(hours=1))
    receipt_deletes: list[int] = []

    def record_delete(conn, cursor, statement, *args) -> None:
        if statement.lstrip().upper().startswith("DELETE FROM LISTING.SELLER_DRAFT_OPERATIONS"):
            receipt_deletes.append(cursor.rowcount)

    event.listen(cleaner_engine, "after_cursor_execute", record_delete)
    try:
        deleted = forget_all_expired(make_sessionmaker(cleaner_engine), clock)
    finally:
        event.remove(cleaner_engine, "after_cursor_execute", record_delete)

    assert deleted == backlog
    assert receipt_deletes == [CLEANUP_BATCH, CLEANUP_BATCH, 50]
    assert receipt_count(engine) == 1
    assert cleaner_engine.pool.checkedout() == 0


def test_f4_receipts_left_from_downtime_go_at_startup(app, engine, clock):
    """Restart: no owner returns, and the startup pass alone reclaims expired receipts."""
    now = clock()
    owner = add_owner(engine)
    add_receipts(engine, owner, now - timedelta(hours=30), count=3)
    add_receipts(engine, owner, now - timedelta(hours=2))

    with TestClient(app):
        cleaned = wait_until(lambda: receipt_count(engine) == 1)

    assert cleaned


def test_f4_an_idle_service_keeps_reclaiming_and_recovers_from_a_failed_pass(
    engine, cleaner_engine, clock
):
    now = clock()
    owner = add_owner(engine)
    add_receipts(engine, owner, now - timedelta(hours=23))
    sessions = FailingOnce(make_sessionmaker(cleaner_engine))

    async def scenario() -> None:
        cleaner = ExpiredRowCleaner(sessions, clock, 0.05)  # type: ignore[arg-type]
        cleaner.start()
        await asyncio.sleep(0.2)
        assert receipt_count(engine) == 1  # not expired yet, and the failed pass is past
        clock.advance(timedelta(hours=1))
        assert await asyncio.to_thread(wait_until, lambda: receipt_count(engine) == 0, 5)
        await cleaner.stop()

    asyncio.run(scenario())

    assert sessions.failures_left == 0
    assert cleaner_engine.pool.checkedout() == 0
