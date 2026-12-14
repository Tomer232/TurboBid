"""Event handlers and the registry that maps `event_type` to them (W-2).

Adding a handler (specs 006, 009): write one function `(message, deps) -> None` whose
docstring says why running it twice is harmless (NF-6.a), and add it to HANDLER_LISTS.
An event type can have several handlers; they run in order (spec 009 NB-1). Return
normally to have the message deleted; raise to have it redelivered (W-3).
"""

from __future__ import annotations

import logging
import time
import uuid
from collections.abc import Callable, Mapping, Sequence
from dataclasses import dataclass, field
from datetime import datetime, timedelta

from worker.agent_client import AgentClient
from worker.checks import (
    recheck_added_document,
    recheck_photos,
    recheck_removed_document,
    reevaluate_live_listings,
    refresh_after_seller_answer,
    review_gallery_revision,
    run_checks,
    run_live_document_check,
)
from worker.email_topic import EmailTopic
from worker.listing_client import (
    CloseOutcome,
    ListingClient,
    LiveDocumentCheck,
    ModelKey,
    UnexpectedResponse,
)
from worker.messages import InvalidPayload, Message, payload_id
from worker.notifications import (
    handle_user_created,
    notify_auction_closed,
    notify_bid_received,
    notify_check_failed,
    notify_listing_changed,
    notify_listing_live,
    notify_outbid,
    notify_question_answered,
    notify_question_for_seller,
)
from worker.scheduling import AuctionCloseScheduler
from worker.service_client import ServiceUnavailable
from worker.timeutil import ceil_to_second, parse_utc, utcnow
from worker.visibility import EXTEND_EVERY_SECONDS, keep_visible

log = logging.getLogger("worker.handlers")

# When listing-service says "not due" for an end the worker's clock already sees as past
# (clock skew between processes), try again after this long rather than at once.
NOT_DUE_RETRY = timedelta(seconds=15)
CLOSED = "closed"
# 056 J2: listing-service settles a multi-select for at most 2 s; never wait longer.
MAX_GALLERY_SETTLE = timedelta(seconds=2)


@dataclass
class Deps:
    """What handlers may use. Built once in main, replaced by fakes in tests."""

    listing: ListingClient
    scheduler: AuctionCloseScheduler
    agent: AgentClient
    email: EmailTopic
    clock: Callable[[], datetime] = field(default=utcnow)
    visibility_every_seconds: float = EXTEND_EVERY_SECONDS
    sleep: Callable[[float], None] = field(default=time.sleep)


Handler = Callable[[Message, Deps], None]


