"""052: private evidence selection and revision for the seller's review."""

import hashlib
from datetime import datetime

from botocore.exceptions import BotoCoreError, ClientError
from sqlalchemy import select
from sqlalchemy.orm import Session

from listing.badge_action_store import evaluation_revision
from listing.badge_rules import Evidence
from listing.capture import ISRAEL, capture_time
from listing.colour_checks import load_colour_evidence
from listing.disclosure import evaluation_date
from listing.file_store import FileStore
from listing.models import BadgeAction, Document, Listing, ListingStatus, ListingStatusEvent
from listing.schemas import MileageReview


def review_for(db: Session, listing: Listing, now: datetime) -> MileageReview | None:
    if listing.status not in (ListingStatus.check_failed, ListingStatus.live):
        return None
    _, inputs = load_colour_evidence(db, listing.id, evaluation_date(now))
    evidence = Evidence(inputs)
    current = evidence.current_photo()
    ambiguous = evidence.conflicting_photos()
    original = any(p.document.submitted_at is None for p in evidence.photos)
    if listing.status == ListingStatus.live:
        conflict = db.scalar(
            select(BadgeAction.id).where(
                BadgeAction.listing_id == listing.id,
                BadgeAction.active,
                BadgeAction.item == "mileage",
            )
        )
        mismatch = current and current.km != listing.mileage
        if not (
            conflict
            or ambiguous
            or mismatch
            or listing.mileage_review_open
            or (original and not listing.mileage_receipt)
        ):
            return None

    token = review_token(db, listing, evidence)
    review = MileageReview(
        token=token, photo_km=None, capture_date=None, status="missing", can_check_original=original
    )
    if ambiguous:
        review.status = "ambiguous"
    elif latest := evidence.latest_photos():
        photo = current or latest[0]
        review.status = "current" if current else "old"
        review.capture_date = photo.on
        review.photo_km = photo.km
    elif evidence.photos:
        # An undated reading is only a shortcut for manual entry.
        review.status = "undated"
        recent = max(evidence.photos, key=lambda p: p.document.uploaded_at)
        review.photo_km = recent.value("odometer")
    return review


def review_token(db: Session, listing: Listing, evidence: Evidence) -> str:
    """Catch edits and document changes even before a queued evaluation advances."""
    versions = db.execute(
        select(
            Document.id,
            Document.sha256,
            Document.status,
            Document.check_attempt,
            Document.check_status,
            Document.reading_revision,
            Document.captured_at,
            Document.submitted_at,
        )
        .where(Document.listing_id == listing.id)
        .order_by(Document.id)
    ).all()
    values = sorted(
        (p.document.id, p.field("odometer").id, p.value("odometer")) for p in evidence.photos
    )
    snapshot = (
        listing.id,
        listing.status,
        listing.check_attempt,
        listing.mileage,
        evaluation_revision(db, listing.id),
        versions,
        values,
    )
    return hashlib.sha256(repr(snapshot).encode()).hexdigest()


def check_originals(db: Session, listing: Listing, store: FileStore) -> None:
    submitted = db.scalar(
        select(ListingStatusEvent.created_at)
        .where(
            ListingStatusEvent.listing_id == listing.id, ListingStatusEvent.to_status == "checking"
        )
        .order_by(ListingStatusEvent.created_at.desc())
        .limit(1)
    )
    for doc in db.scalars(
        select(Document).where(
            Document.listing_id == listing.id,
            Document.status == "read",
            Document.document_type == "odometer_photo",
            Document.submitted_at.is_(None),
        )
    ):
        try:
            data = b"".join(store.read_chunks(doc.s3_key))
        except (ClientError, BotoCoreError):
            continue
        if hashlib.sha256(data).hexdigest() == doc.sha256:
            doc.captured_at = capture_time(data, doc.created_at)
            doc.submitted_at = max(doc.created_at, submitted) if submitted else None
            doc.issue_date_found = doc.captured_at is not None
            doc.issue_date = (
                doc.captured_at.astimezone(ISRAEL).date()
                if doc.captured_at
                else doc.created_at.date()
            )
