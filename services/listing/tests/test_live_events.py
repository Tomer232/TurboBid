"""056 Demo F, F1 and F2: committed public changes, written once, in commit order, with
nothing private in them. Real Postgres; the stream tests run a real uvicorn server.

LIVE-1 (only committed changes, stable identity, replay), NEW-1 (one announcement per first
publication), ADR 015 "Public change feed".
"""

from __future__ import annotations

import itertools
import threading
import time
import uuid
from datetime import timedelta
from typing import Any

import httpx
import pytest
from listing.live_feed import prune_expired, read_marks
from listing.models import Bid, Listing, PublicEvent, PublicEventType, User
from listing.public_events import bid_accepted_payload, record_public_event
from listing.schemas import (
    AuctionClosedEvent,
    BidAcceptedEvent,
    ListingLiveEvent,
    LiveControlEvent,
)
from listing_testkit import (
    bid,
    close,
    close_now,
    create_listing,
    make_live,
    sign_up,
    transition,
)
from live_testkit import (
    PUBLICATIONS_PATH,
    TEST_HEARTBEAT_SECONDS,
    SseReader,
    live_server,
    signed_in_client,
)
from sqlalchemy import event, select, text, update
from sqlalchemy.orm import Session

EVENT_MODELS = {
    "listing.live": ListingLiveEvent,
    "bid.accepted": BidAcceptedEvent,
    "auction.closed": AuctionClosedEvent,
    "ready": LiveControlEvent,
    "reset": LiveControlEvent,
    "heartbeat": LiveControlEvent,
}


def public_events(db: Session, listing_id: str | None = None) -> list[PublicEvent]:
    db.expire_all()
    query = select(PublicEvent).order_by(PublicEvent.position)
    if listing_id is not None:
        query = query.where(PublicEvent.listing_id == listing_id)
    return list(db.scalars(query))


def high_water(db: Session) -> int:
    db.expire_all()
    return read_marks(db).high_water


def private_values(db: Session, listing_id: str) -> list[str]:
    """Everything about a listing that must never reach the public feed."""
    listing = db.get(Listing, listing_id)
    seller = db.get(User, listing.seller_id)
    bidders = db.scalars(select(User).join(Bid, Bid.bidder_id == User.id)).all()
    values = [listing.plate, str(listing.seller_id), seller.email, listing.car.get("vin", "")]
    values += [str(user.id) for user in bidders] + [user.email for user in bidders]
    if listing.reserve_price is not None:
        values.append(f'"{listing.reserve_price}"')
        values.append(f":{listing.reserve_price},")
    return [v for v in values if v]


@pytest.fixture
def seller_and_buyers(client, make_client, add_vehicle) -> dict[str, Any]:
    add_vehicle()
    seller = sign_up(client, display_name="Seller")
    buyers = []
    for name in ("Dana", "Omer"):
        buyer = make_client()
        sign_up(buyer, display_name=name)
        buyers.append(buyer)
    return {"seller": seller, "buyers": buyers}


# ---------- F1: what is written, and when ----------


def test_f1_first_publication_writes_one_allowlisted_event_that_is_public_at_once(
    client, make_client, seller_and_buyers, db
):
    listing = make_live(client)

    events = public_events(db, listing["id"])
    assert [e.event_type for e in events] == ["listing.live"]
    data = {
        "cursor": str(events[0].position),
        "type": "listing.live",
        "listing_id": listing["id"],
        "committed_at": events[0].committed_at.isoformat(),
        **events[0].payload,
    }
    parsed = ListingLiveEvent.model_validate(data)  # extra fields are refused
    assert set(events[0].payload) == {
        "revision",
        "title",
        "cover",
        "opening_price",
        "ends_at",
        "match",
    }
    assert parsed.opening_price == listing["starting_price"]
    assert parsed.title.en == listing["title"]["en"]
    assert parsed.revision == 1
    serialized = str(events[0].payload)
    assert not [v for v in private_values(db, listing["id"]) if v in serialized]
    assert "/internal/" not in serialized
    # Publicly retrievable with its gallery the moment the event is visible.
    guest = make_client()
    assert guest.get(f"/api/v1/listings/{listing['id']}").status_code == 200
    assert guest.get(parsed.cover.url).status_code == 200
    assert parsed.cover.url == listing["photos"][0]["url"]