def _listing_id(message: Message) -> str:
    return payload_id(message, "listing_id")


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
        # 043 RT-2: nobody asks questions on a closed listing, so its text has no use.
        deps.agent.delete_listing_text(listing_id)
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
    A message of an earlier submission stops at its first write (spec 017 CA-5).
    """
    listing_id = _listing_id(message)
    check_attempt = message.payload.get("check_attempt")  # absent before spec 017 (CA-6)
    if check_attempt is not None and not isinstance(check_attempt, int):
        raise InvalidPayload("payload.check_attempt is not a number")
    with keep_visible(message, deps.visibility_every_seconds):
        run_checks(listing_id, check_attempt, deps.listing, deps.agent)


def handle_document_added(message: Message, deps: Deps) -> None:
    """D-14: read a new or rechecked live document once per accepted attempt.

    Twice is harmless: listing-service fences the active execution and returns the accepted
    revision for a completed attempt. Legacy uploads are read only while still uploaded.
    """
    listing_id = _listing_id(message)
    document_id = payload_id(message, "document_id")
    attempt = message.payload.get("document_check_attempt")
    with keep_visible(message, deps.visibility_every_seconds):
        if attempt is None and message.event_type == "document.added":
            recheck_added_document(listing_id, document_id, deps.listing, deps.agent)
            return
        if type(attempt) is not int or attempt <= 0:
            raise InvalidPayload("payload.document_check_attempt must be a positive integer")
        check = LiveDocumentCheck(listing_id, document_id, attempt, str(uuid.uuid4()))
        run_live_document_check(check, deps.listing, deps.agent)


def handle_document_removed(message: Message, deps: Deps) -> None:
    """Spec 006c O-10 to O-13 (D-15): drop a removed document's chunks, then refresh the
    live listing's badges.

    Twice is harmless (O-16): deleting chunks that are already gone succeeds (spec 004
    R-2.e), and evaluating and storing the card are safe to repeat.
    """
    listing_id = _listing_id(message)
    document_id = payload_id(message, "document_id")
    with keep_visible(message, deps.visibility_every_seconds):
        recheck_removed_document(listing_id, document_id, deps.listing, deps.agent)


def handle_transcription_requested(message: Message, deps: Deps) -> None:
    """Spec 043 TX-1: transcribe one read document, as its own job after the check, so the
    check, the badges and NF-12 never wait for it. A failed transcription changes no fact,
    badge or document status.

    Twice is harmless: transcribing again replaces the document's text and transcript
    chunks in one transaction (TX-5). A document no longer read, or a closed listing, is
    skipped: a closed listing keeps no text (RT-2).
    """
    listing_id = _listing_id(message)
    document_id = payload_id(message, "document_id")
    listing = deps.listing.get_listing(listing_id)
    if listing is None or listing.status == CLOSED:
        log.info("listing closed or gone; no transcription", extra={"listing_id": listing_id})
        return
    document = next(
        (d for d in deps.listing.list_documents(listing_id) if d.id == document_id), None
    )
    if document is None or document.status != "read" or document.document_type is None:
        log.info("document not read; no transcription", extra={"document_id": document_id})
        return
    with keep_visible(message, deps.visibility_every_seconds):
        result = deps.agent.transcribe_document(listing, document)
    log.info(
        "document transcribed",
        extra={
            "listing_id": listing_id,
            "document_id": document_id,
            "pages": result.get("pages"),
            "chunks": result.get("chunks"),
            "input_tokens": result.get("input_tokens"),
            "output_tokens": result.get("output_tokens"),
        },
    )


def handle_photos_changed(message: Message, deps: Deps) -> None:
    """Queue processing reviews the current photos. Twice is harmless because matching
    evidence is reused.
    """
    with keep_visible(message, deps.visibility_every_seconds):
        recheck_photos(_listing_id(message), deps.listing, deps.agent)


def handle_gallery_review_requested(message: Message, deps: Deps) -> None:
    """056 J2: wait for the upload batch to settle, then review that gallery revision once.

    Twice is harmless: listing-service makes no model call for a revision that is decided,
    being reviewed, or recently failed, and answers a replaced revision `gallery_changed`.
    """
    listing_id = _listing_id(message)
    revision = message.payload.get("revision")
    if not isinstance(revision, str) or not revision:
        raise InvalidPayload("payload.revision is missing")
    raw = message.payload.get("not_before")
    if raw is not None:
        if not isinstance(raw, str):
            raise InvalidPayload("payload.not_before is not a time")
        wait = min(parse_utc(raw) - deps.clock(), MAX_GALLERY_SETTLE)
        if wait.total_seconds() > 0:
            deps.sleep(wait.total_seconds())
    with keep_visible(message, deps.visibility_every_seconds):
        review_gallery_revision(listing_id, revision, deps.listing)


def handle_badge_actions_changed(message: Message, deps: Deps) -> None:
    """Spec 051c: a seller's answer on a live listing is evaluated once. Twice is harmless:
    the second delivery finds a later revision and does nothing."""
    revision = message.payload.get("evaluation_revision")
    if not isinstance(revision, int) or isinstance(revision, bool):
        raise InvalidPayload("evaluation_revision is missing or not a number")
    with keep_visible(message, deps.visibility_every_seconds):
        refresh_after_seller_answer(_listing_id(message), revision, deps.listing, deps.agent)


def handle_history_changed(message: Message, deps: Deps) -> None:
    """051b: twice is harmless because both deliveries evaluate the current revision
    without importing events, extracting documents or embedding a card."""
    listing_id = _listing_id(message)
    listing = deps.listing.get_listing(listing_id)
    if listing is not None and listing.status == "live":
        deps.listing.evaluate(listing_id)


def handle_badges_reevaluate(message: Message, deps: Deps) -> None:
    """Spec 006c O-14 (C-17): re-evaluate every live listing once a night, so documents past
    their expiry lose their green.

    Twice is harmless (O-16): evaluating and storing a card are safe to repeat, and give the
    same result for the same facts and date.
    """
    with keep_visible(message, deps.visibility_every_seconds):
        reevaluate_live_listings(deps.listing, deps.agent)


def store_model_stats_chunk(message: Message, deps: Deps) -> None:
    """Spec 016 MS-3 (G-13.b): store the statistics chunk of a newly live listing's model, so
    the assistant can quote it. Never changes a listing.

    Twice is harmless: agent-service re-embeds a chunk only when its text changed (NF-6).
    """
    listing_id = _listing_id(message)
    listing = deps.listing.get_listing(listing_id)
    if listing is None or listing.model_key is None:
        log.info("listing has no model key; no statistics chunk", extra={"listing_id": listing_id})
        return
    deps.agent.store_model_stats(listing.model_key)
    log.info("model statistics chunk stored", extra={"listing_id": listing_id})


def refresh_model_stats_chunks(message: Message, deps: Deps) -> None:
    """Spec 016 MS-3 (G-13.d): after the nightly re-evaluation, re-render every model
    statistics chunk from the latest registry statistics. Spec 060: the live listings' model
    keys go with it, so a model whose figures were withheld for a while gets its chunk back
    once it qualifies again, without another listing going live. Never changes a listing.

    Twice is harmless: agent-service re-embeds a chunk only when its text changed (NF-6).
    """
    live_keys = live_model_keys(deps.listing)
    deps.agent.refresh_model_stats(live_keys)
    log.info(
        "model statistics chunks refreshed",
        extra={"request_id": message.request_id, "live_keys": len(live_keys)},
    )


def live_model_keys(listings: ListingClient) -> list[ModelKey]:
    """Each live listing's model key, once. A listing that cannot be read is left out and
    logged, so the stored chunks are still refreshed."""
    keys: dict[ModelKey, None] = {}
    for listing_id in listings.live_listing_ids():
        try:
            listing = listings.get_listing(listing_id)
        except (ServiceUnavailable, UnexpectedResponse) as exc:
            log.warning(
                "live listing unreadable; its model key is left out",
                extra={"listing_id": listing_id, "error": type(exc).__name__},
            )
            continue
        if listing is not None and listing.status == "live" and listing.model_key is not None:
            keys[listing.model_key] = None
    return list(keys)


def handle_registry_sync(message: Message, deps: Deps) -> None:
    """Spec 009 RS-1 (014 G-11.b): start the nightly registry load and return without
    waiting for it.

    Twice is harmless: a second start while the first load runs is `409 load_in_progress`,
    which counts as success; a start after it finished loads again, which is safe (G-11).
    """
    deps.listing.start_registry_load()
    log.info("registry load started", extra={"request_id": message.request_id})


def in_order(handlers: Sequence[Handler]) -> Handler:
    """NB-1: run every handler, in order. When one fails the rest still run; then the first
    error is raised so the message is redelivered, and each handler runs again."""

    def run_all(message: Message, deps: Deps) -> None:
        errors: list[Exception] = []
        for handler in handlers:
            try:
                handler(message, deps)
            except Exception as exc:  # noqa: BLE001 - raised below, after the others ran
                log.warning(
                    "handler failed; running the rest",
                    extra={"handler": handler.__name__, "error": type(exc).__name__},
                )
                errors.append(exc)
        if errors:
            raise errors[0]

    run_all.__name__ = "+".join(handler.__name__ for handler in handlers)
    run_all.__doc__ = "Twice is harmless: each of these handlers is.\n\n" + "\n\n".join(
        handler.__doc__ or "" for handler in handlers
    )
    return run_all


HANDLER_LISTS: Mapping[str, Sequence[Handler]] = {
    "listing.live": (handle_listing_live, notify_listing_live, store_model_stats_chunk),
    "listing.changed": (notify_listing_changed,),
    "listing.evaluation_changed": (handle_badge_actions_changed,),
    "listing.badge_actions_changed": (handle_badge_actions_changed,),
    "listing.history_changed": (handle_history_changed,),
    "auction.close": (handle_auction_close,),
    "listing.created": (handle_listing_created,),
    "document.added": (handle_document_added,),
    "document.recheck": (handle_document_added,),
    "document.removed": (handle_document_removed,),
    "document.transcription_requested": (handle_transcription_requested,),
    "listing.photos_changed": (handle_photos_changed,),
    "listing.gallery_review_requested": (handle_gallery_review_requested,),
    "badges.reevaluate": (handle_badges_reevaluate, refresh_model_stats_chunks),
    "user.created": (handle_user_created,),
    "listing.check_failed": (notify_check_failed,),
    "bid.placed": (notify_outbid, notify_bid_received),
    "question.forwarded": (notify_question_for_seller,),
    "question.answered": (notify_question_answered,),
    "auction.closed": (notify_auction_closed,),
    "registry.sync": (handle_registry_sync,),
}

HANDLERS: Mapping[str, Handler] = {
    event_type: in_order(handlers) for event_type, handlers in HANDLER_LISTS.items()
}
