"""A bound on requests doing slow model work at once (056 Demo A).

Searches wait here, without a thread or a database connection, so a stalled model cannot
take the threads that bids, plate lookups and browsing run on. At most `concurrency`
requests run; at most `queue_limit` more wait, each for at most `wait_seconds` (with a
`queue_limit` of 0 nobody waits). Anything beyond that is refused at once, and the caller
answers a retryable 503.

Counters are guarded by a thread lock rather than an asyncio primitive, because test
clients run one event loop each against the same app.
"""

from __future__ import annotations

import asyncio
import logging
import math
import threading
import time
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager

log = logging.getLogger("listing.model_gate")

POLL_SECONDS = 0.02


class ModelBusy(Exception):
    """No slot came free in time, or the waiting line was full."""


class ModelGate:
    def __init__(self, concurrency: int, queue_limit: int, wait_seconds: float) -> None:
        self.concurrency = concurrency
        self.queue_limit = queue_limit
        self.wait_seconds = wait_seconds
        self._lock = threading.Lock()
        self._running = 0
        self._waiting = 0

    def _try_take(self, deadline: float = math.inf) -> bool:
        """Take a free slot, unless the deadline has passed: a waiter whose sleep ended
        late must not start model work after its caller's answer budget is spent."""
        with self._lock:
            if time.monotonic() < deadline and self._running < self.concurrency:
                self._running += 1
                return True
            return False

    async def _wait_for_slot(self) -> None:
        with self._lock:
            if self._waiting >= self.queue_limit:
                log.warning("model gate full", extra={"waiting": self._waiting})
                raise ModelBusy
            self._waiting += 1
        try:
            deadline = time.monotonic() + self.wait_seconds
            while (time_left := deadline - time.monotonic()) > 0:
                await asyncio.sleep(min(POLL_SECONDS, time_left))
                if self._try_take(deadline):
                    return
            log.warning("model gate wait expired", extra={"waited_s": self.wait_seconds})
            raise ModelBusy
        finally:
            with self._lock:
                self._waiting -= 1

    @asynccontextmanager
    async def slot(self) -> AsyncIterator[None]:
        if not self._try_take():
            await self._wait_for_slot()
        try:
            yield
        finally:
            with self._lock:
                self._running -= 1

    def load(self) -> tuple[int, int]:
        """(running, waiting), for tests and logs."""
        with self._lock:
            return self._running, self._waiting
