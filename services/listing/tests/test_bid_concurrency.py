"""Spec 002 NF-9: concurrent bids and the bid/close race, against real Postgres.

Every request here is a real HTTP request through the app, each from its own thread and
its own signed-in client, so each runs in its own database transaction on its own
connection. A barrier releases them together. Nothing is mocked.
"""

from __future__ import annotations

import itertools
import random
import threading
import time
import uuid
from collections.abc import Callable, Iterator
from datetime import UTC, datetime, timedelta
from typing import Any

import pytest
from listing.db import make_sessionmaker
from listing.models import Bid, Listing, Outbox, User
from listing_testkit import bid, close, make_live, sign_up
from sqlalchemy import Engine, create_engine, select, text
from sqlalchemy.orm import Session

N = 20


@pytest.fixture(autouse=True)
def warm_pool(app, settings) -> Iterator[None]:
    """Give the app a pool with a ready connection for every request in flight.

    With the default pool (5 kept, 10 overflow) most simultaneous requests would first wait
    to open a new connection, which takes longer than a whole bid, so the first bid would
    commit before the others even read the row and the race would not happen. Here every
    request starts its transaction at once, so only the row lock keeps them apart.
    """
    engine = create_engine(
        settings.database_url,
        pool_size=N + 5,
        max_overflow=0,
        connect_args={"options": "-c timezone=UTC"},
    )
    conns = [engine.connect() for _ in range(N + 5)]
    for conn in conns:
        conn.execute(text("SELECT 1"))
    for conn in conns:
        conn.close()
    original = app.state.sessionmaker
    app.state.sessionmaker = make_sessionmaker(engine)
    yield
    app.state.sessionmaker = original
    engine.dispose()


def _bidders(make_client, n: int = N) -> list[Any]:
    clients = []
    for i in range(n):
        c = make_client()
        sign_up(c, display_name=f"Bidder {i:02d}")
        clients.append(c)
    return clients


def _together(calls: list[Callable[[], Any]]) -> list[Any]:
    """Run every call in its own thread, released at the same moment; results in order."""
    barrier = threading.Barrier(len(calls))
    results: list[Any] = [None] * len(calls)
    errors: list[BaseException] = []

    def run(i: int) -> None:
        try:
            barrier.wait(timeout=30)
            results[i] = calls[i]()
        except BaseException as exc:  # noqa: BLE001 - surfaced below
            errors.append(exc)

    threads = [threading.Thread(target=run, args=(i,)) for i in range(len(calls))]
    for t in threads:
        t.start()
    for t in threads:
        t.join(timeout=120)
    assert not errors, errors
    return results


def _accepted_bids(db: Session, listing_id: str) -> list[Bid]:
    db.expire_all()
    return db.scalars(
        select(Bid).where(Bid.listing_id == listing_id).order_by(Bid.created_at)
    ).all()


def _bid_events(db: Session, listing_id: str) -> list[dict]:
    rows = db.scalars(select(Outbox).where(Outbox.event_type == "bid.placed")).all()
    return [r.payload for r in rows if r.payload["listing_id"] == listing_id]


def test_ac7_twenty_equal_bids_exactly_one_wins(client, make_client, add_vehicle, db):
    """AC-7 / B-4.a / NF-9: 20 simultaneous bids of the same valid amount from 20 users:
    exactly one 201, nineteen 409 bid_too_low; bid_count is 1."""
    add_vehicle()
    sign_up(client)
    lid = make_live(client, starting_price=50000, reserve_price=None)["id"]
    bidders = _bidders(make_client)
    responses = _together([lambda c=c: bid(c, lid, 50000) for c in bidders])
    statuses = sorted(r.status_code for r in responses)
    assert statuses == [201] + [409] * (N - 1), [r.text for r in responses]
    rejected = [r.json() for r in responses if r.status_code == 409]
    assert {r["code"] for r in rejected} == {"bid_too_low"}
    assert {r["minimum_bid"] for r in rejected} == {50500}
    db.expire_all()
    row = db.get(Listing, uuid.UUID(lid))
    assert row.bid_count == 1
    assert row.current_price == 50000
    assert len(_accepted_bids(db, lid)) == 1
    assert len(_bid_events(db, lid)) == 1  # AC-9: rejected bids leave no outbox row


