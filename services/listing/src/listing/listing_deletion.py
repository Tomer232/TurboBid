"""A seller's hard delete of their own listing: every row that refers to it, then the listing.

Asked for directly by Tomer (13 Dec 2026), ahead of a full listing lifecycle. The rows go in
one transaction; the photo and document objects in S3 and the agent-service data go after
the commit, best effort, so a failure there leaves an orphan behind but never a listing.
"""

from __future__ import annotations

import logging
import uuid

from sqlalchemy import delete, select, text
from sqlalchemy.orm import Session

from listing.agent_client import AgentClient, AgentUnavailable
from listing.file_store import FileStore
from listing.models import (
    AuctionRequest,
    Badge,
    BadgeAction,
    Base,
    Bid,
    Document,
    EvaluationRevision,
    Fact,
    GalleryReview,
    Listing,
    ListingColourReview,
    ListingStatusEvent,
    Notification,
    Photo,
    Publication,
    PublicEvent,
    Question,
    SellerDraft,
    SellerDraftState,
    StagedPhoto,
)

log = logging.getLogger("listing.listing_deletion")

# Facts refer to documents as well as to the listing, so they go before the documents.
LISTING_CHILD_TABLES: tuple[type[Base], ...] = (
    Fact,
    Badge,
    BadgeAction,
    EvaluationRevision,
    Publication,
    ListingColourReview,
    Bid,
    Question,
    Notification,
    AuctionRequest,
    Document,
    Photo,
    # 056 J2: the proposal and every upload still under review.
    StagedPhoto,
    GalleryReview,
    ListingStatusEvent,
    # 056 Demo F: a deleted listing leaves no replayable announcement, cover or price.
    PublicEvent,
)


def stored_file_keys(db: Session, listing_id: uuid.UUID) -> list[str]:
    """The S3 keys of the listing's photos, staged uploads and documents, read before their
    rows go."""
    photo_keys = db.scalars(select(Photo.s3_key).where(Photo.listing_id == listing_id))
    staged_keys = db.scalars(select(StagedPhoto.s3_key).where(StagedPhoto.listing_id == listing_id))
    document_keys = db.scalars(select(Document.s3_key).where(Document.listing_id == listing_id))
    return [*photo_keys, *staged_keys, *document_keys]


def delete_listing_rows(db: Session, listing_id: uuid.UUID) -> None:
    """Every row that refers to the listing, then the listing itself, in the caller's
    transaction."""
    for table in LISTING_CHILD_TABLES:
        db.execute(delete(table).where(table.listing_id == listing_id))
    # 059G: the converted draft's pointer to this listing goes with it.
    db.execute(
        delete(SellerDraft).where(
            SellerDraft.id == listing_id, SellerDraft.state == SellerDraftState.converted.value
        )
    )
    db.execute(
        text("DELETE FROM listing.history_listings WHERE listing_id = :id"), {"id": listing_id}
    )
    db.execute(delete(Listing).where(Listing.id == listing_id))


def remove_listing_files(store: FileStore, keys: list[str]) -> None:
    for key in keys:
        store.delete_or_log(key)


def remove_agent_data(agent: AgentClient, listing_id: uuid.UUID) -> None:
    """The listing's chunks and document text in agent-service. A failure is logged, since
    the listing is already gone and retrieval only ever searches listings that exist."""
    try:
        agent.delete_listing_data(listing_id)
    except AgentUnavailable:
        log.exception("could not delete agent data", extra={"listing_id": str(listing_id)})
