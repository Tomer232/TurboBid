"""059G DF-5, DF-6: a private seller draft becomes an ordinary private listing draft, once.

The seller asks for it explicitly once the required terms are saved; a photo may still be
missing. Every rule that applies to a new listing is checked again (the registry reading,
mileage, custom end, ownership, another seller's open listing of the car and the listing
limit), and a failure changes nothing. The listing keeps the draft's ID, values, title
choices and description, and is created and audited as the sell form creates one.

The files move in the same transaction under the same IDs and object keys: gallery files
become staged photos with the draft's review carried over, evidence files become documents
that are read only when the listing is submitted. The draft rows go, so no object is ever
owned twice and the draft cleanup can never reach a moved file. Nothing is checked,
announced or published here: the listing's own submit is still the only way into checking.
"""

from __future__ import annotations

import uuid
from datetime import datetime

from fastapi import APIRouter, Request
from sqlalchemy import delete
from sqlalchemy.orm import Session
from tb_common.errors import ProblemError
from tb_common.openapi import errors

from listing.auth import DB, CurrentUser
from listing.clock import Clock
from listing.draft_gallery import GALLERY, draft_files, gallery_row
from listing.gallery_gate import gallery_state, promote, request_review
from listing.listing_title import LOCALES, title_new_listing
from listing.listings import (
    add_new_listing,
    check_custom_end_in_range,
    check_mileage_against_registry,
    listable_car,
)
from listing.models import (
    Document,
    DocumentCheckStatus,
    DocumentStatus,
    Duration,
    GalleryJobState,
    GalleryReview,
    Listing,
    ListingStatus,
    SellerDraft,
    SellerDraftFile,
    SellerDraftGallery,
    SellerDraftState,
    StagedPhoto,
    User,
)
from listing.registry import LISTABLE_OUTCOMES, LookupOutcome
from listing.schemas import ListingDestinationOut, SellDraftCompleteIn, TitleOverridesIn
from listing.sell_chat import plate_listed_by_another_seller
from listing.seller_draft_operations import earlier_operation, record_operation, request_digest
from listing.seller_draft_rules import missing_terms
from listing.seller_drafts import (
    CONVERTED,
    DISABLED,
    NOT_FOUND,
    REUSED_OPERATION,
    STALE,
    PrivateDraftRoute,
    converted_conflict,
    converted_listing,
    owned_draft,
    require_draft_writes,
    require_revision,
)
from listing.seller_rules import (
    lock_seller,
    require_below_listing_limit,
    require_car_not_already_yours,
)
from listing.settings import Settings

router = APIRouter(tags=["sell drafts"], route_class=PrivateDraftRoute)


def _require_terms(draft: SellerDraft) -> None:
    missing = missing_terms(draft)
    if missing:
        raise ProblemError(
            422,
            "draft_incomplete",
            "Some terms are still missing. The draft is unchanged.",
            errors=[{"field": name, "message": "required"} for name in missing],
        )


def _new_listing(
    db: Session, settings: Settings, owner: User, draft: SellerDraft, now: datetime
) -> Listing:
    """DF-5: the listing the sell form would create from these values, checked again now."""
    _require_terms(draft)
    car = listable_car(db, draft.plate, settings.registry_stale_days)
    check_mileage_against_registry(car, draft.mileage)
    if draft.duration == Duration.custom.value:
        check_custom_end_in_range(draft.custom_ends_at, now, 422)
    require_car_not_already_yours(db, owner.id, draft.plate)
    if plate_listed_by_another_seller(db, draft.plate, owner):
        raise ProblemError(
            409, "plate_already_listed", "This car already has a listing in checking or live."
        )
    require_below_listing_limit(db, owner.id, settings.seller_listing_limit)
    listing = Listing(
        id=draft.id,
        seller_id=owner.id,
        plate=draft.plate,
        car=car,
        car_make=car.get("make_he"),
        car_model=car.get("model_he"),
        car_year=car.get("year"),
        mileage=draft.mileage,
        description_he=draft.description_he or "",
        description_en=draft.description_en or "",
        starting_price=draft.starting_price,
        reserve_price=draft.reserve_price,
        duration=draft.duration,
        custom_ends_at=draft.custom_ends_at,
        status=ListingStatus.draft.value,
        created_at=now,
        updated_at=now,
    )
    overrides = {
        locale: text
        for locale in LOCALES
        if (text := getattr(draft, f"title_override_{locale}")) is not None
    }
    title_new_listing(listing, None, TitleOverridesIn(**overrides) if overrides else None)
    return listing


