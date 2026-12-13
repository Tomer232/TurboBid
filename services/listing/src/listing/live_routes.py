"""The public live feed routes (056 Demo F, ADR 015): one Server-Sent Events stream per
visible tab, and the recent publications a late arrival reads once.

Neither route reads a session or a guest cookie, and both answer the same bytes to everyone,
so nothing in them is account-specific. Responses are `no-store`: no proxy or browser keeps
a copy of event data for someone else.
"""

from __future__ import annotations

import asyncio
import json
from collections.abc import AsyncIterator, Callable
from datetime import datetime, timedelta
from functools import partial
from typing import Annotated, Any

from fastapi import APIRouter, Header, Query, Request, Response
from fastapi.responses import StreamingResponse
from sqlalchemy import select
from sqlalchemy.orm import Session, sessionmaker
from tb_common.errors import ProblemError
from tb_common.openapi import errors

from listing.auth import DB
from listing.clock import Clock
from listing.live_feed import (
    REPLAY_PAGE_SIZE,
    FeedEvent,
    FeedMarks,
    LiveHub,
    cursor_text,
    feed_event,
    parse_cursor,
    read_after,
    read_marks,
    replayable,
)
from listing.models import Listing, ListingStatus, PublicEvent, PublicEventType
from listing.schemas import (
    AuctionClosedEvent,
    BidAcceptedEvent,
    ListingLiveEvent,
    LiveControlEvent,
    LivePublicationsOut,
)

router = APIRouter(tags=["live"])

HEARTBEAT_SECONDS = 15.0  # ADR 015: at most 15 s apart, so a client can call 35 s dead
RETRY_MILLISECONDS = 3000
RECENT_WINDOW = timedelta(minutes=30)
NO_STORE = {"Cache-Control": "no-store"}
STREAM_HEADERS = {**NO_STORE, "X-Accel-Buffering": "no"}
Cursor = Annotated[str | None, Query(max_length=32)]
# Unbounded here: the stream answers any cursor it never issued, however long, with `reset`.
StreamCursor = Annotated[str | None, Query()]


def _frame(event: str, cursor: str, data: dict[str, Any]) -> bytes:
    payload = json.dumps(data, ensure_ascii=False, separators=(",", ":"))
    return f"id: {cursor}\nevent: {event}\ndata: {payload}\n\n".encode()


def _event_frame(event: FeedEvent) -> bytes:
    return _frame(event.event_type, event.data["cursor"], event.data)


def _control_frame(event: str, position: int, now: datetime) -> bytes:
    cursor = cursor_text(position)
    return _frame(event, cursor, {"cursor": cursor, "server_time": now.isoformat()})


