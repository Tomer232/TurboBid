"""056 Demo F integration corrections 1 and 2: a replay always finishes, and never skips.

A position can be issued without a stored row: a repeated logical change advances the
counter and writes nothing, and deleting a listing deletes its events. A replay must still
end at the high-water mark it read, so the stream says `ready` there, heartbeats while idle
and delivers the next event once, without reading the table in a loop. A prune that lands
in the middle of a replay gives one `reset`, never a silent gap.

Each test drives `FeedStream` and a real `LiveHub` on one event loop against real Postgres,
so frames and table reads can be counted exactly.
"""

from __future__ import annotations

import asyncio
import json
import uuid
from collections.abc import Awaitable, Callable, Iterator
from contextlib import suppress
from dataclasses import dataclass
from datetime import timedelta
from typing import Any

import pytest
from listing import live_routes
from listing.listing_deletion import delete_listing_rows
from listing.live_feed import LiveHub, prune_expired, read_marks
from listing.live_routes import FeedStream
from listing.models import PublicEvent, PublicEventType
from listing.public_events import record_public_event
from listing_testkit import make_live, sign_up
from live_testkit import PUBLICATIONS_PATH, SseReader, live_server
from sqlalchemy import Engine, event, select, update
from sqlalchemy.orm import Session, sessionmaker

HEARTBEAT_SECONDS = 0.2
POLL_SECONDS = 0.05
IDLE_SECONDS = 1.0
# The hub polls about IDLE_SECONDS / POLL_SECONDS times while idle; a stream reading the
# table in a loop would add thousands.
IDLE_READ_LIMIT = int(IDLE_SECONDS / POLL_SECONDS) + 10


@dataclass(frozen=True)
class Frame:
    event: str
    position: int
    data: dict[str, Any]


class Tab:
    """One stream read on the test's event loop."""

    def __init__(self, hub: LiveHub, engine: Engine, clock: Any, cursor: str | None) -> None:
        self.frames: list[Frame] = []
        stream = FeedStream(hub, sessionmaker(engine), clock, HEARTBEAT_SECONDS)
        self._task = asyncio.create_task(self._read(stream, cursor))

    async def _read(self, stream: FeedStream, cursor: str | None) -> None:
        async for chunk in stream.frames(cursor):
            for block in chunk.decode().split("\n\n"):
                fields = dict(line.split(": ", 1) for line in block.splitlines() if ": " in line)
                if "event" in fields:
                    self.frames.append(
                        Frame(fields["event"], int(fields["id"]), json.loads(fields["data"]))
                    )

    async def until(self, done: Callable[[list[Frame]], bool], timeout: float = 5.0) -> None:
        deadline = asyncio.get_running_loop().time() + timeout
        while not done(self.frames):
            if self._task.done():
                self._task.result()
            assert asyncio.get_running_loop().time() < deadline, self.frames
            await asyncio.sleep(0.01)

    def domain(self) -> list[Frame]:
        return [f for f in self.frames if f.event not in ("ready", "reset", "heartbeat")]

    def count(self, name: str) -> int:
        return sum(1 for f in self.frames if f.event == name)

    async def close(self) -> None:
        self._task.cancel()
        with suppress(asyncio.CancelledError):
            await self._task


class ReadCounter:
    """Statements that touch the feed tables, from any thread."""

    def __init__(self, engine: Engine) -> None:
        self.count = 0
        self._engine = engine

    def __call__(self, conn: Any, cursor: Any, statement: str, *args: Any) -> None:
        if "public_event" in statement:
            self.count += 1

    def __enter__(self) -> ReadCounter:
        event.listen(self._engine, "before_cursor_execute", self)
        return self

    def __exit__(self, *exc: object) -> None:
        event.remove(self._engine, "before_cursor_execute", self)


def run_hub(
    engine: Engine,
    clock: Any,
    scenario: Callable[[LiveHub], Awaitable[None]],
    **hub_options: Any,
) -> None:
    async def main() -> None:
        hub = LiveHub(
            sessionmaker(engine),
            clock,
            poll_seconds=POLL_SECONDS,
            prune_interval_seconds=3600,
            **hub_options,
        )
        hub.start()
        try:
            await scenario(hub)
        finally:
            await hub.stop()
        assert hub.open_streams == 0

    asyncio.run(main())


def write_bids(engine: Engine, listing_id: str, clock: Any, count: int) -> list[int]:
    """`count` committed bid events, one transaction each; their positions."""
    positions = []
    for _ in range(count):
        source = uuid.uuid4()
        with Session(engine) as db:
            record_public_event(
                db,
                PublicEventType.bid_accepted,
                uuid.UUID(listing_id),
                source,
                {"bid_id": str(source)},
                clock(),
            )
            db.commit()
            positions.append(
                db.scalar(select(PublicEvent.position).where(PublicEvent.source_id == source))
            )
    return positions


