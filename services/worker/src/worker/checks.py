"""The document checks (spec 006c): the flow of the 006 overview, driven across
listing-service and agent-service.

A `checking` listing ends in exactly one of two states: `live` with stored badges, or
`check_failed` with a reason the seller can act on. Failures this module cannot classify
(a 5xx or a timeout that outlived the retries, an unexpected answer) are raised, so the
message is redelivered and eventually reaches the dead-letter queue (O-8).

Spec 017: the `listing.created` check sends its submission's attempt on every call that
writes. When listing-service answers that the check is stale (the listing was resubmitted
or timed out meanwhile), the check stops and the message is acked.
"""

from __future__ import annotations

import contextvars
import logging
import time
from collections.abc import Iterator
from concurrent.futures import ThreadPoolExecutor
from contextlib import contextmanager
from typing import Any

from worker.agent_client import AgentClient, AiUnavailable
from worker.listing_client import (
    EVALUATE_PATH,
    Block,
    DocumentCheckResult,
    DocumentRef,
    Evaluation,
    InvalidTransition,
    ListingClient,
    ListingRef,
    LiveDocumentCheck,
    StaleCheck,
    StaleDocumentCheck,
    UnexpectedResponse,
)
from worker.service_client import RejectedRequest, ServiceUnavailable

log = logging.getLogger("worker.checks")

CHECKING = "checking"
LIVE = "live"
CHECK_FAILED = "check_failed"
UPLOADED = "uploaded"
READ = "read"  # the reading outcome of a document that was read

# A document's progress in the current check (016 CP-1).
READING = "reading"
DONE = "done"
FAILED = "failed"

CHECK_TIMEOUT_MESSAGE = "The check took too long. Submit the listing again to retry."

MAX_CONCURRENT_READS = 5  # NF-12


class ReevaluateFailed(RuntimeError):
    """At least one live listing could not be re-evaluated (O-14)."""


@contextmanager
def logged_step(step: str, listing_id: str, **ids: str) -> Iterator[None]:
    """NF-30: a line when a step starts and one when it ends, with its duration and outcome.
    Only ids are logged, never a file name or anything read from a document."""
    context = {"step": step, "listing_id": listing_id, **ids}
    started = time.monotonic()
    log.info("step started", extra=context)
    try:
        yield
    except Exception as exc:
        _log_step_end(context, started, type(exc).__name__, logging.WARNING)
        raise
    _log_step_end(context, started, "ok", logging.INFO)


def _log_step_end(context: dict[str, str], started: float, outcome: str, level: int) -> None:
    duration_ms = round((time.monotonic() - started) * 1000, 1)
    log.log(
        level, "step finished", extra={**context, "outcome": outcome, "duration_ms": duration_ms}
    )


def _reason(code: str, details: dict[str, Any] | None = None) -> dict[str, Any]:
    """The `{code, message, details}` of spec 001. The web app words it from the code (I-6)."""
    return {"code": code, "message": "", "details": details or {}}


def _log_rejected(exc: RejectedRequest, listing_id: str) -> None:
    log.error(
        "request rejected: a bug on our side",
        extra={
            "listing_id": listing_id,
            "route": exc.route,
            "status_code": exc.status_code,
            "code": exc.code,
        },
    )


@contextmanager
def _rejections_logged(listing_id: str) -> Iterator[None]:
    """O-12: a live listing is never moved, so a rejection is logged as in O-7 and raised."""
    try:
        yield
    except RejectedRequest as exc:
        _log_rejected(exc, listing_id)
        raise


# ---------- steps ----------


def _read_and_store(
    listing: ListingRef,
    document: DocumentRef,
    listings: ListingClient,
    agent: AgentClient,
    check_attempt: int | None = None,
) -> None:
    """C-15 (016 CP-2): the seller sees the document `reading`, then `done` when it was read
    or `failed` when it was not (`unreadable`, `other_car`, or an error)."""
    listings.set_check_status(document.id, READING, check_attempt)
    try:
        outcome = _read_and_store_reading(listing, document, listings, agent, check_attempt)
    except StaleCheck:
        # 017 CA-5: the document belongs to a newer check now; it is left as that check set it.
        raise
    except Exception:
        _mark_failed_after_error(listing.id, document.id, listings, check_attempt)
        raise
    listings.set_check_status(document.id, DONE if outcome == READ else FAILED, check_attempt)


def _mark_failed_after_error(
    listing_id: str, document_id: str, listings: ListingClient, check_attempt: int | None
) -> None:
    """The read's own error decides the check (O-4, O-7, O-8), so failing to record
    `failed` is logged rather than raised in its place."""
    try:
        listings.set_check_status(document_id, FAILED, check_attempt)
    except Exception:
        log.warning(
            "could not mark the document failed",
            extra={"listing_id": listing_id, "document_id": document_id},
            exc_info=True,
        )