def test_f1_no_announcement_before_live_or_for_a_failed_check(client, seller_and_buyers, db):
    draft = create_listing(client, "1234567")
    assert public_events(db) == []
    assert client.post(f"/api/v1/listings/{draft['id']}/submit").status_code == 202
    assert public_events(db) == []
    assert transition(client, draft["id"], "check_failed").status_code == 200
    assert public_events(db) == []


def test_f1_duplicate_worker_delivery_and_rechecks_announce_nothing_new(
    client, seller_and_buyers, db
):
    listing = make_live(client)
    before = high_water(db)

    assert transition(client, listing["id"], "live").status_code == 200  # redelivered
    assert client.post(f"/internal/v1/listings/{listing['id']}/evaluate").status_code == 200
    assert client.post(f"/internal/v1/listings/{listing['id']}/evaluate").status_code == 200

    assert [e.event_type for e in public_events(db, listing["id"])] == ["listing.live"]
    assert high_water(db) == before


def test_f1_only_accepted_bids_emit_with_allowlisted_payloads(client, seller_and_buyers, db):
    dana, omer = seller_and_buyers["buyers"]
    listing = make_live(client)
    start = listing["starting_price"]

    assert bid(dana, listing["id"], start - 1).status_code == 409  # bid_too_low
    assert bid(client, listing["id"], start).status_code == 403  # own_listing
    assert bid(dana, listing["id"], 6_000_000).status_code == 422  # bid_too_high
    first = bid(dana, listing["id"], start)
    assert first.status_code == 201
    assert bid(dana, listing["id"], start + 500).status_code == 409  # already highest
    second = bid(omer, listing["id"], start + 500)
    assert second.status_code == 201

    events = [e for e in public_events(db, listing["id"]) if e.event_type == "bid.accepted"]
    assert [e.payload["bid_id"] for e in events] == [first.json()["id"], second.json()["id"]]
    assert [e.payload["price"] for e in events] == [start, start + 500]
    assert [e.payload["bid_count"] for e in events] == [1, 2]
    assert [e.payload["minimum_bid"] for e in events] == [start + 500, start + 1000]
    assert [e.payload["bidder_display_name"] for e in events] == ["Dana", "Omer"]
    assert set(events[0].payload) == {
        "bid_id",
        "price",
        "minimum_bid",
        "bid_count",
        "ends_at",
        "accepted_at",
        "bidder_display_name",
    }
    serialized = str([e.payload for e in events])
    assert not [v for v in private_values(db, listing["id"]) if v in serialized]


def test_f1_close_writes_one_event_and_a_repeated_close_none(client, engine, seller_and_buyers, db):
    dana = seller_and_buyers["buyers"][0]
    listing = make_live(client, reserve_price=None)
    assert bid(dana, listing["id"], listing["starting_price"]).status_code == 201

    closed = close_now(client, engine, listing["id"])
    assert close(client, listing["id"]).status_code == 200  # the worker retries

    events = [e for e in public_events(db, listing["id"]) if e.event_type == "auction.closed"]
    assert len(events) == 1
    assert events[0].payload == {
        "final_price": closed["final_price"],
        "bid_count": 1,
        "ends_at": events[0].payload["ends_at"],
        "outcome": "sold",
    }


