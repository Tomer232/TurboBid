"""Spec 002: bid rules, reserve, bid history and my bids (single requests).

Concurrent bids are in test_bid_concurrency.py; the close operation in test_close.py.
"""

from __future__ import annotations

import json
import uuid
from collections.abc import Callable
from datetime import datetime, timedelta

import pytest
from fastapi.testclient import TestClient
from listing import openapi
from listing.models import Bid, Outbox
from listing_testkit import (
    bid,
    close_now,
    create_listing,
    make_live,
    sign_up,
    transition,
)
from sqlalchemy import select
from sqlalchemy.orm import Session


def _ts(value: str) -> datetime:
    return datetime.fromisoformat(value)


def _bid_events(db, listing_id: str) -> list[Outbox]:
    db.expire_all()
    rows = db.scalars(select(Outbox).where(Outbox.event_type == "bid.placed")).all()
    return sorted(
        [r for r in rows if r.payload["listing_id"] == listing_id], key=lambda r: r.created_at
    )


@pytest.fixture
def seller(client, add_vehicle):
    """The `client` fixture signed in as a seller, with a car in the registry."""
    add_vehicle()
    sign_up(client, display_name="Seller")
    return client


@pytest.fixture
def bidder(make_client):
    def _make(name: str = "Bidder", email: str | None = None):
        c = make_client()
        sign_up(c, email=email, display_name=name if len(name) > 1 else f"Bidder {name}")
        return c

    return _make


# ---------- B-2.a: the minimum bid ----------


def test_ac1_first_bid_minimum_is_starting_price(seller, bidder):
    """AC-1 / B-2.a: below starting_price -> 409 bid_too_low, minimum_bid = starting_price;
    equal to it -> 201."""
    lid = make_live(seller, starting_price=50000, reserve_price=None)["id"]
    b = bidder()
    low = bid(b, lid, 49999)
    assert low.status_code == 409
    assert low.json()["code"] == "bid_too_low"
    assert low.json()["minimum_bid"] == 50000
    ok = bid(b, lid, 50000)
    assert ok.status_code == 201, ok.text


def test_ac2_next_bid_minimum_is_current_plus_increment(seller, bidder):
    """AC-2 / B-2.a: with current_price 5,000 the minimum is current_price + 500 (B-2).

    The AC's literal numbers (5,099 / 5,100) come from a $100 increment; the FR and
    requirements B-2 set 500 NIS, so the boundary tested here is 5,499 / 5,500.
    """
    lid = make_live(seller, starting_price=5000, reserve_price=None)["id"]
    assert bid(bidder("First"), lid, 5000).status_code == 201
    second = bidder("Second")
    low = bid(second, lid, 5499)
    assert low.status_code == 409
    assert low.json()["code"] == "bid_too_low"
    assert low.json()["minimum_bid"] == 5500
    ok = bid(second, lid, 5500)
    assert ok.status_code == 201, ok.text
    assert ok.json()["minimum_bid"] == 6000


def test_b2a_bid_response_carries_new_price_and_minimum(seller, bidder, db):
    """B-2.a / interface: 201 returns the bid plus the listing's current_price and minimum."""
    lid = make_live(seller, starting_price=50000, reserve_price=None)["id"]
    resp = bid(bidder(), lid, 51000)
    assert resp.status_code == 201
    body = resp.json()
    assert body["listing_id"] == lid
    assert body["amount"] == 51000
    assert body["current_price"] == 51000
    assert body["bid_count"] == 1
    assert body["minimum_bid"] == 51500
    stored = db.get(Bid, uuid.UUID(body["id"]))
    assert stored is not None and stored.amount == 51000


@pytest.mark.parametrize("amount", ["50000", 50000.5, 0, -1, None, True])
def test_b2a_amount_is_a_positive_whole_number(seller, bidder, amount):
    """B-2.a: amounts are whole shekels; anything else is 422 validation_error."""
    lid = make_live(seller)["id"]
    resp = bid(bidder(), lid, amount)
    assert resp.status_code == 422
    assert resp.json()["code"] == "validation_error"


# ---------- B-13 (spec 044): the maximum bid ----------


