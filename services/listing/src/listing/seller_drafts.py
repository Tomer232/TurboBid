"""Private seller drafts: start or resume, read, change and delete (059F, ADR 013 §3).

Only the signed-in owner reaches a draft; anyone else gets 404, as if it did not exist. A
draft is never public and never a listing until 059G converts it under the same ID. Every
mutation holds the seller lock that the sell form's create route also takes, so a draft and
a listing for one car cannot both be started, and carries an operation ID for safe retries.

`SELLER_DRAFTS_ENABLED` switches starting and changing drafts. Reading and deleting saved
drafts always work, so turning it off never strands a seller's private data.

Every answer these routes give, and every problem they raise, is private and never cached.
"""

from __future__ import annotations

import uuid
from collections.abc import Awaitable, Callable
from datetime import datetime
from typing import Annotated

from fastapi import APIRouter, Query, Request, Response
from fastapi.routing import APIRoute
from sqlalchemy import delete, func, select
from sqlalchemy.orm import Session
from tb_common.errors import ProblemError
from tb_common.openapi import errors

from listing.auth import DB, CurrentUser
from listing.clock import Clock
from listing.draft_file_cleanup import owe_cleanup, retire_now
from listing.draft_gallery import attached_purposes, draft_files, files_out, reorder_gallery
from listing.listings import PageNo, PageSize, listable_car, plate_or_422
from listing.models import (
    Listing,
    SellerDraft,
    SellerDraftFile,
    SellerDraftOperation,
    SellerDraftState,
    User,
)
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
from listing.seller_draft_operations import (
    earlier_operation,
    operation_conflict,
    record_operation,
    request_digest,
)
from listing.seller_draft_rules import apply_changes, draft_out, draft_summary
from listing.seller_rules import (
    lock_seller,
    own_open_draft_for_plate,
    own_open_listing_for_plate,
    require_below_listing_limit,
)

PRIVATE_CACHE = "private, no-store"


class PrivateDraftRoute(APIRoute):
    """Marks every answer of a draft route `private, no-store`, a problem as well as a
    success: a stale or converted answer still names the owner's draft or listing."""

    def get_route_handler(self) -> Callable[[Request], Awaitable[Response]]:
        handle = super().get_route_handler()

        async def handle_privately(request: Request) -> Response:
            try:
                response = await handle(request)
            except ProblemError as problem:
                problem.headers.setdefault("Cache-Control", PRIVATE_CACHE)
                raise
            response.headers.setdefault("Cache-Control", PRIVATE_CACHE)
            return response

        return handle_privately


router = APIRouter(tags=["sell drafts"], route_class=PrivateDraftRoute)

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
    return draft_out(draft, now, files_out(db, draft, now))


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


def new_draft(db: Session, request: Request, owner: User, plate: str, now: datetime) -> SellerDraft:
    draft = SellerDraft(
        id=uuid.uuid4(),
        owner_id=owner.id,
        plate=plate,
        car=new_draft_car(db, request, owner, plate),
        deferred_steps=[],
        state=SellerDraftState.open.value,
        revision=1,
        created_at=now,
        updated_at=now,
    )
    db.add(draft)
    return draft


def require_same_car(destination_plate: str, plate: str) -> None:
    if destination_plate != plate:
        raise operation_conflict()


def replayed_start(
    db: Session, receipt: SellerDraftOperation, owner: User, plate: str, now: datetime
) -> SellDraftOut | ListingDestinationOut:
    """The destination an earlier start with this operation ID returned, as it is now. The
    receipt keeps no plate, so the retry's plate is compared with the destination's. A
    destination deleted since is never replaced by another one for the same car."""
    draft = db.scalar(
        select(SellerDraft).where(
            SellerDraft.id == receipt.draft_id, SellerDraft.owner_id == owner.id
        )
    )
    if draft is not None:
        require_same_car(draft.plate, plate)
        return destination(db, draft, now)
    # A start that found the seller's listing recorded that listing; no draft lies behind it.
    listing = db.get(Listing, receipt.draft_id)
    if listing is None or listing.seller_id != owner.id:
        raise draft_not_found()
    require_same_car(listing.plate, plate)
    return ListingDestinationOut(id=listing.id, status=listing.status)


# ---------- routes ----------