def _read_and_store_reading(
    listing: ListingRef,
    document: DocumentRef,
    listings: ListingClient,
    agent: AgentClient,
    check_attempt: int | None,
) -> str:
    """037b SR-2: listing-service may reject a read after comparing the chassis number."""
    with logged_step("read_document", listing.id, document_id=document.id):
        reading = agent.read_document(listing, document)
    log.info(
        "document read",
        extra={
            "listing_id": listing.id,
            "document_id": document.id,
            "reading_outcome": reading.get("outcome"),
        },
    )
    with logged_step("store_reading", listing.id, document_id=document.id):
        return listings.store_reading(document.id, reading, check_attempt)


def _read_uploaded_documents(
    listing: ListingRef, check_attempt: int | None, listings: ListingClient, agent: AgentClient
) -> None:
    """O-2: read every `uploaded` document, up to 5 at once. Every read runs to its end
    before the first failure is raised, so the readings that succeeded are stored (O-4)."""
    documents = [d for d in listings.list_documents(listing.id) if d.status == UPLOADED]
    with ThreadPoolExecutor(MAX_CONCURRENT_READS, thread_name_prefix="read") as pool:
        # Each read runs in a copy of this context, so its calls and logs keep the request id.
        futures = [
            pool.submit(
                contextvars.copy_context().run,
                _read_and_store,
                listing,
                document,
                listings,
                agent,
                check_attempt,
            )
            for document in documents
        ]
    for future in futures:
        future.result()


def _evaluate(
    listing_id: str,
    listings: ListingClient,
    check_attempt: int | None = None,
    *,
    review_colour: bool = False,
) -> Evaluation:
    with logged_step("evaluate", listing_id):
        return listings.evaluate(listing_id, check_attempt, review_colour=review_colour)


def _store_card(listing_id: str, evaluation: Evaluation, agent: AgentClient) -> None:
    with logged_step("store_listing_card", listing_id):
        if evaluation.evaluation_revision is None:
            agent.store_listing_card(listing_id, evaluation.card_text)
        else:
            agent.store_listing_card(
                listing_id, evaluation.card_text, evaluation_revision=evaluation.evaluation_revision
            )


def _transition(
    listing_id: str,
    to: str,
    reason: dict[str, Any],
    listings: ListingClient,
    check_attempt: int | None = None,
) -> None:
    with logged_step("transition", listing_id, to=to):
        listings.transition(listing_id, to, reason, check_attempt)


def _refresh_badges(
    listing_id: str, listings: ListingClient, agent: AgentClient, *, review_colour: bool = False
) -> None:
    """O-12, O-14: evaluate a live listing and store its card."""
    evaluation = _evaluate(listing_id, listings, review_colour=review_colour)
    if evaluation.blocked is not None:
        # 006a F-5 stores a contradicting licence on a live listing as `other_car`, so a
        # block here is a bug in listing-service.
        log.error(
            "evaluate blocked a live listing",
            extra={"listing_id": listing_id, "route": f"POST {EVALUATE_PATH}"},
        )
        raise UnexpectedResponse("evaluate returned blocked for a live listing")
    _store_card(listing_id, evaluation, agent)


# ---------- flows ----------


def run_checks(
    listing_id: str, check_attempt: int | None, listings: ListingClient, agent: AgentClient
) -> None:
    """`listing.created`, O-1 to O-8: end a `checking` listing `live` or `check_failed`.

    Spec 017 CA-5, CA-6: the check runs for the submission `check_attempt`, or for the
    listing's current one when the message predates attempts. Once listing-service calls
    that submission stale, the check stops: never retried, never `check_failed`."""
    listing = listings.get_listing(listing_id)
    if listing is None or listing.status != CHECKING:
        log.info(
            "listing is not checking; nothing to do",
            extra={"listing_id": listing_id, "status": listing.status if listing else None},
        )
        return
    attempt = listing.check_attempt if check_attempt is None else check_attempt
    try:
        _finish_check(listing, attempt, listings, agent)
    except StaleCheck as exc:
        log.warning(
            "check belongs to an earlier submission; stopped",
            extra={
                "listing_id": listing.id,
                "check_attempt": exc.check_attempt,
                "current_attempt": exc.current_attempt,
            },
        )