def repeat_last_change(engine: Engine, clock: Any) -> None:
    """A duplicate delivery of the newest change: the counter moves, no row is written."""
    with Session(engine) as db:
        last = db.scalars(select(PublicEvent).order_by(PublicEvent.position.desc())).first()
        record_public_event(
            db,
            PublicEventType(last.event_type),
            last.listing_id,
            last.source_id,
            last.payload,
            clock(),
        )
        db.commit()


def marks(engine: Engine) -> Any:
    with Session(engine) as db:
        return read_marks(db)


def assert_no_regression(tab: Tab) -> None:
    positions = [f.position for f in tab.frames]
    assert positions == sorted(positions), positions


async def assert_idle_then_one_more(
    tab: Tab, hub_engine: Engine, listing_id: str, clock: Any, ready_at: int
) -> None:
    """Ready at `ready_at`, heartbeats with few reads while idle, then one later event once."""
    await tab.until(lambda f: any(x.event == "ready" for x in f))
    ready = next(f for f in tab.frames if f.event == "ready")
    assert ready.position == ready_at
    beats = tab.count("heartbeat")
    with ReadCounter(hub_engine) as reads:
        await asyncio.sleep(IDLE_SECONDS)
    assert reads.count <= IDLE_READ_LIMIT, reads.count
    assert tab.count("heartbeat") >= beats + 2
    assert all(f.position == ready_at for f in tab.frames if f.event == "heartbeat")

    seen = len(tab.domain())
    (later,) = await asyncio.to_thread(write_bids, hub_engine, listing_id, clock, 1)
    await tab.until(lambda f: len(tab.domain()) > seen)
    await asyncio.sleep(HEARTBEAT_SECONDS * 3)
    assert [f.position for f in tab.domain()[seen:]] == [later]
    assert tab.count("reset") == 0
    assert_no_regression(tab)


@pytest.fixture
def live_listing(client, add_vehicle, clock, no_listing_limit) -> Iterator[str]:
    add_vehicle("3100001")
    sign_up(client)
    yield make_live(client, "3100001")["id"]


# ---------- an issued position with no row at the end of the replay ----------


@pytest.mark.parametrize("warm", [False, True], ids=["fresh-hub", "reconnect"])
def test_replay_ends_at_high_water_after_a_duplicate_write(engine, clock, live_listing, warm):
    """The reproduction: one retained event, then a counter-only write. The stream used to
    say `ready` one short of the high-water mark and then read an empty page forever."""
    start = marks(engine).high_water

    async def scenario(hub: LiveHub) -> None:
        early = Tab(hub, engine, clock, None) if warm else None
        if early:
            await early.until(lambda f: any(x.event == "ready" for x in f))
        (stored,) = await asyncio.to_thread(write_bids, engine, live_listing, clock, 1)
        await asyncio.to_thread(repeat_last_change, engine, clock)
        high_water = marks(engine).high_water
        assert high_water == stored + 1
        if early:
            await early.until(lambda f: any(x.position == stored for x in early.domain()))
            await early.close()

        tab = Tab(hub, engine, clock, str(start))
        try:
            await tab.until(lambda f: any(x.event == "ready" for x in f))
            assert [f.position for f in tab.domain()] == [stored]
            await assert_idle_then_one_more(tab, engine, live_listing, clock, high_water)
        finally:
            await tab.close()

    run_hub(engine, clock, scenario)


def test_replay_ends_at_high_water_after_the_last_event_is_deleted(
    engine, clock, client, add_vehicle, live_listing
):
    """Deleting a listing deletes its events; when that was the newest, the replay still
    ends at the high-water mark."""
    start = marks(engine).high_water
    (kept,) = write_bids(engine, live_listing, clock, 1)
    add_vehicle("3100002")
    doomed = make_live(client, "3100002")["id"]
    with Session(engine) as db:
        delete_listing_rows(db, uuid.UUID(doomed))
        db.commit()
    high_water = marks(engine).high_water
    assert high_water > kept

    async def scenario(hub: LiveHub) -> None:
        tab = Tab(hub, engine, clock, str(start))
        try:
            await tab.until(lambda f: any(x.event == "ready" for x in f))
            assert [f.position for f in tab.domain()] == [kept]
            await assert_idle_then_one_more(tab, engine, live_listing, clock, high_water)
        finally:
            await tab.close()

    run_hub(engine, clock, scenario)


def test_slow_reader_catching_up_past_an_empty_suffix_keeps_heartbeats(engine, clock, live_listing):
    """A burst moves the two-event ring past the open stream, which then reads the gap from
    the table: every event once, in order, then quiet heartbeats at the high-water mark."""

    async def scenario(hub: LiveHub) -> None:
        tab = Tab(hub, engine, clock, None)
        try:
            await tab.until(lambda f: any(x.event == "ready" for x in f))
            burst = await asyncio.to_thread(write_bids, engine, live_listing, clock, 6)
            await asyncio.to_thread(repeat_last_change, engine, clock)
            await tab.until(lambda f: len(tab.domain()) >= 6)
            assert [f.position for f in tab.domain()] == burst
            beats = tab.count("heartbeat")
            with ReadCounter(engine) as reads:
                await asyncio.sleep(IDLE_SECONDS)
            assert reads.count <= IDLE_READ_LIMIT, reads.count
            assert tab.count("heartbeat") >= beats + 2
            assert_no_regression(tab)
        finally:
            await tab.close()

    run_hub(engine, clock, scenario, ring_size=2)


