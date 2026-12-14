"""056 Demo A with Demo F, F3: searches stalled on the model hold no request session.

A search takes a session only for each database step, and its model calls run in threads
of the model gate's own. So with 30 searches stalled on the model and 30 more in line, a
burst of page loads, streams and bids still finds every session and worker thread it needs.
A search cancelled while it waits or while its model call runs gives back its slot, its
session and its thread. Providers are mocked; Postgres is real.
"""

from __future__ import annotations

import time
from collections import Counter
from concurrent.futures import ThreadPoolExecutor
from dataclasses import replace

import anyio
import anyio.to_thread
import httpx
import pytest
from find_testkit import FakeFindAgent
from listing.agent_client import AgentClient
from listing.db import request_session_slots, run_with_session
from listing.find import WATCH_REQUEST_TEXT
from listing.models import Bid, FindRequest
from listing.settings import Settings
from live_testkit import SseReader, live_server, signed_in_client
from sqlalchemy import Engine, func, select, text
from sqlalchemy.orm import Session
from starlette.requests import Request
from test_guest_quota import StalledFilters, forwarded
from test_live_events import _bid, _live_via
from test_request_pool import (
    BROWSE_PATHS,
    SIGNED_IN_PATHS,
    add_live_listings,
    wait_for_full_pool,
)

FIND_PATH = "/api/v1/listings/find"
SEARCH_TEXT = "family car"
# A word only a watch carries, so the stored rows can be checked for it (056I).
WATCH_TEXT = "family car quiet-cedar"
PLATE = "1234567"
RUNNING = 30
WAITING = 30
REFUSED = 5
SEARCHES = RUNNING + WAITING + REFUSED
FIXTURE_LISTINGS = 200
BURST = 90
STREAMS = 5
BIDS = 20
REQUEST_TIMEOUT_SECONDS = 15.0
LOCK_HOLD_SECONDS = 1.0
# Long enough that the line is still full when the burst ends; the burst is what is tested.
QUEUE_WAIT_SECONDS = 20.0


def purpose_of(index: int) -> str:
    return "watch" if index % 4 == 3 else "search"


def find_body(index: int) -> dict[str, str]:
    purpose = purpose_of(index)
    return {"text": WATCH_TEXT if purpose == "watch" else SEARCH_TEXT, "purpose": purpose}


def guest_address(index: int) -> str:
    return f"10.3.{index}.1"


def stalled_agent(stall: StalledFilters) -> AgentClient:
    return AgentClient("http://agent.test", 5, transport=httpx.MockTransport(stall))


def wait_until(condition, timeout: float) -> bool:
    deadline = time.monotonic() + timeout
    while not condition() and time.monotonic() < deadline:
        time.sleep(0.02)
    return condition()


def find_request_rows(engine: Engine) -> list[tuple[str, str]]:
    with Session(engine) as db:
        return [tuple(row) for row in db.execute(select(FindRequest.text, FindRequest.status))]


def test_stalled_searches_leave_sessions_to_page_loads_streams_and_bids(
    settings: Settings, engine: Engine
) -> None:
    """A3 with F3, on a real server: 30 searches stalled on the model and 30 in line hold no
    connection. Meanwhile 90 page loads arrive behind a table lock that fills the pool,
    five streams open and 20 bids are placed: every one completes within the bound. After
    the model recovers, the searches in line run, the five over the line were refused, and
    no connection, slot or watch word is left behind."""
    add_live_listings(engine, FIXTURE_LISTINGS)
    with live_server(replace(settings, model_queue_wait_seconds=QUEUE_WAIT_SECONDS)) as server:
        seller = signed_in_client(server.base_url, "Seller")
        listing_id = _live_via(server, seller, PLATE)
        bidders = [signed_in_client(server.base_url, name) for name in ("Dana", "Omer")]
        cookies = dict(bidders[0].cookies)
        stall = StalledFilters(FakeFindAgent())
        server.app.state.agent_client = stalled_agent(stall)
        gate = server.app.state.model_gate
        pool = server.app.state.engine.pool

        def find(index: int) -> int:
            with httpx.Client(base_url=server.base_url, timeout=60) as client:
                response = client.post(
                    FIND_PATH, json=find_body(index), headers=forwarded(guest_address(index))
                )
            return response.status_code

        def get(index: int) -> int:
            signed_in = index % 3 == 2
            paths = SIGNED_IN_PATHS if signed_in else BROWSE_PATHS
            with httpx.Client(
                base_url=server.base_url,
                timeout=REQUEST_TIMEOUT_SECONDS,
                cookies=cookies if signed_in else None,
            ) as client:
                try:
                    return client.get(paths[index % len(paths)]).status_code
                except httpx.TimeoutException:
                    return 0

        def place_bids() -> list[str]:
            for bidder in bidders:  # the same bound as the page loads they queue with
                bidder.timeout = httpx.Timeout(REQUEST_TIMEOUT_SECONDS)
            return [_bid(bidders[i % 2], listing_id, 50_000 + 500 * i) for i in range(BIDS)]

        readers: list[SseReader] = []  # only started readers, so each can be closed
        try:
            with ThreadPoolExecutor(SEARCHES + BURST + 1) as executor:
                searches = [executor.submit(find, index) for index in range(SEARCHES)]
                assert wait_until(lambda: gate.load() == (RUNNING, WAITING), timeout=15)
                assert wait_until(lambda: sum(f.done() for f in searches) == REFUSED, 15)
                assert pool.checkedout() == 0  # nothing in line or stalled holds one

                burst_started = time.monotonic()
                with engine.connect() as lock:
                    lock.execute(text("LOCK TABLE listing.listings IN ACCESS EXCLUSIVE MODE"))
                    page_loads = [executor.submit(get, i) for i in range(BURST)]
                    bids = executor.submit(place_bids)
                    for i in range(STREAMS):
                        readers.append(SseReader(server.base_url, name=f"tab-{i}").start())
                    wait_for_full_pool(server.app.state.engine, timeout=5)
                    time.sleep(LOCK_HOLD_SECONDS)
                    lock.rollback()
                statuses = Counter(f.result() for f in page_loads)
                placed = bids.result(timeout=REQUEST_TIMEOUT_SECONDS)
                burst_seconds = time.monotonic() - burst_started
                streamed = [
                    reader.wait_for(
                        lambda frames: any(f.event == "heartbeat" for f in frames), timeout=5
                    )
                    for reader in readers
                ]
                still_stalled = gate.load()
                stall.release.set()
                outcomes = Counter(f.result() for f in searches)
        finally:
            stall.release.set()
            for reader in readers:
                reader.close()
            for client in (seller, *bidders):
                client.close()

        assert statuses == {200: BURST}
        assert burst_seconds < REQUEST_TIMEOUT_SECONDS
        assert len(placed) == BIDS
        assert len(streamed) == STREAMS and all(streamed)
        assert all(reader.error is None for reader in readers)
        assert still_stalled == (RUNNING, WAITING)  # the burst ran while the line was full
        assert outcomes == {200: RUNNING + WAITING, 503: REFUSED}
        assert stall.started == RUNNING + WAITING  # one model call each, no retries
        assert wait_until(lambda: pool.checkedout() == 0, timeout=5)
        assert gate.load() == (0, 0)

    with Session(engine) as db:
        assert db.scalar(select(func.count()).select_from(Bid)) == BIDS
    rows = find_request_rows(engine)
    watches = sum(purpose_of(index) == "watch" for index in range(SEARCHES))
    assert Counter(status for _, status in rows) == {"ok": RUNNING + WAITING, "failed": REFUSED}
    assert sum(stored == WATCH_REQUEST_TEXT for stored, _ in rows) == watches
    assert not any("quiet-cedar" in stored for stored, _ in rows)


