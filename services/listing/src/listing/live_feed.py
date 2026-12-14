"""Reading the committed public change feed (056 Demo F, ADR 015 "Replay").

`public_events` is read in two ways. A newly connected or reconnecting stream replays from
the table itself, in short pages, from its cursor up to the high-water mark. After that it
tails `LiveHub`: one task per process that polls the table for new positions and keeps the
most recent events in a bounded ring that every stream reads from, so thirty open streams
cost one small query per poll, not thirty. A stream that falls behind the ring (a slow
reader) reads the gap from the table again. No database connection is held between reads,
and no stream owns a queue.

Retention. The hub deletes events older than `RETENTION` (at least the 30 minutes ADR 015
requires) and records the highest deleted position as `pruned_through`. A cursor below that
mark, malformed, or beyond the high-water mark can no longer be replayed: the stream sends
`reset` and the client reloads its canonical data once.
"""

from __future__ import annotations

import asyncio
import logging
import re
import threading
from collections import deque
from collections.abc import Callable
from contextlib import suppress
from dataclasses import dataclass
from datetime import datetime, timedelta
from typing import Any

from sqlalchemy import delete, func, select, update
from sqlalchemy.orm import Session, sessionmaker

from listing.models import PublicEvent, PublicEventCursor

log = logging.getLogger("listing.live_feed")

RETENTION = timedelta(minutes=60)
REPLAY_PAGE_SIZE = 200
RING_SIZE = 1024
POLL_SECONDS = 0.1
PRUNE_INTERVAL_SECONDS = 5 * 60
MAX_STREAMS = 300
_CURSOR = re.compile(r"[0-9]{1,18}")


@dataclass(frozen=True)
class FeedEvent:
    """One public event as the stream and the recent list send it."""

    position: int
    event_type: str
    data: dict[str, Any]


@dataclass(frozen=True)
class FeedMarks:
    """The newest position written and the newest position retention has deleted."""

    high_water: int
    pruned_through: int


def cursor_text(position: int) -> str:
    return str(position)


def parse_cursor(value: str | None) -> int | None:
    """A cursor this service issued, or None for anything else."""
    if value is None or not _CURSOR.fullmatch(value):
        return None
    return int(value)


def replayable(position: int | None, marks: FeedMarks) -> bool:
    """Every event after `position` is still stored, and `position` was really issued."""
    return position is not None and marks.pruned_through <= position <= marks.high_water


def feed_event(row: PublicEvent) -> FeedEvent:
    data = {
        "cursor": cursor_text(row.position),
        "type": row.event_type,
        "listing_id": str(row.listing_id),
        "committed_at": row.committed_at.isoformat(),
        **row.payload,
    }
    return FeedEvent(row.position, row.event_type, data)


def read_marks(db: Session) -> FeedMarks:
    row = db.get(PublicEventCursor, 1, populate_existing=True)
    assert row is not None, "migration 0035 creates the cursor row"
    return FeedMarks(row.position, row.pruned_through)


def read_after(db: Session, after: int, through: int | None, limit: int) -> list[FeedEvent]:
    """Events after `after` (and up to `through`, when given), oldest first."""
    query = select(PublicEvent).where(PublicEvent.position > after)
    if through is not None:
        query = query.where(PublicEvent.position <= through)
    rows = db.scalars(query.order_by(PublicEvent.position).limit(limit))
    return [feed_event(row) for row in rows]


def prune_expired(db: Session, now: datetime) -> int:
    """Delete every event at or below the newest one older than `RETENTION`."""
    cutoff = db.scalar(
        select(func.max(PublicEvent.position)).where(PublicEvent.committed_at < now - RETENTION)
    )
    if cutoff is None:
        return 0
    deleted = db.execute(
        delete(PublicEvent)
        .where(PublicEvent.position <= cutoff)
        .execution_options(synchronize_session=False)
    ).rowcount
    db.execute(
        update(PublicEventCursor)
        .where(PublicEventCursor.id == 1)
        .values(pruned_through=func.greatest(PublicEventCursor.pruned_through, cutoff))
    )
    return deleted