def test_044_ac1_bid_above_the_cap_is_refused_and_writes_nothing(seller, bidder, db):
    """044 AC-1 / BC-1: 6,000,000 -> 422 bid_too_high with maximum_bid; no bid, no outbox
    row, bid_count unchanged."""
    from listing.models import Listing

    lid = make_live(seller, starting_price=50000, reserve_price=None)["id"]
    resp = bid(bidder(), lid, 6_000_000)
    assert resp.status_code == 422
    assert resp.json()["code"] == "bid_too_high"
    assert resp.json()["maximum_bid"] == 5_000_000
    db.expire_all()
    assert db.scalars(select(Bid).where(Bid.listing_id == uuid.UUID(lid))).all() == []
    assert _bid_events(db, lid) == []
    assert db.get(Listing, uuid.UUID(lid)).bid_count == 0


def test_044_ac2_the_cap_itself_is_allowed_one_above_is_not(seller, bidder):
    """044 AC-2 / BC-1: exactly 5,000,000 -> 201; 5,000,001 -> 422 bid_too_high."""
    lid = make_live(seller, starting_price=50000, reserve_price=None)["id"]
    at_cap = bid(bidder("A"), lid, 5_000_000)
    assert at_cap.status_code == 201, at_cap.text
    above = bid(bidder("B"), lid, 5_000_001)
    assert above.status_code == 422
    assert above.json()["code"] == "bid_too_high"


def test_044_ac3_no_session_gets_401_before_the_cap(seller, make_client):
    """044 AC-3 / BC-2: authentication comes first, so no session -> 401, not 422."""
    lid = make_live(seller)["id"]
    resp = bid(make_client(), lid, 6_000_000)
    assert resp.status_code == 401
    assert resp.json()["code"] == "not_authenticated"


def test_044_ac4_schema_bound_still_returns_validation_error(seller, bidder):
    """044 AC-4 / BC-3: above BidAmount's own bound the schema answers 422 validation_error."""
    lid = make_live(seller)["id"]
    resp = bid(bidder(), lid, 1_000_000_001)
    assert resp.status_code == 422
    assert resp.json()["code"] == "validation_error"


def test_044_ac5_contract_lists_bid_too_high():
    """044 AC-5 / NF-24: the committed contract's bid route names bid_too_high under 422.
    test_contract.py checks that the committed file matches the code."""
    spec = json.loads(openapi.CONTRACT_PATH.read_text(encoding="utf-8"))
    responses = spec["paths"]["/api/v1/listings/{listing_id}/bids"]["post"]["responses"]
    assert "bid_too_high" in responses["422"]["description"]


# ---------- B-1.a, B-2.b: who may bid ----------


def test_ac3_seller_gets_403_and_no_session_gets_401(seller, make_client):
    """AC-3 / B-1.a: the seller -> 403 own_listing; no session -> 401 not_authenticated."""
    lid = make_live(seller)["id"]
    own = bid(seller, lid, 50000)
    assert own.status_code == 403
    assert own.json()["code"] == "own_listing"
    anon = bid(make_client(), lid, 50000)
    assert anon.status_code == 401
    assert anon.json()["code"] == "not_authenticated"


def test_ac4_highest_bidder_cannot_bid_again(seller, bidder):
    """AC-4 / B-2.b: the current highest bidder -> 409 already_highest_bidder."""
    lid = make_live(seller, starting_price=50000)["id"]
    a = bidder("A")
    assert bid(a, lid, 50000).status_code == 201
    again = bid(a, lid, 60000)
    assert again.status_code == 409
    assert again.json()["code"] == "already_highest_bidder"
    # Once outbid, A may bid again.
    assert bid(bidder("B"), lid, 50500).status_code == 201
    assert bid(a, lid, 51000).status_code == 201


def test_bid_on_unknown_listing_is_404(seller, bidder):
    """Interface: an unknown listing id -> 404 listing_not_found."""
    resp = bid(bidder(), str(uuid.uuid4()), 50000)
    assert resp.status_code == 404
    assert resp.json()["code"] == "listing_not_found"


# ---------- B-3.a: the deadline ----------