def test_f1_a_rolled_back_bid_leaves_no_event_and_no_cursor_gap(client, app, seller_and_buyers, db):
    dana, omer = seller_and_buyers["buyers"]
    listing = make_live(client)
    before = high_water(db)
    failed = {"done": False}

    def fail_once(session: Session) -> None:
        if not failed["done"] and session.info.get("settings") is not None:
            failed["done"] = True
            raise RuntimeError("simulated failure at commit")

    event.listen(Session, "before_commit", fail_once)
    try:
        assert bid(dana, listing["id"], listing["starting_price"]).status_code == 500
    finally:
        event.remove(Session, "before_commit", fail_once)

    assert public_events(db, listing["id"])[-1].event_type == "listing.live"
    assert high_water(db) == before
    assert db.scalar(select(Bid.id).where(Bid.listing_id == listing["id"])) is None
    accepted = bid(omer, listing["id"], listing["starting_price"])
    assert accepted.status_code == 201
    assert high_water(db) == before + 1  # the next commit takes the next position


def test_f1_a_repeated_logical_change_is_stored_once(client, engine, seller_and_buyers, db):
    dana = seller_and_buyers["buyers"][0]
    listing = make_live(client)
    accepted = bid(dana, listing["id"], listing["starting_price"]).json()
    row = public_events(db, listing["id"])[-1]

    with Session(engine) as again:
        record_public_event(
            again,
            PublicEventType.bid_accepted,
            uuid.UUID(listing["id"]),
            uuid.UUID(accepted["id"]),
            row.payload,
            row.committed_at,
        )
        again.commit()

    bids = [e for e in public_events(db, listing["id"]) if e.event_type == "bid.accepted"]
    assert len(bids) == 1


def test_f1_positions_follow_commit_order_not_start_order(client, engine, seller_and_buyers, db):
    """T1 starts first and takes its position last; T2 waits on the cursor row, so a reader
    can never see T2's position while T1's could still appear below it."""
    listing = make_live(client)
    listing_row = db.get(Listing, listing["id"])
    base = high_water(db)
    dana = db.scalars(select(User).where(User.display_name == "Dana")).one()

    def payload() -> tuple[uuid.UUID, dict[str, Any]]:
        bid_row = Bid(
            id=uuid.uuid4(),
            listing_id=listing_row.id,
            bidder_id=dana.id,
            amount=listing_row.starting_price,
            created_at=listing_row.created_at,
        )
        return bid_row.id, bid_accepted_payload(listing_row, bid_row, "Dana")

    first, second = Session(engine), Session(engine)
    t1_id, t1_payload = payload()
    t2_id, t2_payload = payload()
    first.execute(text("SELECT 1"))  # T1 starts
    record_public_event(
        first, PublicEventType.bid_accepted, listing_row.id, t1_id, t1_payload, listing_row.ends_at
    )
    t2_done = threading.Event()

    def run_second() -> None:
        record_public_event(
            second,
            PublicEventType.bid_accepted,
            listing_row.id,
            t2_id,
            t2_payload,
            listing_row.ends_at,
        )
        second.commit()
        t2_done.set()

    worker = threading.Thread(target=run_second)
    worker.start()
    assert not t2_done.wait(0.5), "T2 must wait for T1's commit"
    assert [e.source_id for e in public_events(db) if e.position > base] == []
    first.commit()
    worker.join(5)
    first.close()
    second.close()

    after = [(e.position, e.source_id) for e in public_events(db) if e.position > base]
    assert after == [(base + 1, t1_id), (base + 2, t2_id)]


# ---------- F2: races under the listing lock and server time ----------


def _together(calls: list) -> list:
    barrier = threading.Barrier(len(calls))
    results: list = [None] * len(calls)

    def run(i: int) -> None:
        barrier.wait(10)
        results[i] = calls[i]()

    threads = [threading.Thread(target=run, args=(i,)) for i in range(len(calls))]
    for t in threads:
        t.start()
    for t in threads:
        t.join(30)
    return results


