"""056 Demo F, F3: thirty tabs on one live auction, against a real uvicorn server and real
Postgres on this machine. Providers are mocked and nothing leaves the host.

What is measured here is local: the network is loopback and every client shares the CPU
with the server, so these numbers do not stand in for the deployed proxy (F4).

`LIVE_SOAK_SECONDS` sets the soak length (default 20 s; the F3 run uses 1800).
`LIVE_EVIDENCE_DIR`, when set, receives each test's measurements as JSON.
"""

from __future__ import annotations

import json
import os
import random
import statistics
import threading
import time
import uuid
from datetime import UTC, datetime, timedelta
from pathlib import Path
from typing import Any

import pytest
from listing.models import Listing, User
from listing_testkit import vehicle_row
from live_testkit import SseReader, live_server, signed_in_client
from sqlalchemy import Engine, insert, text
from test_live_events import _bid, _live_via, _wait_ready

OBSERVERS = 29
FIXTURE_LISTINGS = 200
ACCEPTED_BIDS = 100
TABS = OBSERVERS + 1
SOAK_SECONDS = float(os.environ.get("LIVE_SOAK_SECONDS", "20"))
DRAIN_SECONDS = 10.0


def percentile(values: list[float], share: float) -> float:
    ordered = sorted(values)
    return ordered[min(len(ordered) - 1, round(share * (len(ordered) - 1)))]


def record_evidence(name: str, measured: dict[str, Any]) -> None:
    folder = os.environ.get("LIVE_EVIDENCE_DIR")
    if folder:
        Path(folder).mkdir(parents=True, exist_ok=True)
        Path(folder, f"{name}.json").write_text(json.dumps(measured, indent=2), "utf-8")


def add_fixture_listings(engine: Engine, count: int) -> None:
    """Live listings of made-up cars written straight to the table: browse volume only."""
    seller_id = uuid.uuid4()
    now = datetime.now(UTC)
    with engine.begin() as conn:
        conn.execute(
            insert(User).values(
                id=seller_id,
                email=f"fixtures-{seller_id.hex[:8]}@example.com",
                display_name="Fixture seller",
                password_hash="x",
            )
        )
        rows = []
        for i in range(count):
            car = {k: str(v) for k, v in vehicle_row(f"7{i:06d}").items()}
            rows.append(
                {
                    "id": uuid.uuid4(),
                    "seller_id": seller_id,
                    "plate": f"7{i:06d}",
                    "car": car,
                    "car_make": "טויוטה יפן",
                    "car_model": "COROLLA",
                    "car_year": 2019,
                    "mileage": 50_000 + i,
                    "title_he": f"רכב {i}",
                    "title_en": f"Car {i}",
                    "starting_price": 40_000 + 100 * i,
                    "duration": "24h",
                    "status": "live",
                    "ends_at": now + timedelta(hours=24),
                    "created_at": now,
                    "updated_at": now,
                }
            )
        conn.execute(insert(Listing), rows)


def database_connections(engine: Engine) -> int:
    with engine.connect() as conn:
        return conn.scalar(
            text("SELECT count(*) FROM pg_stat_activity WHERE datname = current_database()")
        )


@pytest.fixture
def busy_server(settings, engine):
    add_fixture_listings(engine, FIXTURE_LISTINGS)
    with live_server(settings) as server:
        yield server