def _document(file: SellerDraftFile, listing: Listing) -> Document:
    """Evidence keeps its receipt and capture times for the date-sensitive mileage checks.
    It is read when the listing is submitted, never here."""
    return Document(
        id=file.id,
        listing_id=listing.id,
        s3_key=file.s3_key,
        original_filename=file.original_filename,
        content_type=file.content_type,
        size_bytes=file.size_bytes,
        page_count=file.page_count,
        sha256=file.sha256,
        status=DocumentStatus.uploaded.value,
        check_status=DocumentCheckStatus.pending.value,
        check_attempt=0,
        created_at=file.created_at,
        captured_at=file.captured_at,
        submitted_at=None,
    )


def _carried_review(
    listing: Listing, gallery: list[SellerDraftFile], draft_row: SellerDraftGallery | None
) -> GalleryReview:
    """DF-4: the draft's review, job and attempt number included, so a decision for the
    unchanged set applies at once and a review still running stores its result here."""
    row = GalleryReview(
        listing_id=listing.id,
        photo_ids=[file.id for file in gallery],
        order_revision=0,
        state=GalleryJobState.idle.value,
        attempts=0,
        updated_at=listing.created_at,
    )
    if draft_row is not None:
        for name in (
            "state",
            "requested_revision",
            "not_before",
            "attempts",
            "attempted_at",
            "decided_revision",
            "decisions",
            "paint_inputs",
            "paint_review",
        ):
            setattr(row, name, getattr(draft_row, name))
    return row


def _transfer_files(
    db: Session, settings: Settings, draft: SellerDraft, listing: Listing, now: datetime
) -> None:
    """DF-6: every file moves under its ID and object key, and its draft row goes."""
    files = draft_files(db, draft.id)
    gallery = [file for file in files if file.purpose == GALLERY]
    for file in files:
        if file.purpose == GALLERY:
            db.add(
                StagedPhoto(
                    id=file.id,
                    listing_id=listing.id,
                    s3_key=file.s3_key,
                    content_type=file.content_type,
                    size_bytes=file.size_bytes,
                    created_at=file.created_at,
                )
            )
        else:
            db.add(_document(file, listing))
    draft_row = gallery_row(db, draft.id)
    db.execute(delete(SellerDraftFile).where(SellerDraftFile.draft_id == draft.id))
    if draft_row is not None:
        db.delete(draft_row)
    if not gallery:
        return
    # The row exists even with the review off, so the gate holds these files private.
    row = _carried_review(listing, gallery, draft_row)
    db.add(row)
    db.flush()
    if not settings.gallery_review_enabled:
        return
    state = gallery_state(db, listing, row, now)
    if state.block is None:
        promote(db, listing, row, now)
    elif row.requested_revision != state.revision:
        # The vehicle evidence changed since the draft's review: one review of the new set.
        request_review(db, listing, row, state.revision, now, settings.gallery_review_settle_ms)


def convert_draft(
    db: Session, settings: Settings, owner: User, draft: SellerDraft, now: datetime
) -> Listing:
    """The whole conversion in the caller's transaction; the caller commits."""
    listing = _new_listing(db, settings, owner, draft, now)
    add_new_listing(db, settings, listing)
    db.flush()
    _transfer_files(db, settings, draft, listing, now)
    draft.state = SellerDraftState.converted.value
    draft.revision += 1
    draft.updated_at = now
    return listing


@router.post(
    "/sell/drafts/{draft_id}/complete",
    status_code=201,
    response_model=ListingDestinationOut,
    responses=errors(
        (401, "not_authenticated"),
        NOT_FOUND,
        STALE,
        CONVERTED,
        REUSED_OPERATION,
        DISABLED,
        (422, "draft_incomplete"),
        (422, "mileage_below_registry"),
        (422, "custom_end_out_of_range"),
        *[(422, o.value) for o in LookupOutcome if o not in LISTABLE_OUTCOMES],
        (409, "car_already_yours"),
        (409, "plate_already_listed"),
        (409, "listing_limit_reached"),
    ),
)
def complete_draft(
    draft_id: uuid.UUID,
    body: SellDraftCompleteIn,
    user: CurrentUser,
    db: DB,
    request: Request,
    clock: Clock,
) -> ListingDestinationOut:
    """DF-5: the draft becomes a private listing draft under the same ID. A retry answers
    that listing; another request on a converted draft gets 409 `draft_converted` naming it.
    Submitting the listing stays a separate, explicit step."""
    require_draft_writes(request)
    now = clock()
    lock_seller(db, user.id)
    digest = request_digest("complete", draft_id, {"expected_revision": body.expected_revision})
    earlier = earlier_operation(db, user.id, body.operation_id, digest, now)
    draft = owned_draft(db, draft_id, user, for_update=True)
    if draft.state == SellerDraftState.converted.value:
        if earlier is not None:
            return converted_listing(db, draft)
        raise converted_conflict(db, draft)
    require_revision(draft, body.expected_revision)
    listing = convert_draft(db, request.app.state.settings, user, draft, now)
    record_operation(db, user.id, body.operation_id, draft.id, digest, 201, now)
    db.commit()
    return ListingDestinationOut(id=listing.id, status=listing.status)
