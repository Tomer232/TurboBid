"""Private seller drafts: start or resume, read, change and delete (059F, ADR 013 §3).

Only the signed-in owner reaches a draft; anyone else gets 404, as if it did not exist. A
draft is never public and never a listing until 059G converts it under the same ID. Every
mutation holds the seller lock that the sell form's create route also takes, so a draft and
a listing for one car cannot both be started, and carries an operation ID for safe retries.

`SELLER_DRAFTS_ENABLED` switches starting and changing drafts. Reading and deleting saved
drafts always work, so turning it off never strands a seller's private data.
"""

from __future__ import annotations

import uuid
from datetime import datetime
from typing import Annotated

from fastapi import APIRouter, Query, Request, Response
from sqlalchemy import func, select
from sqlalchemy.orm import Session
from tb_common.errors import ProblemError
from tb_common.openapi import errors

from listing.auth import DB, CurrentUser
from listing.clock import Clock
from listing.listings import PageNo, PageSize, listable_car, plate_or_422
from listing.models import Listing, SellerDraft, SellerDraftState, User
from listing.registry import LISTABLE_OUTCOMES, LookupOutcome
from listing.schemas import (
    ListingDestinationOut,
    SellDraftDestination,
    SellDraftOut,
    SellDraftPage,
    SellDraftPatchIn,
    SellDraftStartIn,
)
from listing.sell_chat import plate_listed_by_another_seller
from listing.seller_draft_operations import earlier_operation, record_operation, request_digest
from listing.seller_draft_rules import apply_changes, draft_out, draft_summary
from listing.seller_rules import (
    lock_seller,
    own_open_draft_for_plate,
    own_open_listing_for_plate,
    require_below_listing_limit,
)

router = APIRouter(tags=["sell drafts"])

PRIVATE_CACHE = "private, no-store"
NOT_FOUND = (404, "draft_not_found")
CONVERTED = (409, "draft_converted")
STALE = (409, "draft_changed")
REUSED_OPERATION = (409, "operation_conflict")
DISABLED = (409, "draft_writes_disabled")


def require_draft_writes(request: Request) -> None:
    if not request.app.state.settings.seller_drafts_enabled:
        raise ProblemError(409, "draft_writes_disabled", "Saving drafts is switched off.")


def draft_not_found() -> ProblemError:
    return ProblemError(404, "draft_not_found", "No such draft.")


def owned_draft(
    db: Session, draft_id: uuid.UUID, owner: User, *, for_update: bool = False
) -> SellerDraft:
    query = select(SellerDraft).where(SellerDraft.id == draft_id, SellerDraft.owner_id == owner.id)
    if for_update:
        query = query.with_for_update().execution_options(populate_existing=True)
    draft = db.scalar(query)
    if draft is None:
        raise draft_not_found()
    return draft


def converted_listing(db: Session, draft: SellerDraft) -> ListingDestinationOut:
    """The listing a converted draft became; it keeps the draft's ID. A deleted listing
    leaves nothing to return."""
    listing = db.get(Listing, draft.id)
    if listing is None or listing.seller_id != draft.owner_id:
        raise draft_not_found()
    return ListingDestinationOut(id=listing.id, status=listing.status)


def converted_conflict(db: Session, draft: SellerDraft) -> ProblemError:
    destination = converted_listing(db, draft)
    return ProblemError(
        409,
        "draft_converted",
        "This draft is now a listing; change it there.",
        extra={"destination": destination.model_dump(mode="json")},
    )


def destination(
    db: Session, draft: SellerDraft, now: datetime
) -> SellDraftOut | ListingDestinationOut:
    """The draft while it is open, else the listing it became."""
    if draft.state == SellerDraftState.converted.value:
        return converted_listing(db, draft)
    return draft_out(draft, now)


def require_revision(draft: SellerDraft, expected: int) -> None:
    if draft.revision != expected:
        raise ProblemError(
            409,
            "draft_changed",
            "The draft changed since you loaded it. Load it again and retry.",
            extra={"revision": draft.revision},
        )


def new_draft_car(db: Session, request: Request, owner: User, plate: str) -> dict:
    """PD-2: the registry card of a car this seller may start selling now."""
    settings = request.app.state.settings
    require_below_listing_limit(db, owner.id, settings.seller_listing_limit)
    car = listable_car(db, plate, settings.registry_stale_days)
    if plate_listed_by_another_seller(db, plate, owner):
        raise ProblemError(
            409, "plate_already_listed", "This car already has a listing in checking or live."
        )
    return car


# ---------- routes ----------


