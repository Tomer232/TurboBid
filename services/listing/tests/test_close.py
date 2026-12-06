"""Spec 002: the close operation, the due list and the `listing.live` event (B-9, B-10,
L-live; AC-11 to AC-14, AC-16, AC-17)."""

from __future__ import annotations

import uuid
from datetime import datetime, timedelta

import pytest
from listing.models import Listing, ListingStatusEvent, Outbox, User
from listing_testkit import bid, close, create_listing, end_now, make_live, sign_up, transition
from sqlalchemy import select

DUE = "/internal/v1/listings/due"


def _ts(value: str) -> datetime:
    return datetime.fromisoformat(value)


def _outbox(db, event_type: str, listing_id: str) -> list[Outbox]:
    db.expire_all()
    rows = db.scalars(select(Outbox).where(Outbox.event_type == event_type)).all()
    return [r for r in rows if r.payload["listing_id"] == listing_id]


def _closed_events(db, listing_id: str) -> list[ListingStatusEvent]:
    db.expire_all()
    return db.scalars(
        select(ListingStatusEvent).where(
            ListingStatusEvent.listing_id == listing_id, ListingStatusEvent.to_status == "closed"
        )
    ).all()


def _user_id(db, display_name: str) -> uuid.UUID:
    return db.scalar(select(User.id).where(User.display_name == display_name))


@pytest.fixture
def seller(client, add_vehicle):
    add_vehicle()
    sign_up(client, display_name="Seller")
    return client


@pytest.fixture
def bidder(make_client):
    def _make(name: str):
        c = make_client()
        sign_up(c, display_name=name if len(name) > 1 else f"Bidder {name}")
        return c

    return _make


def _live_until(seller, clock, **overrides) -> tuple[str, datetime]:
    listing = make_live(seller, **overrides)
    return listing["id"], _ts(listing["ends_at"])


# ---------- B-9.a: the outcome ----------


def test_ac11_close_with_no_bids(seller, clock, db):
    """AC-11 / B-9.a: no bids -> closed, outcome no_bids, no winner, one auction.closed row."""
    lid, ends_at = _live_until(seller, clock)
    clock.set(ends_at)
    resp = close(seller, lid)
    assert resp.status_code == 200, resp.text
    body = resp.json()
    assert body["status"] == "closed"
    assert body["outcome"] == "no_bids"
    assert body["winner"] is None and body["final_price"] is None
    row = db.get(Listing, uuid.UUID(lid))
    assert row.closed_at == ends_at
    assert row.winner_id is None
    (event,) = _outbox(db, "auction.closed", lid)
    assert event.payload == {
        "event_id": str(event.id),
        "listing_id": lid,
        "seller_id": str(row.seller_id),
        "outcome": "no_bids",
        "winner_id": None,
        "final_price": None,
        "request_id": event.payload["request_id"],  # spec 009 E-1
        "occurred_at": ends_at.isoformat(),
    }
    (status_event,) = _closed_events(db, lid)
    assert status_event.from_status == "live"
    assert status_event.reason["details"]["outcome"] == "no_bids"


def test_ac12_close_below_reserve_is_reserve_not_met(seller, bidder, clock, db):
    """AC-12 / B-9.a: highest bid below the reserve -> reserve_not_met, no winner."""
    lid, ends_at = _live_until(seller, clock, starting_price=50000, reserve_price=60000)
    bid(bidder("A"), lid, 50000)
    bid(bidder("B"), lid, 59500)
    clock.set(ends_at + timedelta(seconds=30))
    body = close(seller, lid).json()
    assert body["outcome"] == "reserve_not_met"
    assert body["winner"] is None and body["final_price"] is None
    assert body["current_price"] == 59500
    (event,) = _outbox(db, "auction.closed", lid)
    assert event.payload["outcome"] == "reserve_not_met"
    assert event.payload["winner_id"] is None and event.payload["final_price"] is None