def test_f2_same_minimum_bids_emit_exactly_the_one_accepted(client, make_client, add_vehicle, db):
    add_vehicle()
    sign_up(client)
    listing = make_live(client)
    bidders = []
    for i in range(8):
        c = make_client()
        sign_up(c, display_name=f"Racer {i}")
        bidders.append(c)

    price = listing["starting_price"]
    results = _together([lambda c=c: bid(c, listing["id"], price) for c in bidders])

    accepted = [r.json()["id"] for r in results if r.status_code == 201]
    assert len(accepted) == 1
    assert sorted(r.status_code for r in results) == [201] + [409] * 7
    bids = [e for e in public_events(db, listing["id"]) if e.event_type == "bid.accepted"]
    assert [e.payload["bid_id"] for e in bids] == accepted


def test_f2_bid_racing_the_close_at_ends_at(client, make_client, add_vehicle, clock, db):
    """Whichever wins the row lock decides; the feed never shows a bid after the close."""
    add_vehicle()
    sign_up(client)
    for round_ in range(4):
        plate = f"12345{round_:02d}"
        add_vehicle(plate)
        listing = make_live(client, plate, reserve_price=None)
        buyer = make_client()
        sign_up(buyer, display_name=f"Late {round_}")
        ends_at = db.get(Listing, listing["id"]).ends_at
        clock.set(ends_at - timedelta(microseconds=1))

        def place(buyer=buyer, listing=listing):
            return bid(buyer, listing["id"], listing["starting_price"])

        def finish(listing=listing, ends_at=ends_at):
            clock.set(ends_at)
            return close(client, listing["id"])

        bid_result, close_result = _together([place, finish])

        types = [e.event_type for e in public_events(db, listing["id"])]
        closing = public_events(db, listing["id"])[-1]
        assert types[-1] == "auction.closed"
        if bid_result.status_code == 201:
            assert types == ["listing.live", "bid.accepted", "auction.closed"]
            assert closing.payload["final_price"] == listing["starting_price"]
        else:
            assert bid_result.status_code == 409
            assert types == ["listing.live", "auction.closed"]
            assert closing.payload["outcome"] == "no_bids"
        assert close_result.status_code in (200, 409)


# ---------- the stream ----------


def _wait_ready(reader: SseReader) -> None:
    assert reader.wait_for(lambda frames: any(f.event == "ready" for f in frames)), reader.error


def _validate(frames) -> None:
    for frame in frames:
        EVENT_MODELS[frame.event].model_validate(frame.data)
        assert frame.id == frame.data["cursor"]


@pytest.fixture
def server(settings):
    with live_server(settings) as running:
        yield running


def test_f1_stream_framing_ready_and_no_old_banner(server, settings):
    seller = signed_in_client(server.base_url, "Seller")
    listing_id = _live_via(server, seller, "1111111")
    reader = SseReader(server.base_url).start()
    try:
        _wait_ready(reader)
        assert reader.status == 200
        assert reader.headers["content-type"].startswith("text/event-stream")
        assert reader.headers["cache-control"] == "no-store"
        assert reader.headers["x-accel-buffering"] == "no"
        assert reader.retry == 3000
        assert reader.domain_events() == []  # the listing went live before this tab opened
        buyer = signed_in_client(server.base_url, "Dana")
        resp = buyer.post(f"/api/v1/listings/{listing_id}/bids", json={"amount": 50_000})
        assert resp.status_code == 201
        assert reader.wait_for(lambda f: any(x.event == "bid.accepted" for x in f))
        _validate(reader.frames)
        assert reader.events("bid.accepted")[0].data["bid_id"] == resp.json()["id"]
    finally:
        reader.close()