def test_ac5_bid_deadline_is_strictly_before_ends_at(seller, bidder, clock, db):
    """AC-5 / B-3.a / NF-11: one second before ends_at -> 201; at exactly ends_at and after
    -> 409 auction_closed, while the listing is still `live` (no close has run)."""
    listing = make_live(seller, starting_price=50000, reserve_price=None)
    lid = listing["id"]
    ends_at = _ts(listing["ends_at"])
    assert ends_at == clock() + timedelta(hours=24)  # ends_at comes from the same clock
    clock.set(ends_at - timedelta(seconds=1))
    assert bid(bidder("Early"), lid, 50000).status_code == 201
    late = bidder("Late")
    for at in (ends_at, ends_at + timedelta(microseconds=1), ends_at + timedelta(hours=1)):
        clock.set(at)
        resp = bid(late, lid, 60000)
        assert resp.status_code == 409, at
        assert resp.json()["code"] == "auction_closed"
    seen = seller.get(f"/api/v1/listings/{lid}").json()
    assert seen["status"] == "live"
    assert seen["bid_count"] == 1


@pytest.mark.parametrize("status", ["draft", "checking", "check_failed", "closed"])
def test_ac6_bid_on_listing_that_is_not_live(seller, bidder, engine, status):
    """AC-6 / B-1.a / B-3.a: draft, checking and check_failed are hidden from bidders by
    001's visibility rule (404 listing_not_found); closed -> 409 auction_closed."""
    listing = create_listing(seller)
    lid = listing["id"]
    if status != "draft":
        seller.post(f"/api/v1/listings/{lid}/submit")
    if status == "check_failed":
        transition(seller, lid, "check_failed")
    if status == "closed":
        transition(seller, lid, "live")
        close_now(seller, engine, lid)
    resp = bid(bidder(), lid, 60000)
    if status == "closed":
        assert resp.status_code == 409
        assert resp.json()["code"] == "auction_closed"
    else:
        assert resp.status_code == 404
        assert resp.json()["code"] == "listing_not_found"


# ---------- B-4.a, AC-9: the outbox row ----------


def test_ac9_each_accepted_bid_leaves_one_bid_placed_row(
    seller: TestClient, bidder: Callable[..., TestClient], db: Session
) -> None:
    """AC-9 / B-4.a: one bid.placed row per accepted bid, previous_bidder_id is the bidder
    it displaced (null for the first); a rejected bid leaves none. Spec 035 ME-1 / AC-1:
    each event includes the listing's seller."""
    seller_id = seller.get("/api/v1/users/me").json()["id"]
    lid = make_live(seller, starting_price=50000, reserve_price=None)["id"]
    a, b = bidder("A"), bidder("B")
    first = bid(a, lid, 50000).json()
    assert bid(b, lid, 50000).status_code == 409  # rejected: too low
    assert bid(a, lid, 70000).status_code == 409  # rejected: already highest
    second = bid(b, lid, 50500).json()
    events = _bid_events(db, lid)
    assert len(events) == 2
    a_id = db.get(Bid, uuid.UUID(first["id"])).bidder_id
    b_id = db.get(Bid, uuid.UUID(second["id"])).bidder_id
    p1, p2 = events[0].payload, events[1].payload
    assert p1["bid_id"] == first["id"]
    assert p1["bidder_id"] == str(a_id)
    assert p1["amount"] == 50000
    assert p1["previous_bidder_id"] is None
    assert p2["bid_id"] == second["id"]
    assert p2["previous_bidder_id"] == str(a_id)
    assert p2["bidder_id"] == str(b_id)
    for event in events:
        assert set(event.payload) == {
            "event_id",
            "listing_id",
            "seller_id",
            "bid_id",
            "bidder_id",
            "amount",
            "previous_bidder_id",
            "request_id",
            "occurred_at",
        }
        assert event.payload["event_id"] == str(event.id)
        assert event.payload["seller_id"] == seller_id
        assert event.payload["request_id"]
        assert event.sent_at is None


def test_035_ac10_bidders_are_distinct(
    seller: TestClient, bidder: Callable[..., TestClient], db: Session
) -> None:
    listing_id = make_live(seller)["id"]
    path = f"/internal/v1/listings/{listing_id}/bidders"
    assert seller.get(path).json() == {"user_ids": []}
    first = bidder("First").get("/api/v1/users/me").json()["id"]
    second = bidder("Second").get("/api/v1/users/me").json()["id"]
    db.add_all(
        Bid(id=uuid.uuid4(), listing_id=listing_id, bidder_id=user_id, amount=amount)
        for user_id, amount in zip(
            (first, first, first, second), range(50000, 52000, 500), strict=True
        )
    )
    db.commit()
    assert seller.get(path).json() == {"user_ids": sorted([first, second])}
    missing = seller.get(f"/internal/v1/listings/{uuid.uuid4()}/bidders")
    assert (missing.status_code, missing.json()["code"]) == (404, "listing_not_found")


