"""A short memory of repeat find searches (spec 015 FA-1, FB-4; NF-13).

The same words typed again within ten minutes reuse the filter parse and the card query's
vector instead of calling Bedrock twice more. Only successful, validated results are kept;
the listings, their cards and every ranking are still read fresh on each request.
"""

from __future__ import annotations

import threading
import time
from collections import OrderedDict
from collections.abc import Callable, Hashable

MAX_ENTRIES = 256
TIME_TO_LIVE_SECONDS = 600.0


def query_key(text: str) -> str:
    """The query with its whitespace collapsed, so "family  car " and "family car" match."""
    return " ".join(text.split())


class ExpiringCache[V]:
    """At most `max_entries` values, each kept `time_to_live_seconds` after it was stored;
    the least recently used goes first when it is full. Request threads share one, so every
    access holds the lock."""

    def __init__(
        self,
        max_entries: int = MAX_ENTRIES,
        time_to_live_seconds: float = TIME_TO_LIVE_SECONDS,
        clock: Callable[[], float] = time.monotonic,
    ) -> None:
        self._max_entries = max_entries
        self._time_to_live = time_to_live_seconds
        self._clock = clock
        self._entries: OrderedDict[Hashable, tuple[float, V]] = OrderedDict()
        self._lock = threading.Lock()

    def get(self, key: Hashable) -> V | None:
        with self._lock:
            entry = self._entries.get(key)
            if entry is None:
                return None
            stored_at, value = entry
            if self._clock() - stored_at >= self._time_to_live:
                del self._entries[key]
                return None
            self._entries.move_to_end(key)
            return value

    def put(self, key: Hashable, value: V) -> None:
        with self._lock:
            self._entries[key] = (self._clock(), value)
            self._entries.move_to_end(key)
            while len(self._entries) > self._max_entries:
                self._entries.popitem(last=False)

    def clear(self) -> None:
        with self._lock:
            self._entries.clear()

    def __len__(self) -> int:
        with self._lock:
            return len(self._entries)