def test_cancelled_searches_give_back_their_slots_sessions_and_threads(app, engine: Engine) -> None:
    """Thirty searches stalled in their model call and five in line are cancelled, as a
    dropped connection or shutdown would. The five leave the line at once; the thirty keep
    their slots only until their model call returns, never more than the gate allows, and
    then run no further database step. No request ever holds a connection or a shared
    worker thread while it waits on the model."""
    stall = StalledFilters(FakeFindAgent())
    original_agent = app.state.agent_client
    app.state.agent_client = stalled_agent(stall)
    gate = app.state.model_gate
    waiting = 5

    async def scenario() -> dict[str, object]:
        seen: dict[str, object] = {}
        shared_threads = anyio.to_thread.current_default_thread_limiter()
        transport = httpx.ASGITransport(app=app)
        async with httpx.AsyncClient(transport=transport, base_url="http://test") as client:

            async def find(index: int) -> None:
                await client.post(
                    FIND_PATH, json=find_body(index), headers=forwarded(guest_address(index))
                )

            async with anyio.create_task_group() as searches:
                for index in range(RUNNING + waiting):
                    searches.start_soon(find, index)
                with anyio.fail_after(15):
                    while gate.load() != (RUNNING, waiting) or stall.started < RUNNING:
                        await anyio.sleep(0.02)
                seen["stalled_checked_out"] = engine.pool.checkedout()
                seen["stalled_shared_threads"] = shared_threads.borrowed_tokens
                searches.cancel_scope.cancel()
                with anyio.CancelScope(shield=True):
                    await anyio.sleep(0.2)
                    seen["after_cancel"] = gate.load()
                    stall.release.set()
        return seen

    try:
        seen = anyio.run(scenario)
    finally:
        stall.release.set()
        app.state.agent_client = original_agent

    assert seen["stalled_checked_out"] == 0
    assert seen["stalled_shared_threads"] == 0
    assert seen["after_cancel"] == (RUNNING, 0)
    assert gate.load() == (0, 0)
    assert engine.pool.checkedout() == 0
    assert stall.started == RUNNING
    rows = find_request_rows(engine)
    assert Counter(status for _, status in rows) == {"failed": RUNNING + waiting}
    assert not any("quiet-cedar" in stored for stored, _ in rows)


def test_a_failed_database_step_closes_its_session_and_frees_its_slot(app, engine: Engine) -> None:
    request = Request({"type": "http", "app": app, "headers": []})

    def fail_after_a_query(db: Session) -> None:
        db.execute(text("SELECT 1"))
        raise RuntimeError("step failed")

    async def slots_before_and_after() -> tuple[int, int]:
        slots = request_session_slots()
        before = slots.value
        with pytest.raises(RuntimeError, match="step failed"):
            await run_with_session(request, fail_after_a_query)
        return before, slots.value

    before, after = anyio.run(slots_before_and_after)
    assert after == before
    assert engine.pool.checkedout() == 0