def test_f1_every_subscriber_sees_both_reverse_order_commits(server, engine):
    seller = signed_in_client(server.base_url, "Seller")
    listing_id = _live_via(server, seller, "2222222")
    readers = [SseReader(server.base_url, name=f"tab{i}").start() for i in range(3)]
    try:
        for reader in readers:
            _wait_ready(reader)
        with Session(engine) as db:
            listing = db.get(Listing, listing_id)
            bidder = db.scalars(select(User)).first()
            ids = []
            sessions = [Session(engine), Session(engine)]
            payloads = []
            for _ in sessions:
                row = Bid(
                    id=uuid.uuid4(),
                    listing_id=listing.id,
                    bidder_id=bidder.id,
                    amount=listing.starting_price,
                    created_at=listing.created_at,
                )
                ids.append(row.id)
                payloads.append(bid_accepted_payload(listing, row, "Dana"))
            sessions[0].execute(text("SELECT 1"))  # started first, commits last
            sessions[1].execute(text("SELECT 1"))
            for index in (1, 0):
                record_public_event(
                    sessions[index],
                    PublicEventType.bid_accepted,
                    listing.id,
                    ids[index],
                    payloads[index],
                    listing.ends_at,
                )
                sessions[index].commit()
            for s in sessions:
                s.close()
        expected = [str(ids[1]), str(ids[0])]
        for reader in readers:
            assert reader.wait_for(lambda f: len([x for x in f if x.event == "bid.accepted"]) == 2)
            assert [f.data["bid_id"] for f in reader.events("bid.accepted")] == expected
    finally:
        for reader in readers:
            reader.close()


def test_f2_replay_after_disconnect_yields_the_missing_ordered_suffix(server):
    seller = signed_in_client(server.base_url, "Seller")
    listing_id = _live_via(server, seller, "3333333")
    dana = signed_in_client(server.base_url, "Dana")
    omer = signed_in_client(server.base_url, "Omer")
    reader = SseReader(server.base_url).start()
    _wait_ready(reader)
    _bid(dana, listing_id, 50_000)
    assert reader.wait_for(lambda f: len(reader.events("bid.accepted")) == 1)
    resume_from = reader.last_id
    reader.close()  # the tab sleeps or the proxy drops it

    placed = [
        _bid(omer, listing_id, 50_500),
        _bid(dana, listing_id, 51_000),
        _bid(omer, listing_id, 51_500),
    ]

    for kwargs in ({"last_event_id": resume_from}, {"after": resume_from}):
        again = SseReader(server.base_url, **kwargs).start()
        try:
            _wait_ready(again)
            replayed = [f.data["bid_id"] for f in again.events("bid.accepted")]
            assert replayed == placed
            assert [f.event for f in again.frames][-1] == "ready"
            assert again.events("reset") == []
            _validate(again.frames)
        finally:
            again.close()


def test_f2_stale_invalid_and_future_cursors_reset_once(server, engine):
    seller = signed_in_client(server.base_url, "Seller")
    listing_id = _live_via(server, seller, "4444444")
    dana = signed_in_client(server.base_url, "Dana")
    _bid(dana, listing_id, 50_000)
    with Session(engine) as db:
        old = read_marks(db).high_water - 1
        aged = PublicEvent.committed_at - timedelta(hours=2)
        db.execute(update(PublicEvent).values(committed_at=aged))
        db.commit()
        prune_expired(db, server.app.state.clock())
        db.commit()
        marks = read_marks(db)
    assert marks.pruned_through >= old + 1

    for cursor in (str(old), "not-a-cursor", str(marks.high_water + 1000), ""):
        reader = SseReader(server.base_url, last_event_id=cursor).start()
        try:
            _wait_ready(reader)
            assert [f.event for f in reader.frames] == ["reset", "ready"]
            assert reader.frames[0].data["cursor"] == str(marks.high_water)
        finally:
            reader.close()


def test_f2_restart_resumes_from_the_cursor(settings):
    with live_server(settings) as first:
        seller = signed_in_client(first.base_url, "Seller")
        listing_id = _live_via(first, seller, "5555555")
        dana = signed_in_client(first.base_url, "Dana")
        reader = SseReader(first.base_url).start()
        _wait_ready(reader)
        resume_from = reader.last_id
        reader.close()
        missed = _bid(dana, listing_id, 50_000)
    with live_server(settings) as second:  # a deploy restarted listing-service
        again = SseReader(second.base_url, last_event_id=resume_from).start()
        try:
            _wait_ready(again)
            assert [f.data["bid_id"] for f in again.events("bid.accepted")] == [missed]
        finally:
            again.close()


