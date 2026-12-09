"""Live document jobs (spec 027). The listing row serializes requests and publication."""

from __future__ import annotations

import uuid
from datetime import datetime, timedelta
from typing import Annotated

from fastapi import APIRouter, Path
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
from listing.models import Document, DocumentCheckStatus, DocumentStatus, Listing, ListingStatus
from listing.schemas import CompleteDocumentCheckIn, LiveDocumentCheckOut, StartDocumentCheckIn

internal_router = APIRouter(tags=["internal"])
CHECK_PATH = "/listings/{listing_id}/documents/{document_id}/checks/{document_attempt}"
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


def queue_document_check(db: Session, document: Document, event_type: str, now: datetime) -> None:
    document.check_attempt += 1
    document.check_status = DocumentCheckStatus.pending
    document.check_run = None
    document.check_run_until = None
    document.check_deadline = now + CHECK_DEADLINE
    document.check_failure = None
    add_event(
        db,
        event_type,
        {
            "listing_id": str(document.listing_id),
            "document_id": str(document.id),
            "document_check_attempt": document.check_attempt,
            "request_id": get_request_id(),
        },
        now,
    )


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
        status = replace_document_reading(db, listing, document, body.reading, now)
        document.reading_revision = body.revision
        if status == DocumentStatus.read:
            document.check_status = DocumentCheckStatus.done
        db.flush()
        evaluate_in_transaction(
            db,
            listing,
            now,
            document_before=document_before,
            document_after=read_document_type(document),
        )
    db.commit()
    return _check_out(document)