def _finish_check(
    listing: ListingRef, check_attempt: int | None, listings: ListingClient, agent: AgentClient
) -> None:
    """Read, evaluate, then move the listing `live` or `check_failed` (O-2 to O-8)."""
    failure = _failure_of_checks(listing, check_attempt, listings, agent)
    to, reason = (LIVE, _reason("checks_passed")) if failure is None else (CHECK_FAILED, failure)
    try:
        _transition(listing.id, to, reason, listings, check_attempt)
    except InvalidTransition:
        # 016 SK-3: the sweeper timed the check out meanwhile. The seller already has the
        # outcome, so this result is dropped and the message acked, never retried. With an
        # attempt (017 CA-7) listing-service answers stale_check instead.
        log.warning(
            "listing left checking before its check finished; result dropped",
            extra={"listing_id": listing.id, "to": to},
        )
        return
    log.info(
        "checks finished",
        extra={"listing_id": listing.id, "result": failure["code"] if failure else LIVE},
    )


def fail_timed_out_check(listing_id: str, listings: ListingClient) -> bool:
    """NF-8 (016 SK-2): move a listing stuck in `checking` to `check_failed`. Returns False
    when it had already left `checking`, because its check finished in the meantime.

    Twice is harmless: moving a listing to the status it has is a no-op (spec 006a)."""
    reason = {"code": "check_timeout", "message": CHECK_TIMEOUT_MESSAGE, "details": {}}
    try:
        _transition(listing_id, CHECK_FAILED, reason, listings)
    except InvalidTransition:
        log.info("listing left checking before it timed out", extra={"listing_id": listing_id})
        return False
    return True


def _failure_of_checks(
    listing: ListingRef, check_attempt: int | None, listings: ListingClient, agent: AgentClient
) -> dict[str, Any] | None:
    """Read, evaluate and store the card. Returns the `check_failed` reason, or None when
    the listing may go live: the only way to None is an evaluate that succeeded and did not
    block, followed by a stored card."""
    try:
        _read_uploaded_documents(listing, check_attempt, listings, agent)
        # 056 J2: a licence read in this check can change the review's evidence; only an
        # accepted gallery of the current evidence goes live.
        with logged_step("gallery_review", listing.id):
            gallery = listings.review_gallery(listing.id, None, check_attempt)
        if not gallery.ready:
            code = gallery.code or "photo_review_pending"
            return _reason(code, {"photo_ids": list(gallery.photo_ids)})
        evaluation = _evaluate(listing.id, listings, check_attempt, review_colour=True)
        if evaluation.blocked is not None:
            _log_block(evaluation.blocked, listing.id)
            return _reason(evaluation.blocked.code, evaluation.blocked.details)
        _store_card(listing.id, evaluation, agent)
    except AiUnavailable:
        return _reason("ai_unavailable")
    except RejectedRequest as exc:
        _log_rejected(exc, listing.id)
        return _reason("internal_error")
    return None


def _log_block(block: Block, listing_id: str) -> None:
    """A block is the seller's to fix, so it is logged as info. Field names only: the values
    are the car's identifiers (NF-30)."""
    log.info(
        "evaluate blocked the listing",
        extra={
            "listing_id": listing_id,
            "code": block.code,
            "fields": [f.get("name") for f in block.details.get("fields", [])],
        },
    )


def _live_listing(listing_id: str, listings: ListingClient) -> ListingRef | None:
    """O-10: the listing when it is live, otherwise None."""
    listing = listings.get_listing(listing_id)
    if listing is None or listing.status != LIVE:
        log.info(
            "listing is not live; nothing to do",
            extra={"listing_id": listing_id, "status": listing.status if listing else None},
        )
        return None
    return listing


def recheck_added_document(
    listing_id: str, document_id: str, listings: ListingClient, agent: AgentClient
) -> None:
    """`document.added`, O-10 to O-13: read the new document, then refresh the badges."""
    listing = _live_listing(listing_id, listings)
    if listing is None:
        return
    with _rejections_logged(listing.id):
        documents = {d.id: d for d in listings.list_documents(listing.id)}
        document = documents.get(document_id)
        # Gone (deleted since) or already read: nothing to read, the badges still refresh.
        if document is not None and document.check_attempt == 0 and document.status == UPLOADED:
            try:
                _read_and_store(listing, document, listings, agent)
            except StaleCheck:
                return
            except RejectedRequest as exc:
                if exc.code in {"stale_check", "document_not_found"}:
                    return
                raise
        _refresh_badges(listing.id, listings, agent, review_colour=True)


