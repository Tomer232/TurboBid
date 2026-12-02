"""C-5: every 30 s, close every listing that listing-service reports as due. The safety
net for a schedule that was never created or never fired (NF-10)."""

from __future__ import annotations

import logging
import threading

from tb_common.request_id import new_request_id, reset_request_id, set_request_id

from worker.listing_client import CloseOutcome, ListingClient

log = logging.getLogger("worker.sweeper")


class Sweeper:
    def __init__(self, listing: ListingClient, interval_seconds: float = 30) -> None:
        self._listing = listing
        self._interval = interval_seconds
        self._stop = threading.Event()

    def stop(self) -> None:
        self._stop.set()

    def run(self) -> None:
        """Sweep at once, then every interval, until stop()."""
        while not self._stop.is_set():
            self.sweep_once()
            self._stop.wait(self._interval)

    def sweep_once(self) -> dict[str, int]:
        """Close each due listing. A failure on one listing never stops the others.

        Twice is harmless: close is idempotent (spec 002 B-10.a).
        """
        token = set_request_id(new_request_id())
        counts = {"due": 0, "closed": 0, "failed": 0}
        try:
            try:
                due = self._listing.due_listing_ids()
            except Exception:
                log.exception("sweep could not list due listings")
                return counts
            counts["due"] = len(due)
            for listing_id in due:
                if self._stop.is_set():
                    break
                try:
                    result = self._listing.close_listing(listing_id)
                except Exception:
                    counts["failed"] += 1
                    log.exception("sweep could not close listing", extra={"listing_id": listing_id})
                    continue
                if result.outcome is CloseOutcome.CLOSED:
                    counts["closed"] += 1
                else:
                    log.warning(
                        "sweep close not done",
                        extra={"listing_id": listing_id, "code": str(result.outcome)},
                    )
            if counts["due"]:
                log.info("sweep finished", extra=counts)
            return counts
        finally:
            reset_request_id(token)
