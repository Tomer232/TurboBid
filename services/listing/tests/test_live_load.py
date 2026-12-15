"""056 Demo F, F3: thirty tabs on one live auction, against a real uvicorn server and real
Postgres on this machine. Providers are mocked and nothing leaves the host.

What is measured here is local: the network is loopback and every client shares the CPU
with the server, so these numbers do not stand in for the deployed proxy (F4).

`LIVE_SOAK_SECONDS` sets the soak length (default 20 s; the F3 run uses 1800).
`LIVE_EVIDENCE_DIR`, when set, receives each test's measurements as JSON.
"""

from __future__ import annotations

import gc
import hashlib
import json
import os
import random
import statistics
import sys
import threading
import time
import uuid
import weakref
from collections.abc import Callable
from dataclasses import dataclass, field
from datetime import UTC, datetime, timedelta
from pathlib import Path
from typing import Any

import pytest
from listing.models import Listing, User
from listing_testkit import vehicle_row
from live_testkit import Frame, SseReader, live_server, signed_in_client
from sqlalchemy import Engine, insert, text
from test_live_events import _bid, _live_via, _wait_ready

OBSERVERS = 29
FIXTURE_LISTINGS = 200
ACCEPTED_BIDS = 100
TABS = OBSERVERS + 1
SOAK_SECONDS = float(os.environ.get("LIVE_SOAK_SECONDS", "20"))
DRAIN_SECONDS = 10.0
READY_SECONDS = 10.0
IDLE_SECONDS = 5.0
IDLE_POLL_SECONDS = 0.05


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


@dataclass(frozen=True)
class IdleObservation:
    """Open streams and checked-out connections, read together in one pass."""

    open_streams: int
    pool_checked_out: int
    waited_s: float

    @property
    def idle(self) -> bool:
        return self.open_streams == 0 and self.pool_checked_out == 0


def wait_until_idle(
    open_streams: Callable[[], int],
    pool_checked_out: Callable[[], int],
    timeout: float,
    clock: Callable[[], float] = time.monotonic,
    pause: Callable[[float], None] = time.sleep,
) -> IdleObservation:
    """Wait, at most `timeout`, until no stream is open and no connection is checked out.

    A stream counts itself out as soon as its client goes, but a read it started in a worker
    thread, or the hub's poll already in flight, still holds its connection until the query
    returns. Returns the first idle observation, or the last one taken at the deadline.
    """
    started = clock()
    while True:
        observed = IdleObservation(open_streams(), pool_checked_out(), clock() - started)
        if observed.idle or observed.waited_s >= timeout:
            return observed
        pause(IDLE_POLL_SECONDS)


class TabFailure(AssertionError):
    """Why a tab stopped, in words that carry no payload, header or stream content."""


@dataclass
class TabProgress:
    """All a soak tab keeps between connections: its cursor, the bid IDs it saw in order
    and small counters. Never a reader or a frame, so a finished stream can be freed."""

    resume: str | None = None
    seen: list[str] = field(default_factory=list)
    connections: int = 0
    drained: bool = False
    reason: str | None = None


def start_until_ready(reader: SseReader) -> None:
    """Start the stream and require a real `ready` frame: a recorded error also ends the
    wait, so the wait's result alone does not mean the tab is subscribed."""
    reader.start()
    reader.wait_for(lambda frames: any(f.event == "ready" for f in frames), READY_SECONDS)
    if reader.error is not None:
        raise TabFailure(f"stream error before ready: {type(reader.error).__name__}")
    if not reader.events("ready"):
        raise TabFailure(f"no ready frame, status {reader.status}")


def close_and_join(reader: SseReader) -> None:
    reader.close()
    if reader._thread.is_alive():
        raise TabFailure(f"reader thread {reader.name} survived close")


def one_connection(
    reader: SseReader, progress: TabProgress, hold: Callable[[SseReader], bool]
) -> bool:
    """Run one stream of a tab: start it, keep it open while `hold` runs, then close and
    join it on every path. Only a clean connection updates `progress`. Returns `hold`'s
    answer: whether the tab is done."""
    try:
        start_until_ready(reader)
        done = hold(reader)
    finally:
        close_and_join(reader)
    if reader.error is not None:
        raise TabFailure(f"stream error: {type(reader.error).__name__}")
    if reader.events("reset"):
        raise TabFailure("reset")
    progress.seen.extend(f.data["bid_id"] for f in reader.events("bid.accepted"))
    progress.resume = reader.last_id
    progress.connections += 1
    return done


def failure_reason(exc: BaseException) -> str:
    return str(exc) if isinstance(exc, TabFailure) else type(exc).__name__