@pytest.mark.parametrize(
    ("reserve", "amounts"),
    [(60000, [50000, 60000]), (60000, [50000, 65000]), (None, [50000, 50500])],
    ids=["at_reserve", "above_reserve", "no_reserve"],
)
def test_ac12_close_sold(seller, bidder, make_client, clock, db, reserve, amounts):
    """AC-12 / B-9.a: at or above the reserve, or with no reserve -> sold, with the highest
    bidder as winner and the highest bid as final_price."""
    lid, ends_at = _live_until(seller, clock, starting_price=50000, reserve_price=reserve)
    for i, amount in enumerate(amounts):
        assert bid(bidder(f"Bidder {i}"), lid, amount).status_code == 201
    winner_name = f"Bidder {len(amounts) - 1}"
    clock.set(ends_at)
    body = close(seller, lid).json()
    assert body["outcome"] == "sold"
    assert body["final_price"] == amounts[-1]
    assert body["winner"] == {"display_name": winner_name}
    winner_id = _user_id(db, winner_name)
    assert db.get(Listing, uuid.UUID(lid)).winner_id == winner_id
    (event,) = _outbox(db, "auction.closed", lid)
    assert event.payload["winner_id"] == str(winner_id)
    assert event.payload["final_price"] == amounts[-1]
    # The public view of a closed listing carries outcome, final_price and the winner's name.
    public = make_client().get(f"/api/v1/listings/{lid}").json()
    assert public["outcome"] == "sold"
    assert public["final_price"] == amounts[-1]
    assert public["winner"] == {"display_name": winner_name}
    closed = make_client().get("/api/v1/listings", params={"status": "closed"}).json()
    assert closed["items"][0]["winner"] == {"display_name": winner_name}


# ---------- B-10: idempotency and refusals ----------


def test_ac13_close_twice_changes_nothing(seller, bidder, clock, db):
    """AC-13 / B-10.a: the second close returns 200; one closed status event and one
    auction.closed outbox row in total."""
    lid, ends_at = _live_until(seller, clock, starting_price=50000, reserve_price=None)
    bid(bidder("A"), lid, 50000)
    clock.set(ends_at)
    first = close(seller, lid)
    clock.advance(timedelta(minutes=5))
    second = close(seller, lid)
    assert first.status_code == second.status_code == 200
    for key in ("status", "outcome", "final_price", "winner"):
        assert second.json()[key] == first.json()[key]
    assert db.get(Listing, uuid.UUID(lid)).closed_at == ends_at
    assert len(_closed_events(db, lid)) == 1
    assert len(_outbox(db, "auction.closed", lid)) == 1


def test_ac14_close_before_ends_at_is_not_due(seller, clock, db):
    """AC-14 / B-10.b / NF-11: close before ends_at -> 409 not_due with ends_at in the body
    (the worker reads it to reschedule); nothing changes."""
    lid, ends_at = _live_until(seller, clock)
    clock.set(ends_at - timedelta(microseconds=1))
    resp = close(seller, lid)
    assert resp.status_code == 409
    body = resp.json()
    assert body["code"] == "not_due"
    assert _ts(body["ends_at"]) == ends_at
    assert _ts(body["ends_at"]).tzinfo is not None
    assert db.get(Listing, uuid.UUID(lid)).status == "live"
    assert _outbox(db, "auction.closed", lid) == []


@pytest.mark.parametrize("status", ["draft", "checking", "check_failed"])
def test_ac14_close_on_never_live_listing_is_invalid_transition(seller, status):
    """AC-14 / B-10.b: close on a listing that was never live -> 409 invalid_transition."""
    lid = create_listing(seller)["id"]
    if status != "draft":
        seller.post(f"/api/v1/listings/{lid}/submit")
    if status == "check_failed":
        transition(seller, lid, "check_failed")
    resp = close(seller, lid)
    assert resp.status_code == 409
    assert resp.json()["code"] == "invalid_transition"


def test_close_unknown_listing_is_404(client):
    """Interface: unknown id -> 404 listing_not_found (the worker treats it as done)."""
    resp = close(client, str(uuid.uuid4()))
    assert resp.status_code == 404
    assert resp.json()["code"] == "listing_not_found"


