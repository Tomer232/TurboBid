"""056 Demo F, F3: a burst of page loads must not stall listing-service.

Every sync dependency, sync handler and response validation takes a worker thread from one
limited pool. Before the fix, 80 simultaneous home page reads left every worker thread
waiting for a database connection while the requests holding the connections waited for a
thread, so nothing moved until the 30 s pool timeout and half the burst failed with 500.

These tests run a real uvicorn server on real Postgres. The burst arrives while a table lock
holds the first queries, as a slow disk or a bid's row lock would, so it is certain to
fill the pool before anything returns. Each request has a bounded timeout well under the
pool timeout, so a regression fails in seconds instead of hanging.
"""

from __future__ import annotations

import time
import uuid
from concurrent.futures import ThreadPoolExecutor
from datetime import UTC, datetime, timedelta

import anyio
import httpx
from listing.db import POOL_CAPACITY, request_session_slots
from listing.models import Listing, User
from listing.settings import Settings
from listing_testkit import vehicle_row
from live_testkit import SseReader, live_server, signed_in_client
from sqlalchemy import Engine, insert, text

FIXTURE_LISTINGS = 200
BURST = 90
STREAMS = 5
REQUEST_TIMEOUT_SECONDS = 15.0
LOCK_HOLD_SECONDS = 1.0
BROWSE_PATHS = [
    "/api/v1/listings?status=live",
    "/api/v1/listings?status=live&sort=ending&page=2&page_size=20",
    "/api/v1/listings?status=live&sort=rank&page=5&page_size=20",
]
SIGNED_IN_PATHS = ["/api/v1/users/me/listings", "/api/v1/users/me/bids"]


def add_live_listings(engine: Engine, count: int) -> None:
    """Made-up live cars written straight to the table: browse volume only."""
    seller_id = uuid.uuid4()
    now = datetime.now(UTC)
    with engine.begin() as conn:
        conn.execute(
            insert(User).values(
                id=seller_id,
                email=f"pool-{seller_id.hex[:8]}@example.com",
                display_name="Fixture seller",
                password_hash="x",
            )
        )
        conn.execute(
            insert(Listing),
            [
                {
                    "id": uuid.uuid4(),
                    "seller_id": seller_id,
                    "plate": f"7{i:06d}",
                    "car": {k: str(v) for k, v in vehicle_row(f"7{i:06d}").items()},
                    "car_make": "טויוטה יפן",
                    "car_model": "COROLLA",
                    "car_year": 2019,
                    "mileage": 50_000 + i,
                    "title_he": f"רכב {i}",
                    "title_en": f"Car {i}",
                    "starting_price": 40_000 + 100 * i,
                    "duration": "24h",
                    "status": "live",
                    "ends_at": now + timedelta(days=6, minutes=i),
                    "created_at": now,
                    "updated_at": now,
                }
                for i in range(count)
            ],
        )


def wait_for_full_pool(engine: Engine, timeout: float) -> None:
    deadline = time.monotonic() + timeout
    while engine.pool.checkedout() < POOL_CAPACITY and time.monotonic() < deadline:
        time.sleep(0.02)


def test_request_sessions_leave_a_thread_for_every_pooled_connection() -> None:
    async def slots_and_threads() -> tuple[int, int]:
        threads = int(anyio.to_thread.current_default_thread_limiter().total_tokens)
        return int(request_session_slots().value), threads

    slots, threads = anyio.run(slots_and_threads)
    assert slots == threads - POOL_CAPACITY
    assert slots >= 1


def test_simultaneous_page_loads_and_streams_all_complete(
    settings: Settings, engine: Engine
) -> None:
    """F3: anonymous browse (rank, ending, later pages) and signed-in reads, whose session
    dependency checks out a connection before the handler runs, all at once with streams
    opening. Every request answers 200 within the bound, every stream reaches ready and a
    heartbeat, and the pool is back to zero checked out connections afterwards."""
    add_live_listings(engine, FIXTURE_LISTINGS)
    with live_server(settings) as server:
        buyer = signed_in_client(server.base_url, "Buyer")
        cookies = dict(buyer.cookies)
        buyer.close()

        def get(index: int) -> tuple[int, float]:
            signed_in = index % 3 == 2
            paths = SIGNED_IN_PATHS if signed_in else BROWSE_PATHS
            started = time.monotonic()
            with httpx.Client(
                base_url=server.base_url,
                timeout=REQUEST_TIMEOUT_SECONDS,
                cookies=cookies if signed_in else None,
            ) as client:
                try:
                    status = client.get(paths[index % len(paths)]).status_code
                except httpx.TimeoutException:
                    status = 0
            return status, time.monotonic() - started

        readers = [SseReader(server.base_url, name=f"tab-{i}") for i in range(STREAMS)]
        with ThreadPoolExecutor(max_workers=BURST) as burst:
            with engine.connect() as lock:
                lock.execute(text("LOCK TABLE listing.listings IN ACCESS EXCLUSIVE MODE"))
                futures = [burst.submit(get, i) for i in range(BURST)]
                for reader in readers:
                    reader.start()
                wait_for_full_pool(server.app.state.engine, timeout=5)
                time.sleep(LOCK_HOLD_SECONDS)
                lock.rollback()
            results = [f.result() for f in futures]
        try:
            statuses = [status for status, _ in results]
            assert statuses.count(200) == BURST, sorted(set(statuses))
            assert max(seconds for _, seconds in results) < REQUEST_TIMEOUT_SECONDS
            for reader in readers:
                assert reader.wait_for(
                    lambda frames: any(f.event == "heartbeat" for f in frames), timeout=5
                ), (reader.name, reader.error)
                assert reader.error is None
        finally:
            for reader in readers:
                reader.close()

        pool = server.app.state.engine.pool
        deadline = time.monotonic() + 5
        while pool.checkedout() and time.monotonic() < deadline:
            time.sleep(0.05)
        assert pool.checkedout() == 0