def test_ac8_twenty_different_bids_stay_ordered(client, make_client, add_vehicle, db):
    """AC-8 / AC-9 / B-4.a / NF-9: 20 simultaneous bids of 20 different valid amounts:
    current_price ends at the largest accepted amount, bid_count equals the number of 201s,
    accepted bids ordered by time have strictly increasing amounts, and each accepted bid
    has one bid.placed row naming the bidder it displaced."""
    add_vehicle()
    sign_up(client)
    lid = make_live(client, starting_price=50000, reserve_price=None)["id"]
    bidders = _bidders(make_client)
    amounts = [50000 + 500 * i for i in range(N)]
    random.shuffle(amounts)
    responses = _together(
        [lambda c=c, a=a: bid(c, lid, a) for c, a in zip(bidders, amounts, strict=True)]
    )
    accepted = [r.json() for r in responses if r.status_code == 201]
    rejected = [r.json() for r in responses if r.status_code != 201]
    assert accepted
    assert {r["code"] for r in rejected} <= {"bid_too_low"}, rejected
    assert len(accepted) + len(rejected) == N

    db.expire_all()
    row = db.get(Listing, uuid.UUID(lid))
    assert row.current_price == max(b["amount"] for b in accepted) == max(amounts)
    assert row.bid_count == len(accepted)

    stored = _accepted_bids(db, lid)
    assert len(stored) == len(accepted)
    times = [b.created_at for b in stored]
    assert len(set(times)) == len(times)  # no ties: order by time is well defined
    in_time_order = [b.amount for b in stored]
    assert all(a < b for a, b in itertools.pairwise(in_time_order)), in_time_order
    assert all(b - a >= 500 for a, b in itertools.pairwise(in_time_order))
    assert row.highest_bidder_id == stored[-1].bidder_id

    events = {e["bid_id"]: e for e in _bid_events(db, lid)}
    assert set(events) == {str(b.id) for b in stored}
    previous = None
    for b in stored:
        assert events[str(b.id)]["previous_bidder_id"] == (str(previous) if previous else None)
        previous = b.bidder_id


def _set_ends_at(engine: Engine, listing_id: str, ends_at: datetime) -> None:
    with engine.begin() as conn:
        conn.execute(
            text("UPDATE listing.listings SET ends_at = :at WHERE id = :id"),
            {"at": ends_at, "id": listing_id},
        )


def _sleep_until(at: datetime) -> None:
    time.sleep(max((at - datetime.now(UTC)).total_seconds(), 0))


def _race_calls(closer_client, bidders, lid: str, ends_at: datetime) -> list[Callable[[], Any]]:
    """Each bidder fires at its own moment around ends_at, amounts rising with the moment;
    the last call polls the close from just before ends_at until it succeeds."""
    offsets = sorted(random.uniform(-0.35, 0.25) for _ in bidders)

    def place(c, offset: float, amount: int) -> Any:
        _sleep_until(ends_at + timedelta(seconds=offset))
        return bid(c, lid, amount)

    def closer() -> Any:
        _sleep_until(ends_at - timedelta(seconds=0.1))
        for _ in range(400):
            resp = close(closer_client, lid)
            if resp.status_code == 200:
                return resp
            assert resp.json()["code"] == "not_due", resp.text
            time.sleep(0.005)
        raise AssertionError("close never succeeded")

    calls: list[Callable[[], Any]] = [
        lambda c=c, o=o, a=50000 + 500 * i: place(c, o, a)
        for i, (c, o) in enumerate(zip(bidders, offsets, strict=True))
    ]
    calls.append(closer)
    return calls


def test_ac15_bid_and_close_racing_at_the_boundary(client, make_client, add_vehicle, db, engine):
    """AC-15 / B-3.a / B-9.a / NF-9: bids and the close race around ends_at on the real
    clock. After both finish, every bid that got 201 was placed before ends_at and is stored,
    and the sold outcome's final_price and winner are the highest accepted bid."""
    plates = ("1111111", "2222222", "3333333", "4444444", "5555555")
    for plate in plates:
        add_vehicle(plate)
    sign_up(client)
    bidders = _bidders(make_client, 12)
    for round_no, plate in enumerate(plates):
        lid = make_live(client, plate, starting_price=50000, reserve_price=None)["id"]
        ends_at = datetime.now(UTC) + timedelta(seconds=1.5)
        _set_ends_at(engine, lid, ends_at)
        *bid_responses, close_response = _together(_race_calls(client, bidders, lid, ends_at))

        accepted = [r.json() for r in bid_responses if r.status_code == 201]
        refused = [r.json()["code"] for r in bid_responses if r.status_code != 201]
        assert set(refused) <= {"bid_too_low", "auction_closed"}, refused

        db.expire_all()
        row = db.get(Listing, uuid.UUID(lid))
        assert row.status == "closed"
        stored = _accepted_bids(db, lid)
        assert {str(b.id) for b in stored} == {b["id"] for b in accepted}
        assert all(b.created_at < ends_at for b in stored)  # B-3.a
        assert row.closed_at >= ends_at
        body = close_response.json()
        if not accepted:
            assert row.outcome == body["outcome"] == "no_bids"
            continue
        top = max(stored, key=lambda b: b.amount)
        assert row.outcome == body["outcome"] == "sold", round_no
        assert row.final_price == body["final_price"] == top.amount
        assert row.winner_id == top.bidder_id
        winner_name = db.scalar(select(User.display_name).where(User.id == top.bidder_id))
        assert body["winner"] == {"display_name": winner_name}
        assert row.bid_count == len(stored)