def test_f2_snapshot_overlapping_the_subscription_loses_no_bid(server):
    """Subscribe, then read the snapshot: a bid committed in between is in both, a bid
    committed before the subscription is in the snapshot only, and nothing is lost."""
    seller = signed_in_client(server.base_url, "Seller")
    listing_id = _live_via(server, seller, "6666666")
    dana = signed_in_client(server.base_url, "Dana")
    omer = signed_in_client(server.base_url, "Omer")
    before = _bid(dana, listing_id, 50_000)
    reader = SseReader(server.base_url).start()
    _wait_ready(reader)
    between = _bid(omer, listing_id, 50_500)
    snapshot = seller.get(f"/api/v1/listings/{listing_id}/bids").json()
    after = _bid(dana, listing_id, 51_000)
    try:
        assert reader.wait_for(lambda f: len(reader.events("bid.accepted")) == 2)
        streamed = [f.data["bid_id"] for f in reader.events("bid.accepted")]
        in_snapshot = {item["id"] for item in snapshot["items"]}
        assert streamed == [between, after]
        assert {before, between} <= in_snapshot
        assert set(streamed) | in_snapshot == {before, between, after}
    finally:
        reader.close()


def test_f2_idle_tab_gets_heartbeats_and_later_events(server):
    seller = signed_in_client(server.base_url, "Seller")
    listing_id = _live_via(server, seller, "7777777")
    reader = SseReader(server.base_url).start()
    try:
        _wait_ready(reader)
        assert reader.wait_for(lambda f: len(reader.events("heartbeat")) >= 3, timeout=5)
        beats = [f.received_at for f in reader.events("heartbeat")]
        assert max(b - a for a, b in itertools.pairwise(beats)) < TEST_HEARTBEAT_SECONDS * 3
        _validate(reader.events("heartbeat"))
        dana = signed_in_client(server.base_url, "Dana")
        placed = _bid(dana, listing_id, 50_000)
        assert reader.wait_for(lambda f: any(x.event == "bid.accepted" for x in f))
        assert reader.events("bid.accepted")[0].data["bid_id"] == placed
    finally:
        reader.close()


def test_f2_slow_reader_behind_the_ring_reads_the_gap_from_the_table(settings, engine):
    with live_server(settings, ring_size=4, poll_seconds=0.6) as server:
        seller = signed_in_client(server.base_url, "Seller")
        listing_id = _live_via(server, seller, "8888888")
        readers = [SseReader(server.base_url, name=f"slow{i}").start() for i in range(2)]
        try:
            for reader in readers:
                _wait_ready(reader)
            clients = [signed_in_client(server.base_url, f"B{i}") for i in range(2)]
            placed = [_bid(clients[i % 2], listing_id, 50_000 + 500 * i) for i in range(12)]
            for reader in readers:
                assert reader.wait_for(lambda f, r=reader: len(r.events("bid.accepted")) == 12, 10)
                assert [f.data["bid_id"] for f in reader.events("bid.accepted")] == placed
        finally:
            for reader in readers:
                reader.close()


def test_f2_dropped_connections_free_their_slot_and_the_cap_answers_503(settings):
    with live_server(settings, max_streams=2) as server:
        first = SseReader(server.base_url).start()
        second = SseReader(server.base_url).start()
        _wait_ready(first)
        _wait_ready(second)
        third = SseReader(server.base_url).start()
        third.wait_for(lambda f: third.status is not None)
        assert third.status == 503
        assert third.headers["retry-after"] == "5"
        third.close()
        first.close()
        second.close()
        deadline = time.monotonic() + 5
        while server.hub.open_streams and time.monotonic() < deadline:
            time.sleep(0.05)
        assert server.hub.open_streams == 0
        fourth = SseReader(server.base_url).start()
        try:
            _wait_ready(fourth)
        finally:
            fourth.close()