@router.post(
    "/sell/drafts",
    status_code=201,
    response_model=SellDraftDestination,
    responses={
        200: {"description": "The draft or listing this seller already has for the car"},
        **errors(
            (401, "not_authenticated"),
            (422, "validation_error"),
            (422, "invalid_plate"),
            *[(422, o.value) for o in LookupOutcome if o not in LISTABLE_OUTCOMES],
            (409, "plate_already_listed"),
            (409, "listing_limit_reached"),
            REUSED_OPERATION,
            DISABLED,
        ),
    },
)
def start_draft(
    body: SellDraftStartIn,
    user: CurrentUser,
    db: DB,
    request: Request,
    response: Response,
    clock: Clock,
) -> SellDraftOut | ListingDestinationOut:
    """PD-2: Sell this car. Resumes the seller's open listing or draft for the car, or
    starts a draft with only the plate. A lookup never gets here."""
    require_draft_writes(request)
    plate = plate_or_422(body.plate)
    now = clock()
    response.headers["Cache-Control"] = PRIVATE_CACHE
    response.status_code = 200
    lock_seller(db, user.id)  # held until the commit, as on the sell form's create
    digest = request_digest("start", None, {"plate": plate})
    earlier = earlier_operation(db, user.id, body.operation_id, digest, now)
    if earlier is not None:
        response.status_code = earlier.status_code
        return destination(db, owned_draft(db, earlier.draft_id, user), now)
    listing = own_open_listing_for_plate(db, user.id, plate)
    if listing is not None:
        return ListingDestinationOut(id=listing.id, status=listing.status)
    existing = own_open_draft_for_plate(db, user.id, plate)
    if existing is not None:
        return draft_out(existing, now)
    car = new_draft_car(db, request, user, plate)
    draft = SellerDraft(
        id=uuid.uuid4(),
        owner_id=user.id,
        plate=plate,
        car=car,
        deferred_steps=[],
        state=SellerDraftState.open.value,
        revision=1,
        created_at=now,
        updated_at=now,
    )
    db.add(draft)
    record_operation(db, user.id, body.operation_id, draft.id, digest, 201, now)
    db.commit()
    response.status_code = 201
    return draft_out(draft, now)


@router.get(
    "/sell/drafts",
    response_model=SellDraftPage,
    responses=errors((401, "not_authenticated")),
)
def list_drafts(
    user: CurrentUser, db: DB, response: Response, page: PageNo = 1, page_size: PageSize = 20
) -> SellDraftPage:
    """PD-4: the caller's own drafts that are not listings yet, newest change first."""
    response.headers["Cache-Control"] = PRIVATE_CACHE
    base = select(SellerDraft).where(
        SellerDraft.owner_id == user.id, SellerDraft.state == SellerDraftState.open.value
    )
    total = db.scalar(select(func.count()).select_from(base.subquery())) or 0
    rows = db.scalars(
        base.order_by(SellerDraft.updated_at.desc(), SellerDraft.id)
        .offset((page - 1) * page_size)
        .limit(page_size)
    ).all()
    return SellDraftPage(
        items=[draft_summary(draft) for draft in rows],
        page=page,
        page_size=page_size,
        total=total,
    )


@router.get(
    "/sell/drafts/{draft_id}",
    response_model=SellDraftDestination,
    responses=errors((401, "not_authenticated"), NOT_FOUND),
)
def get_draft(
    draft_id: uuid.UUID, user: CurrentUser, db: DB, response: Response, clock: Clock
) -> SellDraftOut | ListingDestinationOut:
    """PD-4: the owner's draft, or the listing it became."""
    response.headers["Cache-Control"] = PRIVATE_CACHE
    return destination(db, owned_draft(db, draft_id, user), clock())


@router.patch(
    "/sell/drafts/{draft_id}",
    response_model=SellDraftOut,
    responses=errors(
        (401, "not_authenticated"),
        NOT_FOUND,
        STALE,
        CONVERTED,
        REUSED_OPERATION,
        DISABLED,
        (422, "validation_error"),
        (422, "starting_price_too_low"),
        (422, "starting_price_too_high"),
        (422, "reserve_price_too_high"),
        (422, "reserve_below_start"),
        (422, "mileage_below_registry"),
        (422, "custom_end_out_of_range"),
    ),
)
def change_draft(
    draft_id: uuid.UUID,
    body: SellDraftPatchIn,
    user: CurrentUser,
    db: DB,
    request: Request,
    response: Response,
    clock: Clock,
) -> SellDraftOut:
    """PD-3: save the fields sent, as one revision. A retry of an accepted change returns
    the draft as it is now and changes nothing."""
    require_draft_writes(request)
    now = clock()
    response.headers["Cache-Control"] = PRIVATE_CACHE
    lock_seller(db, user.id)
    sent = body.model_dump(mode="json", exclude_unset=True, exclude={"operation_id"})
    digest = request_digest("change", draft_id, sent)
    earlier = earlier_operation(db, user.id, body.operation_id, digest, now)
    draft = owned_draft(db, draft_id, user, for_update=True)
    if draft.state == SellerDraftState.converted.value:
        raise converted_conflict(db, draft)
    if earlier is not None:
        return draft_out(draft, now)
    require_revision(draft, body.expected_revision)
    if apply_changes(draft, body, now):
        draft.revision += 1
        draft.updated_at = now
    record_operation(db, user.id, body.operation_id, draft.id, digest, 200, now)
    db.commit()
    return draft_out(draft, now)


@router.delete(
    "/sell/drafts/{draft_id}",
    status_code=204,
    responses=errors((401, "not_authenticated"), NOT_FOUND, STALE, CONVERTED, REUSED_OPERATION),
)
def delete_draft(
    draft_id: uuid.UUID,
    user: CurrentUser,
    db: DB,
    clock: Clock,
    expected_revision: Annotated[int, Query(ge=1)],
    operation_id: uuid.UUID,
) -> None:
    """PD-4: the owner removes a draft for good. Never touches a listing."""
    now = clock()
    lock_seller(db, user.id)
    digest = request_digest("delete", draft_id, {"expected_revision": expected_revision})
    if earlier_operation(db, user.id, operation_id, digest, now) is not None:
        return
    draft = owned_draft(db, draft_id, user, for_update=True)
    if draft.state == SellerDraftState.converted.value:
        raise converted_conflict(db, draft)
    require_revision(draft, expected_revision)
    db.delete(draft)
    record_operation(db, user.id, operation_id, draft.id, digest, 204, now)
    db.commit()
