"""The two rules on what one seller may list (spec 024 SL-1, SL-2), shared by the sell form's
routes, the sell chat and private seller drafts (059F PD-2).

A route that may break a rule takes `lock_seller` first, in the transaction that then counts
and writes, so two requests from one seller cannot both pass.
"""

from __future__ import annotations

import uuid

from sqlalchemy import case, func, select
from sqlalchemy.orm import Session
from tb_common.errors import ProblemError

from listing.models import (
    PLATE_LOCKING_STATUSES,
    Listing,
    ListingStatus,
    SellerDraft,
    SellerDraftState,
)
from listing.rate_limit import lock_requester

# SL-1: the statuses that count towards the limit.
COUNTED_STATUSES = PLATE_LOCKING_STATUSES
# SL-2: a car has at most one listing in these per seller; `closed` frees it.
OPEN_STATUSES = (
    ListingStatus.draft.value,
    ListingStatus.checking.value,
    ListingStatus.check_failed.value,
    ListingStatus.live.value,
)
# SL-5.4: when old rows give one car several open listings, the first of these wins.
OPEN_STATUS_PRIORITY = case(
    {
        ListingStatus.live.value: 0,
        ListingStatus.checking.value: 1,
        ListingStatus.check_failed.value: 2,
        ListingStatus.draft.value: 3,
    },
    value=Listing.status,
)


def lock_seller(db: Session, seller_id: uuid.UUID) -> None:
    lock_requester(db, f"seller_listings:{seller_id}")


def at_listing_limit(db: Session, seller_id: uuid.UUID, limit: int) -> bool:
    counted = db.scalar(
        select(func.count())
        .select_from(Listing)
        .where(Listing.seller_id == seller_id, Listing.status.in_(COUNTED_STATUSES))
    )
    return (counted or 0) >= limit


def require_below_listing_limit(db: Session, seller_id: uuid.UUID, limit: int) -> None:
    if at_listing_limit(db, seller_id, limit):
        raise ProblemError(
            409,
            "listing_limit_reached",
            f"A seller has at most {limit} listings in checking or live at once.",
        )


def own_open_listings(db: Session, seller_id: uuid.UUID) -> list[Listing]:
    """The seller's open listings, newest first."""
    return list(
        db.scalars(
            select(Listing)
            .where(Listing.seller_id == seller_id, Listing.status.in_(OPEN_STATUSES))
            .order_by(Listing.created_at.desc(), Listing.id)
        )
    )


def own_open_listing_for_plate(db: Session, seller_id: uuid.UUID, plate: str) -> Listing | None:
    return db.scalar(
        select(Listing)
        .where(
            Listing.seller_id == seller_id,
            Listing.plate == plate,
            Listing.status.in_(OPEN_STATUSES),
        )
        .order_by(OPEN_STATUS_PRIORITY, Listing.created_at.desc(), Listing.id)
        .limit(1)
    )


def require_car_not_already_yours(db: Session, seller_id: uuid.UUID, plate: str) -> None:
    if own_open_listing_for_plate(db, seller_id, plate) is not None:
        raise ProblemError(
            409, "car_already_yours", "You already have an open listing for this car."
        )


def own_open_draft_for_plate(db: Session, seller_id: uuid.UUID, plate: str) -> SellerDraft | None:
    """059F PD-2: the seller's private draft of this car, while it is not yet a listing."""
    return db.scalar(
        select(SellerDraft).where(
            SellerDraft.owner_id == seller_id,
            SellerDraft.plate == plate,
            SellerDraft.state == SellerDraftState.open.value,
        )
    )


def require_no_open_draft(db: Session, seller_id: uuid.UUID, plate: str) -> None:
    """059F PD-2: a car with a private draft is continued there, never listed a second way.
    The answer names the draft so the seller's own client can resume it, and is not cached."""
    draft = own_open_draft_for_plate(db, seller_id, plate)
    if draft is not None:
        raise ProblemError(
            409,
            "draft_exists",
            "You already have a saved draft for this car.",
            extra={"destination": {"kind": "intake", "id": str(draft.id)}},
            headers={"Cache-Control": "private, no-store"},
        )