def test_b4a_listing_row_updated_with_the_bid(seller, bidder, db):
    """B-4.a: the bid transaction updates current_price, bid_count and highest_bidder_id."""
    from listing.models import Listing

    lid = make_live(seller, starting_price=50000, reserve_price=None)["id"]
    placed = bid(bidder(), lid, 52000).json()
    db.expire_all()
    row = db.get(Listing, uuid.UUID(lid))
    assert row.current_price == 52000
    assert row.bid_count == 1
    assert row.highest_bidder_id == db.get(Bid, uuid.UUID(placed["id"])).bidder_id


# ---------- B-6.a, B-12.a: what the listing shows ----------


def test_b6a_public_listing_shows_bid_fields(seller, bidder, make_client, clock):
    """B-6.a: current_price (null with no bids), bid_count, minimum_bid and server_time."""
    lid = make_live(seller, starting_price=50000, reserve_price=None)["id"]
    anon = make_client()
    before = anon.get(f"/api/v1/listings/{lid}").json()
    assert before["current_price"] is None
    assert before["bid_count"] == 0
    assert before["minimum_bid"] == 50000
    assert _ts(before["server_time"]) == clock()
    assert before["outcome"] is None and before["final_price"] is None
    assert before["winner"] is None
    bid(bidder(), lid, 51000)
    clock.advance(timedelta(seconds=7))
    after = anon.get(f"/api/v1/listings/{lid}").json()
    assert after["current_price"] == 51000
    assert after["bid_count"] == 1
    assert after["minimum_bid"] == 51500
    assert _ts(after["server_time"]) == clock()
    listed = anon.get("/api/v1/listings").json()["items"][0]
    assert listed["current_price"] == 51000 and listed["minimum_bid"] == 51500


def test_ac10_reserve_met_flag_never_the_amount(client, add_vehicle, bidder, make_client):
    """AC-10 / B-12.a: reserve_met false below the reserve, true at or above it, and never
    the reserve amount; a listing with no reserve has no reserve_met field."""
    add_vehicle("1111111")
    add_vehicle("2222222")
    sign_up(client)
    with_reserve = make_live(client, "1111111", starting_price=50000, reserve_price=60100)["id"]
    no_reserve = make_live(client, "2222222", starting_price=50000, reserve_price=None)["id"]
    anon = make_client()

    def public(lid):
        resp = anon.get(f"/api/v1/listings/{lid}")
        assert resp.status_code == 200
        assert "reserve_price" not in resp.json()
        if resp.json()["current_price"] != 60100:
            assert "60100" not in resp.text  # the amount appears nowhere
        return resp.json()

    assert public(with_reserve)["reserve_met"] is False
    bid(bidder("A"), with_reserve, 59500)
    assert public(with_reserve)["reserve_met"] is False
    bid(bidder("B"), with_reserve, 60100)  # exactly the reserve
    assert public(with_reserve)["reserve_met"] is True
    assert "reserve_met" not in public(no_reserve)
    bid(bidder("C"), no_reserve, 70000)
    assert "reserve_met" not in public(no_reserve)
    items = {i["id"]: i for i in anon.get("/api/v1/listings").json()["items"]}
    assert items[with_reserve]["reserve_met"] is True
    assert "reserve_met" not in items[no_reserve]
    # The seller still sees the amount (001 L-R) and the flag.
    mine = client.get(f"/api/v1/listings/{with_reserve}").json()
    assert mine["reserve_price"] == 60100 and mine["reserve_met"] is True


# ---------- L-10.b: the price filter ----------