@router.post(
    "/sell/drafts",
    status_code=201,
    response_model=SellDraftDestination,
    responses={
        200: {
            "model": SellDraftDestination,
            "description": "The draft or listing this seller already has for the car",
        },
        **errors(
            (401, "not_authenticated"),
            (404, "draft_not_found"),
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
    starts a draft with only the plate. A lookup never gets here. A retry returns what the
    first request found, as it is now; 404 if that has been deleted since."""
    require_draft_writes(request)
    plate = plate_or_422(body.plate)
    now = clock()
    lock_seller(db, user.id)  # held until the commit, as on the sell form's create
    digest = request_digest("start", None, {})
    earlier = earlier_operation(db, user.id, body.operation_id, digest, now)
    if earlier is not None:
        response.status_code = earlier.status_code
        return replayed_start(db, earlier, user, plate, now)
    found: SellDraftOut | ListingDestinationOut | None = None
    listing = own_open_listing_for_plate(db, user.id, plate)
    if listing is not None:
        found = ListingDestinationOut(id=listing.id, status=listing.status)
    elif (existing := own_open_draft_for_plate(db, user.id, plate)) is not None:
        found = draft_out(existing, now, files_out(db, existing, now))
    if found is not None:
        record_operation(db, user.id, body.operation_id, found.id, digest, 200, now)
        db.commit()
        response.status_code = 200
        return found
    draft = new_draft(db, request, user, plate, now)
    record_operation(db, user.id, body.operation_id, draft.id, digest, 201, now)
    db.commit()
    return draft_out(draft, now)


@router.get(
    "/sell/drafts",
    response_model=SellDraftPage,
    responses=errors((401, "not_authenticated")),
)
def list_drafts(
    user: CurrentUser, db: DB, page: PageNo = 1, page_size: PageSize = 20
) -> SellDraftPage:
    """PD-4: the caller's own drafts that are not listings yet, newest change first."""
    base = select(SellerDraft).where(
        SellerDraft.owner_id == user.id, SellerDraft.state == SellerDraftState.open.value
    )
    total = db.scalar(select(func.count()).select_from(base.subquery())) or 0
    rows = db.scalars(
        base.order_by(SellerDraft.updated_at.desc(), SellerDraft.id)
        .offset((page - 1) * page_size)
        .limit(page_size)
    ).all()
    attached = attached_purposes(db, [draft.id for draft in rows])
    return SellDraftPage(
        items=[draft_summary(draft, attached.get(draft.id, frozenset())) for draft in rows],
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
    draft_id: uuid.UUID, user: CurrentUser, db: DB, clock: Clock
) -> SellDraftOut | ListingDestinationOut:
    """PD-4: the owner's draft, or the listing it became."""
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
        (409, "photo_replacement_required"),
    ),
)
def change_draft(
    draft_id: uuid.UUID,
    body: SellDraftPatchIn,
    user: CurrentUser,
    db: DB,
    request: Request,
    clock: Clock,
) -> SellDraftOut:
    """PD-3: save the fields sent, as one revision. A retry of an accepted change returns
    the draft as it is now and changes nothing."""
    require_draft_writes(request)
    now = clock()
    lock_seller(db, user.id)
    sent = body.model_dump(mode="json", exclude_unset=True, exclude={"operation_id"})
    digest = request_digest("change", draft_id, sent)
    earlier = earlier_operation(db, user.id, body.operation_id, digest, now)
    draft = owned_draft(db, draft_id, user, for_update=True)
    if draft.state == SellerDraftState.converted.value:
        raise converted_conflict(db, draft)
    if earlier is not None:
        return draft_out(draft, now, files_out(db, draft, now))
    require_revision(draft, body.expected_revision)
    changed = apply_changes(draft, body, now)
    if body.gallery_order is not None:
        changed = reorder_gallery(db, draft, body.gallery_order, now) or changed
    if changed:
        draft.revision += 1
        draft.updated_at = now
    record_operation(db, user.id, body.operation_id, draft.id, digest, 200, now)
    db.commit()
    return draft_out(draft, now, files_out(db, draft, now))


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
    request: Request,
    expected_revision: Annotated[int, Query(ge=1)],
    operation_id: uuid.UUID,
) -> None:
    """PD-4: the owner removes a draft for good. Never touches a listing. Its files' objects
    go after the commit, through 059G's cleanup."""
    now = clock()
    lock_seller(db, user.id)
    digest = request_digest("delete", draft_id, {"expected_revision": expected_revision})
    if earlier_operation(db, user.id, operation_id, digest, now) is not None:
        return
    draft = owned_draft(db, draft_id, user, for_update=True)
    if draft.state == SellerDraftState.converted.value:
        raise converted_conflict(db, draft)
    require_revision(draft, expected_revision)
    keys = [file.s3_key for file in draft_files(db, draft.id)]
    db.execute(delete(SellerDraftFile).where(SellerDraftFile.draft_id == draft.id))
    owe_cleanup(db, keys, now)
    db.delete(draft)
    record_operation(db, user.id, operation_id, draft.id, digest, 204, now)
    db.commit()
    retire_now(db, request.app.state.file_store, keys)