def test_f3_thirty_tabs_one_hundred_alternating_bids(busy_server):
    server = busy_server
    seller = signed_in_client(server.base_url, "Seller")
    listing_id = _live_via(server, seller, "1234567")
    tabs = [SseReader(server.base_url, name="seller")] + [
        SseReader(server.base_url, name=f"observer{i:02d}") for i in range(OBSERVERS)
    ]
    for tab in tabs:
        tab.start()
    bidders = [signed_in_client(server.base_url, name) for name in ("Dana", "Omer")]
    try:
        for tab in tabs:
            _wait_ready(tab)
        assert server.hub.open_streams == 30
        browse = server.app.state.engine
        listed = signed_in_client(server.base_url, "Browser").get("/api/v1/listings").json()
        assert listed["total"] >= FIXTURE_LISTINGS

        bid_seconds = []
        placed = []
        price = 50_000
        for i in range(ACCEPTED_BIDS):
            started = time.perf_counter()
            placed.append(_bid(bidders[i % 2], listing_id, price))
            bid_seconds.append(time.perf_counter() - started)
            price += 500

        for tab in tabs:
            assert tab.wait_for(
                lambda f, t=tab: len(t.events("bid.accepted")) >= ACCEPTED_BIDS, timeout=10
            ), tab.name
        receipt = []
        worst_per_bid = {bid_id: 0.0 for bid_id in placed}
        for tab in tabs:
            frames = tab.events("bid.accepted")
            assert [f.data["bid_id"] for f in frames] == placed, tab.name
            for frame in frames:
                committed = datetime.fromisoformat(frame.data["committed_at"]).timestamp()
                delay = frame.received_at - committed
                receipt.append(delay)
                bid_id = frame.data["bid_id"]
                worst_per_bid[bid_id] = max(worst_per_bid[bid_id], delay)
        measured = {
            "tabs": len(tabs),
            "fixture_listings": FIXTURE_LISTINGS,
            "accepted_bids": len(placed),
            "receipts": len(receipt),
            "receipt_p50_s": statistics.median(receipt),
            "receipt_p95_s": percentile(receipt, 0.95),
            "receipt_max_s": max(receipt),
            "slowest_bid_all_tabs_s": max(worst_per_bid.values()),
            "bid_api_p50_s": statistics.median(bid_seconds),
            "bid_api_p95_s": percentile(bid_seconds, 0.95),
            "bid_api_max_s": max(bid_seconds),
            "pool_checked_out_after": browse.pool.checkedout(),
        }
        record_evidence("f3_thirty_tabs", measured)
        assert measured["receipt_p95_s"] <= 0.75, measured
        assert measured["slowest_bid_all_tabs_s"] <= 2.0, measured
        assert measured["bid_api_p95_s"] <= 0.5, measured
    finally:
        for tab in tabs:
            tab.close()
        for client in bidders:
            client.close()


def delivery_problems(placed: list[str], received: dict[int, list[str]], tabs: int) -> list[str]:
    """Why the soak's delivery fails, or nothing: a nonempty run, and every one of `tabs`
    tabs saw exactly the committed bids, each once, in commit order, across reconnects."""
    problems = [] if placed else ["no bid was accepted"]
    missing = sorted(set(range(tabs)) - set(received))
    if missing:
        problems.append(f"no history for tabs {missing}")
    for index, ids in sorted(received.items()):
        if ids != placed:
            problems.append(f"tab {index} saw {len(ids)} bids, not the {len(placed)} committed")
    return problems


def drain(reader: SseReader, seen: list[str], final: str | None) -> None:
    """Wait, at most DRAIN_SECONDS, until the tab has seen the final committed bid."""
    reader.wait_for(
        lambda frames: (
            final is None or final in seen or any(f.data.get("bid_id") == final for f in frames)
        ),
        timeout=DRAIN_SECONDS,
    )


@pytest.mark.nodb
def test_delivery_problems_catch_a_lost_first_last_or_whole_history():
    placed = ["a", "b", "c"]
    complete = {0: ["a", "b", "c"], 1: ["a", "b", "c"]}
    assert delivery_problems(placed, complete, 2) == []
    for received in (
        {0: ["b", "c"], 1: ["a", "b", "c"]},  # the first bid lost
        {0: ["a", "b"], 1: ["a", "b", "c"]},  # the last bid lost
        {0: [], 1: ["a", "b", "c"]},  # a tab that saw nothing
        {1: ["a", "b", "c"]},  # a tab with no history at all
        {0: ["a", "b", "b", "c"], 1: ["a", "b", "c"]},  # a duplicate
        {0: ["a", "c", "b"], 1: ["a", "b", "c"]},  # out of order
    ):
        assert delivery_problems(placed, received, 2), received
    assert delivery_problems([], {0: [], 1: []}, 2) == ["no bid was accepted"]