def run_live_document_check(
    check: LiveDocumentCheck, listings: ListingClient, agent: AgentClient
) -> None:
    """Retry post-publication work without extracting or publishing the reading again."""
    listing = _live_listing(check.listing_id, listings)
    if listing is None:
        return
    try:
        result = listings.start_document_check(check)
        if result.status == READING:
            result = _read_live_document(check, listing, listings, agent)
        if result.revision is not None:
            with logged_step("prune_document_chunks", listing.id, document_id=check.document_id):
                agent.delete_document_chunks(
                    check.document_id, check.document_attempt, result.revision
                )
            _refresh_badges(listing.id, listings, agent, review_colour=True)
    except StaleDocumentCheck:
        log.info(
            "document check superseded",
            extra={"listing_id": check.listing_id, "document_id": check.document_id},
        )


def _read_live_document(
    check: LiveDocumentCheck, listing: ListingRef, listings: ListingClient, agent: AgentClient
) -> DocumentCheckResult:
    document = next(
        (item for item in listings.list_documents(listing.id) if item.id == check.document_id), None
    )
    if document is None or document.check_attempt != check.document_attempt:
        raise StaleDocumentCheck
    try:
        with logged_step("read_document", listing.id, document_id=document.id):
            reading = agent.read_document(listing, document, check.document_attempt)
            revision = reading.pop("revision", None)
            if not isinstance(revision, str):
                raise UnexpectedResponse("managed read response lacks a revision")
    except (AiUnavailable, RejectedRequest, ServiceUnavailable, UnexpectedResponse) as exc:
        failure = (
            "file_missing"
            if isinstance(exc, RejectedRequest) and exc.code == "object_not_found"
            else "service_failure"
        )
        return listings.complete_document_check(check, failure=failure)
    with logged_step("publish_document", listing.id, document_id=document.id):
        try:
            return listings.complete_document_check(check, reading=reading, revision=revision)
        except RejectedRequest as exc:
            if exc.status_code != 422:
                raise
            return listings.complete_document_check(check, failure="service_failure")


def recheck_removed_document(
    listing_id: str, document_id: str, listings: ListingClient, agent: AgentClient
) -> None:
    """`document.removed`, O-10 to O-13 (D-15): listing-service already deleted the facts
    with the document. Its chunks and text go whatever the listing's status, since a failed
    or earlier check may have stored them (043 RT-1); only a live listing has badges to
    refresh."""
    listing = listings.get_listing(listing_id)
    with _rejections_logged(listing_id):
        with logged_step("delete_document_chunks", listing_id, document_id=document_id):
            agent.delete_document_chunks(document_id)
        if listing is not None and listing.status == LIVE:
            _refresh_badges(listing.id, listings, agent, review_colour=True)


def refresh_after_seller_answer(
    listing_id: str, evaluation_revision: int, listings: ListingClient, agent: AgentClient
) -> None:
    """Reconcile a queued answer or card against current evidence, never event contents.

    The seller form also advances on private dismissals. Only a newer publication
    supersedes this work. Equal card deliveries are idempotent at the agent.
    """
    listing = _live_listing(listing_id, listings)
    if listing is None or listing.evaluation_revision is None:
        return
    published = listing.publication_revision
    if published is None:
        # Before 051d the worker only knew the seller form revision.
        published = listing.evaluation_revision
    if not published <= evaluation_revision <= listing.evaluation_revision:
        return
    with _rejections_logged(listing.id):
        _refresh_badges(listing.id, listings, agent)


def review_gallery_revision(listing_id: str, revision: str, listings: ListingClient) -> None:
    """056 J2: one review of a settled gallery revision. A newer revision has its own
    event, so a superseded one is dropped."""
    gate = listings.review_gallery(listing_id, revision)
    log.info(
        "gallery review delivered",
        extra={
            "listing_id": listing_id,
            "ready": gate.ready,
            "code": gate.code,
            "superseded": gate.superseded,
        },
    )


def recheck_photos(listing_id: str, listings: ListingClient, agent: AgentClient) -> None:
    listing = _live_listing(listing_id, listings)
    if listing is not None:
        with _rejections_logged(listing.id):
            _refresh_badges(listing.id, listings, agent, review_colour=True)


def reevaluate_live_listings(listings: ListingClient, agent: AgentClient) -> None:
    """`badges.reevaluate`, O-14 (C-17): refresh every live listing's badges; one failing
    does not stop the others, and the run raises at the end if any failed."""
    listing_ids = listings.live_listing_ids()
    failed = 0
    for listing_id in listing_ids:
        try:
            _refresh_badges(listing_id, listings, agent)
        except (AiUnavailable, ServiceUnavailable, RejectedRequest, UnexpectedResponse) as exc:
            failed += 1
            log.error(
                "re-evaluating a live listing failed",
                extra={"listing_id": listing_id, "error": str(exc)},
            )
    log.info("live listings re-evaluated", extra={"listings": len(listing_ids), "failed": failed})
    if failed:
        raise ReevaluateFailed(f"{failed} of {len(listing_ids)} live listings failed")