def test_nf11_bid_and_close_agree_at_ends_at(seller, bidder, clock):
    """NF-11 / B-3.a / B-10.b: one clock decides both checks. At exactly ends_at a bid is
    refused and the close is due; one microsecond earlier a bid is taken and the close is
    not due."""
    lid, ends_at = _live_until(seller, clock, starting_price=50000, reserve_price=None)
    clock.set(ends_at - timedelta(microseconds=1))
    assert close(seller, lid).json()["code"] == "not_due"
    assert bid(bidder("A"), lid, 50000).status_code == 201
    clock.set(ends_at)
    assert bid(bidder("B"), lid, 60000).json()["code"] == "auction_closed"
    assert close(seller, lid).json()["outcome"] == "sold"


# ---------- L-live: the listing.live event, no generic close ----------


def test_ac16_going_live_leaves_one_listing_live_row(seller, clock, db):
    """AC-16 / L-live: checking -> live leaves one listing.live outbox row whose payload the
    worker can schedule from (listing_id, ends_at); repeating the transition adds none."""
    listing = create_listing(seller)
    lid = listing["id"]
    seller.post(f"/api/v1/listings/{lid}/submit")
    resp = transition(seller, lid, "live")
    assert resp.status_code == 200
    assert transition(seller, lid, "live").status_code == 200  # idempotent repeat
    (event,) = _outbox(db, "listing.live", lid)
    payload = event.payload
    assert set(payload) == {
        "event_id",
        "listing_id",
        "seller_id",
        "ends_at",
        "request_id",
        "occurred_at",
    }
    assert payload["event_id"] == str(event.id)
    assert payload["seller_id"] == listing["seller"]["id"]
    assert _ts(payload["ends_at"]) == _ts(resp.json()["ends_at"])
    assert _ts(payload["ends_at"]).tzinfo is not None  # UTC with offset, as the worker parses
    assert _ts(payload["occurred_at"]) == clock()
    assert payload["request_id"]


def test_ac16_generic_transition_rejects_closed(seller):
    """AC-16 / L-live: the generic transition route no longer accepts `to: closed`."""
    lid = make_live(seller)["id"]
    resp = transition(seller, lid, "closed")
    assert resp.status_code == 422
    assert resp.json()["code"] == "validation_error"


# ---------- the due list ----------


def test_ac17_due_lists_live_listings_past_ends_at(client, add_vehicle, clock):
    """AC-17: GET /internal/v1/listings/due returns a live listing past ends_at and omits one
    not yet due and one already closed."""
    for plate in ("1111111", "2222222", "3333333"):
        add_vehicle(plate)
    sign_up(client)
    closed_one = make_live(client, "1111111", duration="10m")
    due_one = make_live(client, "2222222", duration="1h")
    not_due = make_live(client, "3333333", duration="24h")
    assert client.get(DUE).json() == {"listing_ids": []}
    clock.set(_ts(closed_one["ends_at"]))
    assert close(client, closed_one["id"]).status_code == 200
    clock.set(_ts(due_one["ends_at"]) + timedelta(seconds=1))
    resp = client.get(DUE)
    assert resp.status_code == 200
    assert resp.json() == {"listing_ids": [due_one["id"]]}
    assert not_due["id"] not in resp.json()["listing_ids"]
    clock.set(_ts(not_due["ends_at"]))  # at exactly ends_at it is due
    assert client.get(DUE).json() == {"listing_ids": [due_one["id"], not_due["id"]]}


def test_ac17_due_with_the_system_clock(client, add_vehicle, engine):
    """AC-17 without a fake clock: the route reads server time in UTC."""

    add_vehicle()
    sign_up(client)
    lid = make_live(client)["id"]
    assert client.get(DUE).json()["listing_ids"] == []
    end_now(engine, lid)
    assert client.get(DUE).json()["listing_ids"] == [lid]