def test_f3_soak_connect_disconnect_without_leaks(busy_server):
    """Thirty tabs open a first stream before any bid, then reconnect at random with their
    last cursor while two buyers bid. After the writes stop, each tab drains through the
    final commit, within DRAIN_SECONDS, and must have seen exactly the committed bids."""
    server = busy_server
    seller = signed_in_client(server.base_url, "Seller")
    listing_id = _live_via(server, seller, "7654321")
    bidders = [signed_in_client(server.base_url, name) for name in ("Dana", "Omer")]
    stop_writes = threading.Event()
    writes_done = threading.Event()
    all_ready = threading.Barrier(TABS + 1, timeout=30)
    placed: list[str] = []
    bid_seconds: list[float] = []
    received: dict[int, list[str]] = {}
    reconnects = [0]
    failures: list[str] = []
    readers: list[SseReader] = []

    def bidding() -> None:
        all_ready.wait()
        price, turn = 50_000, 0
        while not stop_writes.is_set():
            started = time.perf_counter()
            resp = bidders[turn % 2].post(
                f"/api/v1/listings/{listing_id}/bids", json={"amount": price}
            )
            bid_seconds.append(time.perf_counter() - started)
            if resp.status_code != 201:
                failures.append(f"bid {resp.status_code}")
                return
            placed.append(resp.json()["id"])
            price, turn = price + 500, turn + 1
            stop_writes.wait(0.5)

    def tab(index: int) -> None:
        resume: str | None = None
        rng = random.Random(index)
        seen: list[str] = []
        drained = False
        while not drained:
            reader = SseReader(server.base_url, last_event_id=resume, name=f"soak{index}")
            readers.append(reader)
            reader.start()
            if not reader.wait_for(lambda f: any(x.event == "ready" for x in f), timeout=10):
                reader.close()
                raise AssertionError(f"tab {index} not ready: {reader.status} {reader.error}")
            if resume is None:
                all_ready.wait()
            if not writes_done.wait(rng.uniform(0.5, 3.0)):
                reader.close()
            else:
                drain(reader, seen, placed[-1] if placed else None)
                reader.close()
                drained = True
            if reader.error is not None:
                raise AssertionError(f"tab {index}: {reader.error!r}")
            if reader.events("reset"):
                failures.append(f"tab {index} reset")
            seen.extend(f.data["bid_id"] for f in reader.events("bid.accepted"))
            resume = reader.last_id
            reconnects[0] += 1
        received[index] = seen

    def recorded(target, *args: Any) -> None:
        try:
            target(*args)
        except BaseException as exc:  # noqa: BLE001 - every background failure fails the test
            failures.append(f"{target.__name__}{args}: {exc!r}")
            all_ready.abort()

    samples: list[dict[str, Any]] = []
    bidder = threading.Thread(target=recorded, args=(bidding,))
    tabs = [threading.Thread(target=recorded, args=(tab, i)) for i in range(TABS)]
    started = time.monotonic()
    for worker in [bidder, *tabs]:
        worker.start()
    try:
        while time.monotonic() - started < SOAK_SECONDS and not failures:
            time.sleep(min(5.0, SOAK_SECONDS / 4))
            samples.append(
                {
                    "at_s": round(time.monotonic() - started, 1),
                    "open_streams": server.hub.open_streams,
                    "pool_checked_out": server.app.state.engine.pool.checkedout(),
                    "pool_connections": server.app.state.engine.pool.checkedin()
                    + server.app.state.engine.pool.checkedout(),
                    "database_connections": database_connections(server.app.state.engine),
                    "ring": len(server.hub._ring),
                    "threads": threading.active_count(),
                }
            )
    finally:
        stop_writes.set()
        bidder.join(30)
        writes_done.set()  # `placed` is final: every tab now drains through its last bid
        for worker in tabs:
            worker.join(DRAIN_SECONDS + 30)
    leftover = [w.name for w in [bidder, *tabs] if w.is_alive()]
    leftover += [r.name for r in readers if r._thread.is_alive()]
    deadline = time.monotonic() + 5
    while server.hub.open_streams and time.monotonic() < deadline:
        time.sleep(0.05)

    measured = {
        "soak_seconds": SOAK_SECONDS,
        "accepted_bids": len(placed),
        "reconnects": reconnects[0],
        "tabs_with_complete_history": sum(ids == placed for ids in received.values()),
        "bid_api_p95_s": percentile(bid_seconds, 0.95) if bid_seconds else None,
        "bid_api_max_s": max(bid_seconds) if bid_seconds else None,
        "open_streams_after": server.hub.open_streams,
        "pool_checked_out_after": server.app.state.engine.pool.checkedout(),
        "pool_size": server.app.state.engine.pool.size(),
        "samples": samples,
    }
    record_evidence("f3_soak", measured)
    assert not failures, failures
    assert not leftover, leftover
    assert delivery_problems(placed, received, TABS) == [], measured
    assert measured["open_streams_after"] == 0
    assert measured["pool_checked_out_after"] == 0
    assert all(s["ring"] <= server.hub._ring.maxlen for s in samples)
    held = [s["pool_connections"] for s in samples]
    assert max(held) <= 5 + 10, held  # never past the pool's limit, whatever the tab count
    assert measured["bid_api_p95_s"] <= 0.5, measured
