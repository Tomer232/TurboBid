"""Every 30 s, two safety nets:

- C-5: close every listing that listing-service reports as due, for a schedule that was never
  created or never fired (NF-10).
- NF-8 (spec 016 SK-2): fail every listing listing-service reports as stuck in `checking`, with
  `check_timeout`, so a check that died never leaves the seller waiting.
"""

from __future__ import annotations

import logging
import threading

from tb_common.request_id import new_request_id, reset_request_id, set_request_id

from worker.checks import fail_timed_out_check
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
        """Close due listings, then fail stuck checks. A failure on one listing never stops
        the others, and a failure in one half never stops the other."""
        token = set_request_id(new_request_id())
        try:
            counts = {**self._close_due_listings(), **self._fail_stuck_checks()}
            if counts["due"] or counts["stuck"]:
                log.info("sweep finished", extra=counts)
            return counts
        finally:
            reset_request_id(token)

    def _close_due_listings(self) -> dict[str, int]:
        """Twice is harmless: close is idempotent (spec 002 B-10.a)."""
        counts = {"due": 0, "closed": 0, "failed": 0}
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
        return counts

    def _fail_stuck_checks(self) -> dict[str, int]:
        """Twice is harmless: see fail_timed_out_check."""
        counts = {"stuck": 0, "timed_out": 0, "timeout_failed": 0}
        try:
            stuck = self._listing.stuck_checking_ids()
        except Exception:
            log.exception("sweep could not list stuck checks")
            return counts
        counts["stuck"] = len(stuck)
        for listing_id in stuck:
            if self._stop.is_set():
                break
            try:
                if fail_timed_out_check(listing_id, self._listing):
                    counts["timed_out"] += 1
            except Exception:
                counts["timeout_failed"] += 1
                log.exception("sweep could not time out a check", extra={"listing_id": listing_id})
        return counts
