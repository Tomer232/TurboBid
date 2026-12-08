"""Check attempts (spec 017): a check writes only to the submission it was started for.

Each submit adds one to `listings.check_attempt` (CA-1). The worker's check sends its
attempt on every call that writes (CA-3); a call from an earlier submission, or for a listing
no longer `checking`, is refused with `409 stale_check` and writes nothing. A call without an
attempt (the live-listing flows, the sweeper) is not tested here (CA-4).
"""

from __future__ import annotations

import uuid
from typing import Annotated

from fastapi import Query
from sqlalchemy import select
from sqlalchemy.orm import Session
from tb_common.errors import ProblemError

from listing.models import Document, Listing, ListingStatus

CheckAttempt = Annotated[
    int | None,
    Query(
        ge=0,
        description="The submission the calling check belongs to (spec 017). When given, the "
        "call is accepted only while the listing is `checking` on this attempt.",
    ),
]


def require_current_attempt(listing: Listing, check_attempt: int | None) -> None:
    """CA-3. The caller holds the listing's row lock, so a submit cannot change the attempt
    between this test and the caller's write."""
    if check_attempt is None:
        return
    if listing.status != ListingStatus.checking.value or listing.check_attempt != check_attempt:
        raise ProblemError(
            409,
            "stale_check",
            "This check belongs to an earlier submission of the listing.",
            extra={"check_attempt": listing.check_attempt},
        )


def lock_document(db: Session, document_id: uuid.UUID, check_attempt: int | None) -> Document:
    """The document, row-locked; `404 document_not_found` when there is none.

    Submit and live document jobs lock the listing first. Taking locks in the same order
    also fences legacy worker writes when a live document begins its first managed check.
    """
    listing_id = db.scalar(select(Document.listing_id).where(Document.id == document_id))
    if listing_id is not None:
        listing = db.scalar(select(Listing).where(Listing.id == listing_id).with_for_update())
        require_current_attempt(listing, check_attempt)
    document = db.scalar(select(Document).where(Document.id == document_id).with_for_update())
    if document is None:
        raise ProblemError(404, "document_not_found", "No such document.")
    if document.check_attempt > 0:
        raise ProblemError(409, "stale_check", "This document uses live document checks.")
    return document