# ---------- pages ----------


@pytest.mark.parametrize("empty_suffix", [False, True], ids=["exact", "exact-then-gap"])
def test_replay_of_an_exact_multiple_of_the_page_size(
    engine, clock, live_listing, monkeypatch, empty_suffix
):
    monkeypatch.setattr(live_routes, "REPLAY_PAGE_SIZE", 2)
    start = marks(engine).high_water
    stored = write_bids(engine, live_listing, clock, 4)
    if empty_suffix:
        repeat_last_change(engine, clock)
    high_water = marks(engine).high_water

    async def scenario(hub: LiveHub) -> None:
        with ReadCounter(engine) as reads:
            tab = Tab(hub, engine, clock, str(start))
            await tab.until(lambda f: any(x.event == "ready" for x in f))
        try:
            assert [f.position for f in tab.domain()] == stored
            # Three pages (2, 2, empty) and the marks read with each, plus a few hub polls.
            assert reads.count <= 20, reads.count
            await assert_idle_then_one_more(tab, engine, live_listing, clock, high_water)
        finally:
            await tab.close()

    run_hub(engine, clock, scenario)


def test_a_prune_between_replay_pages_gives_one_reset_not_a_gap(
    engine, clock, live_listing, monkeypatch
):
    """Retention deletes the next page's events while the stream is between pages. The
    stream must not send the events after the deleted ones as if nothing were missing."""
    monkeypatch.setattr(live_routes, "REPLAY_PAGE_SIZE", 2)
    start = marks(engine).high_water
    stored = write_bids(engine, live_listing, clock, 6)
    original = live_routes.read_after
    calls = [0]

    def prune_before_second_page(db: Session, *args: Any, **kwargs: Any) -> Any:
        calls[0] += 1
        if calls[0] == 2:
            with Session(engine) as other:
                aged = PublicEvent.committed_at - timedelta(hours=2)
                other.execute(
                    update(PublicEvent)
                    .where(PublicEvent.position <= stored[3])
                    .values(committed_at=aged)
                )
                prune_expired(other, clock())
                other.commit()
        return original(db, *args, **kwargs)

    monkeypatch.setattr(live_routes, "read_after", prune_before_second_page)

    async def scenario(hub: LiveHub) -> None:
        tab = Tab(hub, engine, clock, str(start))
        try:
            await tab.until(lambda f: any(x.event == "ready" for x in f))
            assert [f.position for f in tab.domain()] == stored[:2]
            assert [f.event for f in tab.frames if f.event in ("reset", "ready")] == [
                "reset",
                "ready",
            ]
            high_water = marks(engine).high_water
            assert tab.frames[-1].position == high_water
            assert_no_regression(tab)
        finally:
            await tab.close()

    run_hub(engine, clock, scenario)


# ---------- cursors that were never issued ----------


@pytest.mark.parametrize(
    ("where", "cursor"),
    [
        ("query", "{high_water}\n"),
        ("query", "1" * 19),
        ("query", "1" * 40),
        ("header", "1" * 40),
    ],
    ids=["trailing-newline", "nineteen-digits", "overlong-query", "overlong-header"],
)
def test_malformed_stream_cursors_reset_once(settings, engine, live_listing, where, cursor):
    """A newline after a real position, or more digits than any position, is not a cursor
    this service issued, so the stream resets instead of replaying or refusing."""
    cursor = cursor.format(high_water=marks(engine).high_water)
    with live_server(settings) as server:
        kwargs = {"after": cursor} if where == "query" else {"last_event_id": cursor}
        reader = SseReader(server.base_url, **kwargs).start()
        try:
            assert reader.wait_for(lambda f: any(x.event == "ready" for x in f)), (
                reader.status,
                reader.error,
            )
            assert reader.status == 200
            assert [f.event for f in reader.frames] == ["reset", "ready"]
        finally:
            reader.close()


def test_recent_list_keeps_page_token_validation_and_resets_a_malformed_since(
    client, engine, live_listing
):
    issued = str(marks(engine).high_water)
    for token in (issued + "\n", "1" * 19, "1" * 40, "x"):
        resp = client.get(PUBLICATIONS_PATH, params={"page_token": token})
        assert resp.status_code == 422, token
    body = client.get(PUBLICATIONS_PATH, params={"since": issued + "\n"}).json()
    assert body["reset"] is True
    assert len(body["items"]) == 1
