"""Live document jobs (spec 027). The listing row serializes requests and publication."""

from __future__ import annotations

import uuid
from datetime import datetime, timedelta
from typing import Annotated

from fastapi import APIRouter, Path
from sqlalchemy import select
from sqlalchemy.orm import Session
from tb_common.errors import ProblemError
from tb_common.openapi import errors
from tb_common.request_id import get_request_id

from listing.auth import DB
from listing.clock import Clock
from listing.evaluation import evaluate_in_transaction
from listing.events import add_event, read_document_type
from listing.facts import ensure_reading_document, replace_document_reading
from listing.listings import load_for_update
from listing.models import (
    Document,
    DocumentCheckStatus,
    DocumentStatus,
    Listing,
    ListingStatus,
    Outbox,
)
from listing.schemas import CompleteDocumentCheckIn, LiveDocumentCheckOut, StartDocumentCheckIn
from listing.withdrawal import withdraw_citations

internal_router = APIRouter(tags=["internal"])
CHECK_PATH = "/listings/{listing_id}/documents/{document_id}/checks/{document_attempt}"
DOCUMENT_RECHECK = "document.recheck"
DocumentAttempt = Annotated[int, Path(ge=1)]
# The seller can retry work that never reaches a terminal state after queue redelivery.
CHECK_DEADLINE = timedelta(minutes=15)
# Matches the queue's normal visibility window so a crashed delivery can be reclaimed.
RUN_LEASE = timedelta(minutes=2)


def find_document(db: Session, listing: Listing, document_id: uuid.UUID) -> Document:
    document = db.get(Document, document_id)
    if document is None or document.listing_id != listing.id:
        raise ProblemError(404, "document_not_found", "No such document on this listing.")
    return document


def queue_document_check(
    db: Session,
    document: Document,
    event_type: str,
    now: datetime,
    *,
    catalogue_reread: bool = False,
) -> None:
    document.check_attempt += 1
    document.check_status = DocumentCheckStatus.pending
    document.check_run = None
    document.check_run_until = None
    document.check_deadline = now + CHECK_DEADLINE
    document.check_failure = None
    payload = {
        "listing_id": str(document.listing_id),
        "document_id": str(document.id),
        "document_check_attempt": document.check_attempt,
        "request_id": get_request_id(),
    }
    if catalogue_reread:
        payload["catalogue_reread"] = True
    add_event(db, event_type, payload, now)


def _is_catalogue_reread(db: Session, document: Document) -> bool:
    matching = select(Outbox.id).where(
        Outbox.event_type == DOCUMENT_RECHECK,
        Outbox.payload.contains(
            {
                "document_id": str(document.id),
                "document_check_attempt": document.check_attempt,
                "catalogue_reread": True,
            }
        ),
    )
    return bool(db.scalar(select(matching.exists())))


def _stale_check() -> ProblemError:
    return ProblemError(409, "stale_document_check", "This document check is no longer current.")


def _current_document(
    db: Session,
    listing_id: uuid.UUID,
    document_id: uuid.UUID,
    document_attempt: int,
    now: datetime,
) -> tuple[Listing, Document]:
    listing = load_for_update(db, listing_id, not_found_code="document_not_found")
    document = find_document(db, listing, document_id)
    if listing.status != ListingStatus.live or document.check_attempt != document_attempt:
        raise _stale_check()
    if document.check_deadline is not None and document.check_deadline <= now:
        raise _stale_check()
    return listing, document


def _check_out(document: Document) -> LiveDocumentCheckOut:
    return LiveDocumentCheckOut(
        status=document.check_status,
        revision=document.reading_revision if document.check_failure is None else None,
    )


@internal_router.post(
    CHECK_PATH + "/start",
    response_model=LiveDocumentCheckOut,
    responses=errors(
        (404, "document_not_found"),
        (409, "stale_document_check"),
        (409, "document_check_in_progress"),
    ),
)
def start_document_check(
    listing_id: uuid.UUID,
    document_id: uuid.UUID,
    document_attempt: DocumentAttempt,
    body: StartDocumentCheckIn,
    db: DB,
    clock: Clock,
) -> LiveDocumentCheckOut:
    """Resume a delivery, or return its completed outcome after a lost response."""
    now = clock()
    _, document = _current_document(db, listing_id, document_id, document_attempt, now)
    if document.check_active(now):
        if (
            document.check_run != body.run
            and document.check_run_until is not None
            and document.check_run_until > now
        ):
            raise ProblemError(
                409, "document_check_in_progress", "A worker is already checking this document."
            )
        document.check_run = body.run
        document.check_run_until = now + RUN_LEASE
        document.check_status = DocumentCheckStatus.reading
        db.commit()
        return LiveDocumentCheckOut(status=DocumentCheckStatus.reading)
    return _check_out(document)


@internal_router.put(
    CHECK_PATH + "/result",
    response_model=LiveDocumentCheckOut,
    responses=errors(
        (404, "document_not_found"),
        (409, "stale_document_check"),
        (413, "payload_too_large"),
        (422, "validation_error"),
    ),
)
def complete_document_check(
    listing_id: uuid.UUID,
    document_id: uuid.UUID,
    document_attempt: DocumentAttempt,
    body: CompleteDocumentCheckIn,
    db: DB,
    clock: Clock,
) -> LiveDocumentCheckOut:
    """Publish a reading and its badge changes together, or record a service failure."""
    now = clock()
    listing, document = _current_document(db, listing_id, document_id, document_attempt, now)
    if document.check_run != body.run:
        raise _stale_check()
    if not document.check_active(now):
        return _check_out(document)

    document.check_deadline = None
    document.check_run_until = None
    document.check_failure = body.failure
    document.check_status = DocumentCheckStatus.failed
    if body.reading is not None:
        ensure_reading_document(body.reading, document_id)
        document_before = read_document_type(document)
        if document_before is not None:
            withdraw_citations(db, listing.id, document)
        status = replace_document_reading(db, listing, document, body.reading, now)
        document.reading_revision = body.revision
        if status == DocumentStatus.read:
            document.check_status = DocumentCheckStatus.done
        document_after = read_document_type(document)
        if (
            document_before is None
            and document_after is not None
            and _is_catalogue_reread(db, document)
        ):
            document_after = None
        db.flush()
        evaluate_in_transaction(
            db,
            listing,
            now,
            document_before=document_before,
            document_after=document_after,
            accepted_document=document.id,
        )
    db.commit()
    return _check_out(document)