def digest(ids: list[str]) -> str:
    return hashlib.sha256("\n".join(ids).encode()).hexdigest()


def history_summary(placed: list[str], progress: list[TabProgress]) -> dict[str, Any]:
    """Each tab's history beside the committed bids, as counts and digests only."""
    return {
        "committed_count": len(placed),
        "committed_sha256": digest(placed),
        "tabs": [
            {
                "tab": index,
                "connections": tab.connections,
                "bids_seen": len(tab.seen),
                "unique_bids": len(set(tab.seen)),
                "drained": tab.drained,
                "exact_equal_in_order": tab.seen == placed,
                "sha256": digest(tab.seen),
                "reason": tab.reason,
            }
            for index, tab in enumerate(progress)
        ],
    }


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
    final commit, within DRAIN_SECONDS, and must have seen exactly the committed bids.
    Each tab holds one reader at a time; a finished reader is closed, joined and dropped."""
    server = busy_server
    seller = signed_in_client(server.base_url, "Seller")
    listing_id = _live_via(server, seller, "7654321")
    bidders = [signed_in_client(server.base_url, name) for name in ("Dana", "Omer")]
    stop_writes = threading.Event()
    writes_done = threading.Event()
    failed = threading.Event()
    all_ready = threading.Barrier(TABS + 1, timeout=30)
    placed: list[str] = []
    bid_seconds: list[float] = []
    progress = [TabProgress() for _ in range(TABS)]
    failures: list[str] = []
    live_readers: weakref.WeakSet[SseReader] = weakref.WeakSet()

    def fail(reason: str) -> None:
        failures.append(reason)
        failed.set()
        all_ready.abort()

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
                fail(f"bid {resp.status_code}")
                return
            placed.append(resp.json()["id"])
            price, turn = price + 500, turn + 1
            stop_writes.wait(0.5)

    def tab(index: int) -> None:
        state = progress[index]
        rng = random.Random(index)

        def hold(reader: SseReader) -> bool:
            if state.connections == 0:
                all_ready.wait()
            if not writes_done.wait(rng.uniform(0.5, 3.0)):
                return False
            drain(reader, state.seen, placed[-1] if placed else None)
            return True

        try:
            while not state.drained:
                reader = SseReader(server.base_url, last_event_id=state.resume, name=f"soak{index}")
                live_readers.add(reader)
                state.drained = one_connection(reader, state, hold)
        except BaseException as exc:
            state.reason = failure_reason(exc)
            raise

    def recorded(name: str, target: Callable[..., None], *args: Any) -> None:
        try:
            target(*args)
        except BaseException as exc:  # noqa: BLE001 - every background failure fails the test
            fail(f"{name}: {failure_reason(exc)}")

    samples: list[dict[str, Any]] = []
    bidder = threading.Thread(target=recorded, args=("bidder", bidding))
    tabs = [threading.Thread(target=recorded, args=(f"tab {i}", tab, i)) for i in range(TABS)]
    started = time.monotonic()
    for worker in [bidder, *tabs]:
        worker.start()
    try:
        while time.monotonic() - started < SOAK_SECONDS:
            if failed.wait(min(5.0, SOAK_SECONDS / 4)):
                break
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
                    "live_readers": len(live_readers),
                }
            )
    finally:
        stop_writes.set()
        bidder.join(30)
        writes_done.set()  # `placed` is final: every tab now drains through its last bid
        for worker in tabs:
            worker.join(DRAIN_SECONDS + 30)
    elapsed = time.monotonic() - started
    leftover = [w.name for w in [bidder, *tabs] if w.is_alive()]
    leftover += [t.name for t in threading.enumerate() if t.name.startswith("soak")]
    engine = server.app.state.engine
    after = wait_until_idle(lambda: server.hub.open_streams, engine.pool.checkedout, IDLE_SECONDS)

    received = {i: tab.seen for i, tab in enumerate(progress) if tab.drained}
    measured = {
        "soak_seconds": SOAK_SECONDS,
        "elapsed_s": round(elapsed, 1),
        "accepted_bids": len(placed),
        "reconnects": sum(tab.connections for tab in progress),
        "tabs_with_complete_history": sum(ids == placed for ids in received.values()),
        "failures": failures,
        "bid_api_p95_s": percentile(bid_seconds, 0.95) if bid_seconds else None,
        "bid_api_max_s": max(bid_seconds) if bid_seconds else None,
        "max_live_readers": max((s["live_readers"] for s in samples), default=None),
        "open_streams_after": after.open_streams,
        "pool_checked_out_after": after.pool_checked_out,
        "idle_wait_s": round(after.waited_s, 2),
        "pool_size": engine.pool.size(),
        "histories": history_summary(placed, progress),
        "samples": samples,
    }
    record_evidence("f3_soak", measured)
    assert not failures, failures
    assert not leftover, leftover
    assert delivery_problems(placed, received, TABS) == [], measured["histories"]
    assert measured["open_streams_after"] == 0, measured
    assert measured["pool_checked_out_after"] == 0, measured
    assert all(s["ring"] <= server.hub._ring.maxlen for s in samples)
    held = [s["pool_connections"] for s in samples]
    assert max(held) <= 5 + 10, held  # never past the pool's limit, whatever the tab count
    # One current reader per tab, plus one being replaced: never every reader ever opened.
    assert all(s["live_readers"] <= 2 * TABS for s in samples), measured["max_live_readers"]
    assert measured["bid_api_p95_s"] <= 0.5, measured


class SteppedClock:
    """A clock that moves only when the wait pauses, so a timeout needs no real time."""

    def __init__(self) -> None:
        self.now = 0.0

    def __call__(self) -> float:
        return self.now

    def pause(self, seconds: float) -> None:
        self.now += seconds


def counts(*values: int) -> Callable[[], int]:
    """Each call returns the next value; the last one repeats."""
    remaining = list(values)
    return lambda: remaining.pop(0) if len(remaining) > 1 else remaining[0]


def at_the_deadline(observed: IdleObservation) -> bool:
    """Taken once the timeout has passed, and no later than one more poll."""
    return IDLE_SECONDS <= observed.waited_s < IDLE_SECONDS + 2 * IDLE_POLL_SECONDS


@pytest.mark.nodb
def test_idle_wait_outlasts_a_connection_still_checked_out_after_the_last_stream():
    clock = SteppedClock()
    observed = wait_until_idle(counts(0), counts(1, 1, 1, 0), IDLE_SECONDS, clock, clock.pause)
    assert observed.idle
    assert observed.waited_s == pytest.approx(3 * IDLE_POLL_SECONDS)


@pytest.mark.nodb
def test_idle_wait_needs_zero_streams_and_zero_checkouts_in_the_same_observation():
    clock = SteppedClock()
    observed = wait_until_idle(
        counts(2, 1, 0, 0), counts(0, 0, 1, 0), IDLE_SECONDS, clock, clock.pause
    )
    assert observed == IdleObservation(0, 0, pytest.approx(3 * IDLE_POLL_SECONDS))


@pytest.mark.nodb
def test_idle_wait_reports_a_checkout_that_never_returns_at_the_deadline():
    clock = SteppedClock()
    observed = wait_until_idle(counts(0), counts(1), IDLE_SECONDS, clock, clock.pause)
    assert not observed.idle
    assert observed.pool_checked_out == 1
    assert at_the_deadline(observed)


@pytest.mark.nodb
def test_idle_wait_reports_a_stream_that_never_closes_at_the_deadline():
    clock = SteppedClock()
    observed = wait_until_idle(counts(1), counts(0), IDLE_SECONDS, clock, clock.pause)
    assert (observed.open_streams, observed.pool_checked_out) == (1, 0)
    assert at_the_deadline(observed)


class StubReader(SseReader):
    """A tab whose stream is scripted instead of read from a server."""

    def __init__(self, script: Callable[[StubReader], None]) -> None:
        super().__init__("http://127.0.0.1:9", name="stub")
        self._script = script
        self.release = threading.Event()

    def _run(self) -> None:
        try:
            self._script(self)
        finally:
            with self._changed:
                self._changed.notify_all()

    def emit(self, event: str, data: dict[str, Any], frame_id: str | None = None) -> None:
        with self._changed:
            self.frames.append(Frame(event, frame_id, data, time.time()))
            self._changed.notify_all()

    def fail(self, exc: BaseException) -> None:
        with self._changed:
            self.error = exc
            self._changed.notify_all()

    def close(self) -> None:
        self._stopping.set()
        self._thread.join(timeout=0.5)


def ready_then_wait_for_close(reader: StubReader) -> None:
    reader.emit("ready", {"cursor": "1"}, "1")
    reader._stopping.wait(5)


def hold_briefly(reader: SseReader) -> bool:
    return True


def release_then_wait(reader: StubReader) -> bool:
    reader.release.set()
    reader.wait_for(lambda frames: False, timeout=2)
    return True


@pytest.mark.nodb
def test_a_reader_thread_that_survives_close_fails_the_tab_at_once():
    def ignores_close(reader: StubReader) -> None:
        reader.emit("ready", {"cursor": "1"}, "1")
        reader.release.wait(10)

    reader = StubReader(ignores_close)
    progress = TabProgress()
    started = time.monotonic()
    try:
        with pytest.raises(TabFailure, match="survived close"):
            one_connection(reader, progress, hold_briefly)
        assert time.monotonic() - started < 2
        assert progress == TabProgress()
    finally:
        reader.release.set()
        reader._thread.join(5)


@pytest.mark.nodb
def test_an_error_that_wakes_the_ready_wait_is_a_failed_start():
    held = []
    reader = StubReader(lambda r: r.fail(OSError("refused")))
    with pytest.raises(TabFailure, match="before ready: OSError"):
        one_connection(reader, TabProgress(), lambda r: held.append(r) or True)
    assert not held
    assert not reader._thread.is_alive()


@pytest.mark.nodb
def test_a_stream_that_ends_without_ready_is_a_failed_start(monkeypatch):
    monkeypatch.setattr(sys.modules[__name__], "READY_SECONDS", 0.5)
    reader = StubReader(lambda r: None)
    with pytest.raises(TabFailure, match="no ready frame"):
        one_connection(reader, TabProgress(), hold_briefly)
    assert not reader._thread.is_alive()


@pytest.mark.nodb
def test_an_aborted_hold_still_closes_and_joins_the_reader():
    def aborted(reader: SseReader) -> bool:
        raise threading.BrokenBarrierError

    reader = StubReader(ready_then_wait_for_close)
    with pytest.raises(threading.BrokenBarrierError):
        one_connection(reader, TabProgress(), aborted)
    assert not reader._thread.is_alive()


@pytest.mark.nodb
def test_an_error_or_reset_after_ready_fails_without_counting_the_connection():
    def times_out(reader: StubReader) -> None:
        reader.emit("ready", {"cursor": "1"}, "1")
        reader.release.wait(5)
        reader.fail(TimeoutError("read timed out"))

    def resets(reader: StubReader) -> None:
        reader.emit("ready", {"cursor": "1"}, "1")
        reader.emit("reset", {"cursor": "1"}, "1")
        reader._stopping.wait(5)

    for script, reason in ((times_out, "stream error: TimeoutError"), (resets, "reset")):
        progress = TabProgress()
        reader = StubReader(script)
        with pytest.raises(TabFailure, match=reason):
            one_connection(reader, progress, release_then_wait)
        assert progress == TabProgress()
        assert not reader._thread.is_alive()


@pytest.mark.nodb
def test_a_completed_connection_keeps_only_cursor_bids_and_counters():
    def two_bids(reader: StubReader) -> None:
        reader.emit("ready", {"cursor": "1"}, "1")
        reader.emit("bid.accepted", {"bid_id": "a"}, "2")
        reader.emit("bid.accepted", {"bid_id": "b"}, "3")
        reader._stopping.wait(5)

    progress = TabProgress()
    reader = StubReader(two_bids)
    reader_ref = weakref.ref(reader)
    assert one_connection(reader, progress, lambda r: r.wait_for(lambda f: len(f) == 3)) is True
    frame_refs = [weakref.ref(f) for f in reader.frames]
    del reader
    gc.collect()
    assert reader_ref() is None
    assert all(ref() is None for ref in frame_refs)
    assert progress == TabProgress(resume="3", seen=["a", "b"], connections=1)


def test_readers_and_frames_are_collectible_after_reconnects(settings):
    """Real streams on a real server: after each reconnect, nothing the harness keeps
    reaches the finished reader or any frame it read."""
    with live_server(settings) as server:
        seller = signed_in_client(server.base_url, "Seller")
        listing_id = _live_via(server, seller, "2345678")
        bidders = [signed_in_client(server.base_url, name) for name in ("Dana", "Omer")]
        progress = TabProgress()
        placed: list[str] = []
        reader_refs: list[weakref.ref] = []
        frame_refs: list[weakref.ref] = []

        def bid_and_wait(reader: SseReader) -> bool:
            turn = len(placed)
            placed.append(_bid(bidders[turn % 2], listing_id, 50_000 + 500 * turn))
            reader.wait_for(lambda f: any(x.data.get("bid_id") == placed[-1] for x in f))
            reader_refs.append(weakref.ref(reader))
            frame_refs.extend(weakref.ref(f) for f in reader.frames)
            return len(placed) == 5

        try:
            while not one_connection(
                SseReader(server.base_url, last_event_id=progress.resume, name="collectible"),
                progress,
                bid_and_wait,
            ):
                pass
        finally:
            for client in (*bidders, seller):
                client.close()
        gc.collect()
        assert progress.seen == placed
        assert progress.connections == 5
        assert [ref() for ref in reader_refs] == [None] * 5
        assert len(frame_refs) >= 10
        assert all(ref() is None for ref in frame_refs)