# ---------- recent publications ----------


def test_publications_latest_page_paging_and_since(
    client, make_client, add_vehicle, clock, db, no_listing_limit
):
    sign_up(client)
    ids = []
    for i in range(5):
        plate = f"98765{i:02d}"
        add_vehicle(plate)
        ids.append(make_live(client, plate)["id"])
        clock.advance(timedelta(seconds=1))
    guest = make_client()

    first = guest.get(PUBLICATIONS_PATH, params={"limit": 2})
    assert first.status_code == 200
    assert first.headers["cache-control"] == "no-store"
    body = first.json()
    assert [item["listing_id"] for item in body["items"]] == ids[:-3:-1]
    assert body["cursor"] == str(high_water(db))
    token = body["next_page_token"]
    older = guest.get(PUBLICATIONS_PATH, params={"limit": 2, "page_token": token}).json()
    assert [item["listing_id"] for item in older["items"]] == [ids[2], ids[1]]
    assert older["cursor"] == body["cursor"]  # paging never moves the live cursor
    since = str(public_events(db, ids[2])[0].position)
    newer = guest.get(PUBLICATIONS_PATH, params={"since": since}).json()
    assert [item["listing_id"] for item in newer["items"]] == [ids[4], ids[3]]
    assert newer["reset"] is False
    for item in body["items"]:
        ListingLiveEvent.model_validate(item)


def test_publications_keep_only_recent_still_live_cars(
    client, engine, add_vehicle, clock, db, no_listing_limit
):
    sign_up(client)
    for plate in ("1000001", "1000002", "1000003"):
        add_vehicle(plate)
    old = make_live(client, "1000001")["id"]
    clock.advance(timedelta(minutes=31))
    closed = make_live(client, "1000002", reserve_price=None)["id"]
    fresh = make_live(client, "1000003")["id"]
    with engine.begin() as conn:
        conn.execute(
            update(Listing)
            .where(Listing.id == closed)
            .values(ends_at=clock() - timedelta(seconds=1))
        )
    assert close(client, closed).status_code == 200

    items = client.get(PUBLICATIONS_PATH).json()["items"]

    assert [item["listing_id"] for item in items] == [fresh]
    assert {old, closed}.isdisjoint(item["listing_id"] for item in items)


def test_publications_bad_tokens(client, seller_and_buyers, db):
    make_live(client)
    assert client.get(PUBLICATIONS_PATH, params={"page_token": "x"}).status_code == 422
    reset = client.get(PUBLICATIONS_PATH, params={"since": "999999999"}).json()
    assert reset["reset"] is True
    assert len(reset["items"]) == 1


# ---------- helpers ----------


def _live_via(server, seller: httpx.Client, plate: str) -> str:
    """A live listing made through the live server's own routes."""
    from listing.models import Vehicle
    from listing_testkit import listing_body, png_bytes, vehicle_row

    with Session(server.app.state.engine) as db:
        db.add(Vehicle(**vehicle_row(plate)))
        db.commit()
    created = seller.post("/api/v1/listings", json=listing_body(plate, reserve_price=None))
    assert created.status_code == 201, created.text
    listing_id = created.json()["id"]
    photo = seller.post(
        f"/api/v1/listings/{listing_id}/photos",
        files={"file": ("car.png", png_bytes(), "image/png")},
    )
    assert photo.status_code == 201, photo.text
    assert seller.post(f"/api/v1/listings/{listing_id}/submit").status_code == 202
    live = seller.post(
        f"/internal/v1/listings/{listing_id}/transitions",
        json={"to": "live", "reason": {"code": "test", "message": "", "details": {}}},
    )
    assert live.status_code == 200, live.text
    return listing_id


def _bid(client: httpx.Client, listing_id: str, amount: int) -> str:
    resp = client.post(f"/api/v1/listings/{listing_id}/bids", json={"amount": amount})
    assert resp.status_code == 201, resp.text
    return resp.json()["id"]