def test_l10b_max_price_uses_current_price(client, add_vehicle, bidder, make_client):
    """L-10.b: max_price compares against current_price, or starting_price with no bids."""
    add_vehicle("1111111")
    add_vehicle("2222222")
    sign_up(client)
    bid_on = make_live(client, "1111111", starting_price=40000, reserve_price=None)["id"]
    untouched = make_live(client, "2222222", starting_price=45000, reserve_price=None)["id"]
    anon = make_client()

    def ids(max_price):
        resp = anon.get("/api/v1/listings", params={"max_price": max_price})
        return {i["id"] for i in resp.json()["items"]}

    assert ids(45000) == {bid_on, untouched}
    bid(bidder(), bid_on, 50000)
    assert ids(45000) == {untouched}
    assert ids(50000) == {bid_on, untouched}


# ---------- B-6.b: bid history ----------


def test_ac18_bid_history_newest_first_names_no_emails(seller, bidder, make_client, clock):
    """AC-18 / B-6.b: public bid history, newest first, display names and no emails."""
    lid = make_live(seller, starting_price=50000, reserve_price=None)["id"]
    a = bidder("Avi", email="avi-private@example.com")
    b = bidder("Bina", email="bina-private@example.com")
    for who, amount in ((a, 50000), (b, 50500), (a, 51000)):
        clock.advance(timedelta(seconds=1))
        assert bid(who, lid, amount).status_code == 201
    resp = make_client().get(f"/api/v1/listings/{lid}/bids")
    assert resp.status_code == 200
    body = resp.json()
    assert [(i["bidder"]["display_name"], i["amount"]) for i in body["items"]] == [
        ("Avi", 51000),
        ("Bina", 50500),
        ("Avi", 50000),
    ]
    times = [_ts(i["created_at"]) for i in body["items"]]
    assert times == sorted(times, reverse=True)
    assert body["total"] == 3
    assert "@" not in resp.text and "private" not in resp.text
    assert set(body["items"][0]) == {"id", "bidder", "amount", "created_at"}
    assert set(body["items"][0]["bidder"]) == {"display_name"}
    page2 = make_client().get(f"/api/v1/listings/{lid}/bids", params={"page_size": 2, "page": 2})
    assert [i["amount"] for i in page2.json()["items"]] == [50000]


def test_b6b_bid_history_hidden_with_the_listing(seller, make_client):
    """B-6.b / 001 L-V: history of a draft or an unknown listing -> 404 listing_not_found."""
    draft = create_listing(seller)["id"]
    for lid in (draft, str(uuid.uuid4())):
        resp = make_client().get(f"/api/v1/listings/{lid}/bids")
        assert resp.status_code == 404
        assert resp.json()["code"] == "listing_not_found"
    assert seller.get(f"/api/v1/listings/{draft}/bids").json()["items"] == []


# ---------- W-6.a: my bids ----------


def test_w6a_my_bids_highest_bid_and_standing(client, add_vehicle, bidder, make_client, engine):
    """W-6.a: listings I bid on with my highest bid, whether I lead, and once closed whether
    I won."""
    add_vehicle("1111111")
    add_vehicle("2222222")
    sign_up(client)
    leading = make_live(client, "1111111", starting_price=50000, reserve_price=None)["id"]
    outbid = make_live(client, "2222222", starting_price=50000, reserve_price=None)["id"]
    me, rival = bidder("Me"), bidder("Rival")
    bid(me, outbid, 50000)
    bid(rival, outbid, 50500)
    bid(me, leading, 50000)
    bid(rival, leading, 50500)
    bid(me, leading, 52000)

    items = me.get("/api/v1/users/me/bids").json()["items"]
    by_id = {i["listing"]["id"]: i for i in items}
    assert [i["listing"]["id"] for i in items] == [leading, outbid]  # latest bid first
    assert by_id[leading]["my_highest_bid"] == 52000
    assert by_id[leading]["is_highest_bidder"] is True
    assert by_id[leading]["is_winner"] is None
    assert by_id[outbid]["my_highest_bid"] == 50000
    assert by_id[outbid]["is_highest_bidder"] is False

    close_now(client, engine, leading)
    close_now(client, engine, outbid)
    by_id = {i["listing"]["id"]: i for i in me.get("/api/v1/users/me/bids").json()["items"]}
    assert by_id[leading]["is_winner"] is True
    assert by_id[leading]["listing"]["outcome"] == "sold"
    assert by_id[outbid]["is_winner"] is False
    assert rival.get("/api/v1/users/me/bids").json()["total"] == 2
    assert make_client().get("/api/v1/users/me/bids").status_code == 401