class FeedStream:
    """One open stream: replay from the requested cursor, then tail the hub. `position` is
    the cursor of the last frame sent, so it is where a reconnect resumes."""

    def __init__(
        self,
        hub: LiveHub,
        sessions: sessionmaker[Session],
        clock: Callable[[], datetime],
        heartbeat_seconds: float,
    ) -> None:
        self._hub = hub
        self._sessions = sessions
        self._clock = clock
        self._heartbeat_seconds = heartbeat_seconds
        self.position = 0

    async def frames(self, requested: str | None) -> AsyncIterator[bytes]:
        """Counted in when the first frame is produced, so a request dropped before the
        response started never holds a slot; counted out however the stream ends."""
        self._hub.open_stream()
        try:
            yield f"retry: {RETRY_MILLISECONDS}\n\n".encode()
            self.position = await self._read(lambda db: read_marks(db).high_water)
            if requested is not None:
                async for frame in self._catch_up(parse_cursor(requested)):
                    yield frame
            yield _control_frame("ready", self.position, self._clock())
            while True:
                events = await self._hub.events_after(self.position, self._heartbeat_seconds)
                if events is None:  # a slow reader: the ring moved past it
                    async for frame in self._catch_up(self.position):
                        yield frame
                elif not events:
                    yield _control_frame("heartbeat", self.position, self._clock())
                for event in events or ():
                    yield _event_frame(event)
                    self.position = event.position
        finally:
            self._hub.close_stream()

    async def _catch_up(self, start: int | None) -> AsyncIterator[bytes]:
        """Stored events after `start` in pages, oldest first, through the high-water mark
        read with the first page. Once drained the stream stands at that mark, even when
        its last positions hold no row: a repeated change takes a position without writing
        one, and deleting a listing deletes its events. A position that cannot be replayed,
        or that retention passes during the replay, gives one `reset` instead."""
        after, through = start, None
        while True:
            through, marks, page = await self._read(
                partial(self._page, after=after, through=through)
            )
            if not replayable(after, marks):
                self.position = marks.high_water
                yield _control_frame("reset", marks.high_water, self._clock())
                return
            for event in page:
                self.position = after = event.position
                yield _event_frame(event)
            if len(page) < REPLAY_PAGE_SIZE:
                self.position = through
                return

    @staticmethod
    def _page(
        db: Session, after: int | None, through: int | None
    ) -> tuple[int, FeedMarks, list[FeedEvent]]:
        """The replay bound, the marks and the next page. The marks are read again after
        the page, so a prune that removed part of it shows as a cursor no longer
        replayable rather than as a silent gap."""
        marks = read_marks(db)
        through = marks.high_water if through is None else through
        if not replayable(after, marks):
            return through, marks, []
        page = read_after(db, after, through, REPLAY_PAGE_SIZE)
        return through, read_marks(db), page

    async def _read(self, read: Callable[[Session], Any]) -> Any:
        def run() -> Any:
            with self._sessions() as db:
                return read(db)

        return await asyncio.to_thread(run)


def _example(model: type, **values: Any) -> dict[str, Any]:
    return model.model_validate(values).model_dump(mode="json")


_COMMON = {
    "listing_id": "6f1c2d4e-8a3b-4c5d-9e7f-0a1b2c3d4e5f",
    "committed_at": "2026-12-16T09:30:00+00:00",
}
_EXAMPLES = {
    "listing.live": _example(
        ListingLiveEvent,
        cursor="41",
        type="listing.live",
        **_COMMON,
        revision=1,
        title={"he": "אאודי Q3 2024", "en": "Audi Q3 2024"},
        cover={
            "id": "0b7e6a9c-2f1d-4e3b-8a5c-6d7e8f9a0b1c",
            "url": "/api/v1/listings/6f1c2d4e-8a3b-4c5d-9e7f-0a1b2c3d4e5f/photos/"
            "0b7e6a9c-2f1d-4e3b-8a5c-6d7e8f9a0b1c",
        },
        opening_price=150000,
        ends_at="2026-12-17T09:30:00+00:00",
        match={
            "version": 1,
            "body_type": "suv",
            "make_code": "audi",
            "model_family_code": "Q3",
            "year": 2024,
            "fuel": "petrol",
            "also_matches_fuel": None,
            "gearbox": "automatic",
            "seats": 5,
        },
    ),
    "bid.accepted": _example(
        BidAcceptedEvent,
        cursor="42",
        type="bid.accepted",
        **_COMMON,
        bid_id="9d8c7b6a-5f4e-4d3c-8b2a-1f0e9d8c7b6a",
        price=150500,
        minimum_bid=151000,
        bid_count=1,
        ends_at="2026-12-17T09:30:00+00:00",
        accepted_at="2026-12-16T09:30:00+00:00",
        bidder_display_name="Dana",
    ),
    "auction.closed": _example(
        AuctionClosedEvent,
        cursor="43",
        type="auction.closed",
        **_COMMON,
        final_price=150500,
        bid_count=1,
        ends_at="2026-12-17T09:30:00+00:00",
        outcome="sold",
    ),
    "ready, reset, heartbeat": _example(
        LiveControlEvent, cursor="43", server_time="2026-12-16T09:30:05+00:00"
    ),
}
_STREAM_DESCRIPTION = (
    "Server-Sent Events. Every event has `id:` (its cursor) and `event:` (its type). It opens "
    "with `retry: 3000`. Without a cursor the stream starts at the high-water mark with "
    "`ready` and replays nothing. With `Last-Event-ID` (preferred) or `after`, it replays "
    "every retained change after that cursor in commit order, then sends `ready`. A cursor "
    "that is malformed, older than retention (at least 30 minutes) or never issued gives "
    "`reset` instead of a replay: reload canonical data once and carry on. `heartbeat` "
    "follows any 15 s without an event. Event data is the JSON object of the matching schema."
)
_STREAM_RESPONSES: dict[int | str, dict[str, Any]] = {
    200: {
        "description": _STREAM_DESCRIPTION,
        "content": {
            "text/event-stream": {
                "schema": {"type": "string"},
                "examples": {name: {"value": value} for name, value in _EXAMPLES.items()},
            }
        },
    },
    **errors((503, "too_many_streams")),
}


