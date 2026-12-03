"""Event handlers and the registry that maps `event_type` to them (W-2).

Adding a handler (specs 006, 009): write one function `(message, deps) -> None` whose
docstring says why running it twice is harmless (NF-6.a), and add one entry to HANDLERS.
Return normally to have the message deleted; raise to have it redelivered (W-3).
"""

from __future__ import annotations

import logging
from collections.abc import Callable, Mapping
from dataclasses import dataclass, field
from datetime import datetime, timedelta

from worker.agent_client import AgentClient
from worker.checks import (
    recheck_added_document,
    recheck_removed_document,
    reevaluate_live_listings,
    run_checks,
)
from worker.listing_client import CloseOutcome, ListingClient, UnexpectedResponse
from worker.messages import Message
from worker.scheduling import AuctionCloseScheduler
from worker.timeutil import ceil_to_second, parse_utc, utcnow
from worker.visibility import EXTEND_EVERY_SECONDS, keep_visible

log = logging.getLogger("worker.handlers")

# When listing-service says "not due" for an end the worker's clock already sees as past
# (clock skew between processes), try again after this long rather than at once.
NOT_DUE_RETRY = timedelta(seconds=15)


@dataclass
class Deps:
    """What handlers may use. Built once in main, replaced by fakes in tests."""

    listing: ListingClient
    scheduler: AuctionCloseScheduler
    agent: AgentClient
    clock: Callable[[], datetime] = field(default=utcnow)
    visibility_every_seconds: float = EXTEND_EVERY_SECONDS


Handler = Callable[[Message, Deps], None]


class InvalidPayload(ValueError):
    """The payload lacks a field the handler needs. Raised so the message is redelivered
    and ends in the dead-letter queue instead of disappearing (NF-7)."""


def _payload_id(message: Message, name: str) -> str:
    value = message.payload.get(name)
    if not isinstance(value, str) or not value:
        raise InvalidPayload(f"payload.{name} is missing")
    return value


def _listing_id(message: Message) -> str:
    return _payload_id(message, "listing_id")


def handle_listing_live(message: Message, deps: Deps) -> None:
    """C-1 to C-3: schedule the close at `ends_at`, or send it now if `ends_at` has passed.

    Twice is harmless: the schedule name is derived from the listing id and `ends_at`, so a
    second create hits ConflictException, which counts as success (C-2). When `ends_at` has
    passed, a second `auction.close` message is sent; closing is idempotent (B-10).
    """
    listing_id = _listing_id(message)
    raw = message.payload.get("ends_at")
    if not isinstance(raw, str):
        raise InvalidPayload("payload.ends_at is missing")
    ends_at = parse_utc(raw)
    if ends_at <= deps.clock():
        deps.scheduler.send_close_now(listing_id, message.request_id)
        return
    deps.scheduler.schedule_close(listing_id, ends_at, message.request_id)


def handle_auction_close(message: Message, deps: Deps) -> None:
    """C-4: ask listing-service to close the auction.

    Twice is harmless: the close route is idempotent (spec 002 B-10.a): a second call on a
    closed listing returns 200 and changes nothing. A second `not_due` reschedule reuses
    the same schedule name and counts as success.
    """
    listing_id = _listing_id(message)
    result = deps.listing.close_listing(listing_id)
    if result.outcome is CloseOutcome.CLOSED:
        log.info("auction closed", extra={"listing_id": listing_id})
        return
    if result.outcome is CloseOutcome.NOT_DUE:
        if result.ends_at is None:
            raise UnexpectedResponse("409 not_due without ends_at")
        at = result.ends_at
        now = deps.clock()
        if ceil_to_second(at) <= now:
            at = now + NOT_DUE_RETRY
        log.info(
            "auction not due; rescheduling",
            extra={"listing_id": listing_id, "ends_at": result.ends_at.isoformat()},
        )
        deps.scheduler.schedule_close(listing_id, at, message.request_id)
        return
    # 404 listing_not_found or 409 invalid_transition: retrying cannot help.
    log.warning(
        "auction close not possible; dropping",
        extra={"listing_id": listing_id, "code": str(result.outcome)},
    )


def handle_listing_created(message: Message, deps: Deps) -> None:
    """Spec 006c O-1 to O-9: read the listing's documents, evaluate, and end the listing
    `live` or `check_failed`.

    Twice is harmless (O-16): a second run finds the listing no longer `checking` and stops.
    If the first run died midway, documents it read are no longer `uploaded` and are not
    read again, and storing a reading, evaluating and storing the card are safe to repeat.
    """
    listing_id = _listing_id(message)
    with keep_visible(message, deps.visibility_every_seconds):
        run_checks(listing_id, deps.listing, deps.agent)


def handle_document_added(message: Message, deps: Deps) -> None:
    """Spec 006c O-10 to O-13 (D-14): read a document added to a live listing, then refresh
    its badges. The listing stays `live`.

    Twice is harmless (O-16): the document is read only while it is still `uploaded`;
    storing a reading, evaluating and storing the card are safe to repeat.
    """
    listing_id = _listing_id(message)
    document_id = _payload_id(message, "document_id")
    with keep_visible(message, deps.visibility_every_seconds):
        recheck_added_document(listing_id, document_id, deps.listing, deps.agent)


def handle_document_removed(message: Message, deps: Deps) -> None:
    """Spec 006c O-10 to O-13 (D-15): drop a removed document's chunks, then refresh the
    live listing's badges.

    Twice is harmless (O-16): deleting chunks that are already gone succeeds (spec 004
    R-2.e), and evaluating and storing the card are safe to repeat.
    """
    listing_id = _listing_id(message)
    document_id = _payload_id(message, "document_id")
    with keep_visible(message, deps.visibility_every_seconds):
        recheck_removed_document(listing_id, document_id, deps.listing, deps.agent)


def handle_badges_reevaluate(message: Message, deps: Deps) -> None:
    """Spec 006c O-14 (C-17): re-evaluate every live listing once a night, so documents past
    their expiry lose their green.

    Twice is harmless (O-16): evaluating and storing a card are safe to repeat, and give the
    same result for the same facts and date.
    """
    with keep_visible(message, deps.visibility_every_seconds):
        reevaluate_live_listings(deps.listing, deps.agent)


def _placeholder(message: Message, deps: Deps) -> None:
    """P-1: log the event and return. Spec 009 replaces these.

    Twice is harmless: it only writes a log line.
    """
    log.info(
        "event received; no handler work yet",
        extra={
            "event_type": message.event_type,
            "listing_id": message.payload.get("listing_id"),
            "event_id": message.payload.get("event_id"),
        },
    )


HANDLERS: Mapping[str, Handler] = {
    "listing.live": handle_listing_live,
    "auction.close": handle_auction_close,
    "listing.created": handle_listing_created,
    "document.added": handle_document_added,
    "document.removed": handle_document_removed,
    "badges.reevaluate": handle_badges_reevaluate,
    "bid.placed": _placeholder,
    "auction.closed": _placeholder,
}