class LiveHub:
    """The process's one reader of new public events, and its count of open streams.

    It polls only while a stream is open; with none open it only prunes. Every coroutine
    that waits on it runs on the event loop that started it.
    """

    def __init__(
        self,
        sessions: sessionmaker[Session],
        clock: Callable[[], datetime],
        *,
        poll_seconds: float = POLL_SECONDS,
        ring_size: int = RING_SIZE,
        max_streams: int = MAX_STREAMS,
        prune_interval_seconds: float = PRUNE_INTERVAL_SECONDS,
    ) -> None:
        self._sessions = sessions
        self._clock = clock
        self._poll_seconds = poll_seconds
        self._ring: deque[FeedEvent] = deque(maxlen=ring_size)
        self._max_streams = max_streams
        self._prune_interval_seconds = prune_interval_seconds
        self._high_water = 0
        self._floor = 0  # the ring holds every event in (floor, high_water]
        self._streams = 0
        self._stopping = threading.Event()
        self._changed: asyncio.Condition | None = None
        self._stream_opened: asyncio.Event | None = None
        self._task: asyncio.Task[None] | None = None

    @property
    def open_streams(self) -> int:
        return self._streams

    def start(self) -> None:
        self._changed = asyncio.Condition()
        self._stream_opened = asyncio.Event()
        self._task = asyncio.create_task(self._run())

    async def stop(self) -> None:
        self._stopping.set()
        if self._stream_opened is not None:
            self._stream_opened.set()
        if self._task is not None:
            await self._task

    @property
    def has_room(self) -> bool:
        """Whether one more stream fits under the cap. Streams that are accepted in the same
        instant can pass it by a few; the cap bounds load, it is not a quota."""
        return self._streams < self._max_streams

    def open_stream(self) -> None:
        self._streams += 1
        if self._stream_opened is not None:
            self._stream_opened.set()

    def close_stream(self) -> None:
        self._streams -= 1

    async def events_after(self, position: int, timeout: float) -> list[FeedEvent] | None:
        """Ring events after `position`, waiting up to `timeout` for one to arrive.

        [] means nothing new in time. None means the ring no longer reaches back to
        `position`, so the caller reads the gap from the table.
        """
        assert self._changed is not None
        async with self._changed:
            with suppress(TimeoutError):
                await asyncio.wait_for(
                    self._changed.wait_for(lambda: self._high_water > position), timeout
                )
            if position < self._floor:
                return None
            return [event for event in self._ring if event.position > position]

    async def _run(self) -> None:
        assert self._stream_opened is not None
        last_prune = float("-inf")
        loop = asyncio.get_running_loop()
        synced = False
        while not self._stopping.is_set():
            if loop.time() - last_prune >= self._prune_interval_seconds:
                await self._guarded(self._prune)
                last_prune = loop.time()
                # stop() may have come during the prune; its wake would be cleared below.
                if self._stopping.is_set():
                    break
            if self._streams == 0:
                synced = False
                self._stream_opened.clear()
                with suppress(TimeoutError):
                    await asyncio.wait_for(self._stream_opened.wait(), self._prune_interval_seconds)
                continue
            if not synced:
                synced = await self._guarded(self._resync)
            else:
                await self._guarded(self._poll)
            await asyncio.sleep(self._poll_seconds)

    async def _guarded(self, step: Callable[[], Any]) -> bool:
        try:
            await step()
        except Exception as exc:  # noqa: BLE001 - the next poll retries; streams keep waiting
            # The type only: a database message could quote a payload.
            log.error("live feed read failed", extra={"error": type(exc).__name__})
            return False
        return True

    async def _resync(self) -> None:
        """Start reading at the current high-water mark; streams replay older events from
        the table themselves."""
        marks = await asyncio.to_thread(self._read, read_marks)
        assert self._changed is not None
        async with self._changed:
            self._ring.clear()
            self._high_water = self._floor = marks.high_water
            self._changed.notify_all()

    async def _poll(self) -> None:
        after = self._high_water
        events = await asyncio.to_thread(
            self._read, lambda db: read_after(db, after, None, REPLAY_PAGE_SIZE)
        )
        if not events:
            return
        assert self._changed is not None
        async with self._changed:
            for event in events:
                if len(self._ring) == self._ring.maxlen:
                    self._floor = self._ring[0].position
                self._ring.append(event)
            self._high_water = events[-1].position
            self._changed.notify_all()

    async def _prune(self) -> None:
        def prune() -> int:
            with self._sessions.begin() as db:
                return prune_expired(db, self._clock())

        deleted = await asyncio.to_thread(prune)
        if deleted:
            log.info("live feed pruned", extra={"deleted": deleted})

    def _read(self, read: Callable[[Session], Any]) -> Any:
        with self._sessions() as db:
            return read(db)