@router.get(
    "/live/events",
    response_class=StreamingResponse,
    responses=_STREAM_RESPONSES,
    openapi_extra={
        "x-event-schemas": {
            "listing.live": ListingLiveEvent.model_json_schema(),
            "bid.accepted": BidAcceptedEvent.model_json_schema(),
            "auction.closed": AuctionClosedEvent.model_json_schema(),
            "ready, reset, heartbeat": LiveControlEvent.model_json_schema(),
        }
    },
)
async def live_events(
    request: Request,
    after: StreamCursor = None,
    last_event_id: Annotated[str | None, Header()] = None,
) -> StreamingResponse:
    """LIVE-1, NEW-1: committed public changes, in commit order, for one visible tab."""
    hub: LiveHub = request.app.state.live_hub
    if not hub.has_room:
        raise ProblemError(
            503,
            "too_many_streams",
            "Too many live streams are open. Retry shortly or poll the listing.",
            headers={"Retry-After": "5"},
        )
    stream = FeedStream(
        hub,
        request.app.state.sessionmaker,
        lambda: request.app.state.clock(),
        request.app.state.live_heartbeat_seconds,
    )
    return StreamingResponse(
        stream.frames(last_event_id if last_event_id is not None else after),
        media_type="text/event-stream",
        headers=STREAM_HEADERS,
    )


@router.get(
    "/live/publications",
    response_model=LivePublicationsOut,
    responses=errors((422, "validation_error")),
)
def recent_publications(
    db: DB,
    clock: Clock,
    response: Response,
    since: Cursor = None,
    page_token: Cursor = None,
    limit: Annotated[int, Query(ge=1, le=50)] = 20,
) -> LivePublicationsOut:
    """NEW-3: first publications from the last 30 minutes whose listing is still live,
    newest first. `since` keeps only newer ones; `page_token` walks older ones and never
    moves `cursor`, which is always the stream's high-water mark."""
    response.headers.update(NO_STORE)
    marks = read_marks(db)
    now = clock()
    after = parse_cursor(since)
    reset = since is not None and not replayable(after, marks)
    before = parse_cursor(page_token)
    if page_token is not None and before is None:
        raise ProblemError(
            422,
            "validation_error",
            "Invalid page token.",
            errors=[{"field": "page_token", "message": "Use a next_page_token as given."}],
        )
    query = (
        select(PublicEvent)
        .join(Listing, Listing.id == PublicEvent.listing_id)
        .where(
            PublicEvent.event_type == PublicEventType.listing_live.value,
            PublicEvent.position <= marks.high_water,
            PublicEvent.committed_at >= now - RECENT_WINDOW,
            Listing.status == ListingStatus.live.value,
            Listing.ends_at > now,
        )
    )
    if after is not None and not reset:
        query = query.where(PublicEvent.position > after)
    if before is not None:
        query = query.where(PublicEvent.position < before)
    rows = db.scalars(query.order_by(PublicEvent.position.desc()).limit(limit + 1)).all()
    page = rows[:limit]
    return LivePublicationsOut(
        items=[ListingLiveEvent.model_validate(feed_event(row).data) for row in page],
        cursor=cursor_text(marks.high_water),
        next_page_token=cursor_text(page[-1].position) if len(rows) > limit else None,
        reset=reset,
        server_time=now,
    )
