"""Listings: create, edit, delete, submit, read, browse, and the internal status transitions."""

from __future__ import annotations

import uuid
from collections.abc import Sequence
from datetime import UTC, datetime, timedelta
from typing import Annotated, Any, Literal

from fastapi import APIRouter, Path, Query, Request, Response
from sqlalchemy import Select, func, or_, select, text, update
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session
from tb_common.colour_review import ColourCheckOut
from tb_common.errors import ProblemError
from tb_common.openapi import errors
from tb_common.request_id import get_request_id

from listing import badge_rules, publication
from listing.auction_rules import (
    MAXIMUM_RESERVE_PRICE,
    MAXIMUM_STARTING_PRICE,
    MINIMUM_STARTING_PRICE,
    minimum_bid,
    reserve_met,
    reserve_price_too_high,
    starting_price_problem,
)
from listing.auth import DB, CurrentUser, OptionalUser
from listing.badge_action_store import evaluation_revision, owner_actions
from listing.check_attempts import CheckAttempt, require_current_attempt
from listing.clock import Clock
from listing.colour_checks import current_check, listing_photos, load_colour_evidence
from listing.events import add_event as add_event
from listing.events import announce_photo_change
from listing.facts import replace_submission_facts, submission_licence_block
from listing.gallery import cover_refs, photo_refs
from listing.gallery_gate import (
    current_row,
    gate_applies,
    live_transition_block,
    owner_view,
    submission_block,
)
from listing.listing_deletion import (
    delete_listing_rows,
    remove_agent_data,
    remove_listing_files,
    stored_file_keys,
)
from listing.listing_evidence import (
    badge_colours,
    badge_out,
    check_only_ids,
    public_badges,
    public_documents,
    public_facts,
    seller_badges,
    seller_documents,
    with_registry_history,
    without_check_only_sources,
)
from listing.listing_filters import contains, filter_conditions
from listing.listing_title import automatic_title, retitle_listing, title_new_listing
from listing.mileage_review import review_for
from listing.model_stats import listing_model_stats, model_ref
from listing.models import (
    PLATE_LOCK_INDEX,
    PLATE_LOCKING_STATUSES,
    BadgeName,
    BodyType,
    Document,
    DocumentCheckStatus,
    DocumentType,
    Duration,
    Fuel,
    Gearbox,
    Listing,
    ListingColourReview,
    ListingStatus,
    ListingStatusEvent,
    MileageLabel,
    Outbox,
    Publication,
    PublicEventType,
    User,
)
from listing.public_events import listing_live_payload, record_public_event
from listing.registry import LISTABLE_OUTCOMES, LookupOutcome, lookup_plate, normalize_plate
from listing.schemas import (
    BadgeColourOut,
    BadgeOut,
    FindFilters,
    InternalListingOut,
    ListingCreateIn,
    ListingDetailOut,
    ListingIdsOut,
    ListingOut,
    ListingPage,
    ListingPatchIn,
    LocalizedText,
    LocalizedTitleSource,
    PhotoRef,
    SellerBadgeOut,
    SellerListingDetailOut,
    SellerListingOut,
    SellerListingPage,
    TransitionIn,
    WinnerRef,
)
from listing.seller_rules import (
    lock_seller,
    require_below_listing_limit,
    require_car_not_already_yours,
    require_no_open_draft,
)
from listing.settings import Settings
from listing.vehicle_history import check_history

router = APIRouter(tags=["listings"])
internal_router = APIRouter(tags=["internal"])

DURATIONS = {
    "10m": timedelta(minutes=10),
    "1h": timedelta(hours=1),
    "24h": timedelta(hours=24),
    "7d": timedelta(days=7),
    "30d": timedelta(days=30),
}
# Spec 021 LS-10, LS-11: a custom end lies 10 minutes to 30 days ahead, and an auction that
# goes live late still runs at least the shortest time.
CUSTOM_END_MIN_AHEAD = timedelta(minutes=10)
CUSTOM_END_MAX_AHEAD = timedelta(days=30)

PUBLIC_STATUSES = {ListingStatus.live.value, ListingStatus.closed.value}
EDITABLE_STATUSES = {ListingStatus.draft.value, ListingStatus.check_failed.value}
SUBMITTABLE_STATUSES = EDITABLE_STATUSES

# L-5.a: transitions the worker may request. Submit (to checking) is the seller's route;
# closing is POST /internal/v1/listings/{id}/close (spec 002 L-live).
INTERNAL_TRANSITIONS: dict[str, set[str]] = {
    ListingStatus.checking.value: {ListingStatus.live.value, ListingStatus.check_failed.value},
}

LISTING_CREATED = "listing.created"
LISTING_LIVE = "listing.live"
LISTING_CHECK_FAILED = "listing.check_failed"


def utcnow() -> datetime:
    return datetime.now(UTC)


# ---------- shaping responses ----------


def car_without_vin(car: dict[str, Any]) -> dict[str, Any]:
    """043 GD-5: buyers never see a VIN, including the registry's."""
    return {name: value for name, value in car.items() if name != "vin"}


def public_view(
    listing: Listing,
    seller: User,
    now: datetime,
    winner: User | None = None,
    *,
    photos: list[PhotoRef],
    badges: list[BadgeColourOut],
) -> ListingOut:
    sold_to = winner if winner is not None and winner.id == listing.winner_id else None
    return ListingOut(
        evaluation_revision=badges[0].snapshot_revision if badges else None,
        id=listing.id,
        seller={"id": seller.id, "display_name": seller.display_name},
        plate=listing.plate,
        car=car_without_vin(listing.car),
        needs_odometer_photo=bool(listing.car.get("needs_odometer_photo")),
        mileage=listing.mileage,
        title=LocalizedText(he=listing.title_he, en=listing.title_en),
        title_source=LocalizedTitleSource(he=listing.title_source_he, en=listing.title_source_en),
        description=LocalizedText(he=listing.description_he, en=listing.description_en),
        starting_price=listing.starting_price,
        has_reserve=listing.reserve_price is not None,
        duration=listing.duration,
        status=listing.status,
        ends_at=listing.ends_at,
        created_at=listing.created_at,
        current_price=listing.current_price,
        bid_count=listing.bid_count or 0,
        minimum_bid=minimum_bid(listing.starting_price, listing.current_price),
        server_time=now,
        reserve_met=reserve_met(listing.reserve_price, listing.current_price),
        outcome=listing.outcome,
        final_price=listing.final_price,
        winner=WinnerRef(display_name=sold_to.display_name) if sold_to is not None else None,
        photos=photos,
        badges=badges,
        mileage_label=listing.advertised_mileage_label,
        registry_data_date=listing.registry_data_date,
    )


def _fields(model: ListingOut) -> dict[str, Any]:
    return {name: getattr(model, name) for name in type(model).model_fields}


def seller_view(
    listing: Listing,
    seller: User,
    now: datetime,
    winner: User | None = None,
    *,
    photos: list[PhotoRef],
    badges: list[BadgeColourOut],
) -> SellerListingOut:
    show_reason = listing.status == ListingStatus.check_failed.value
    public = public_view(listing, seller, now, winner, photos=photos, badges=badges)
    return SellerListingOut(
        **_fields(public) | {"car": listing.car},
        reserve_price=listing.reserve_price,
        status_reason=listing.status_reason if show_reason else None,
        custom_ends_at=listing.custom_ends_at,
        title_automatic=LocalizedText(
            he=automatic_title(listing.car, "he"), en=automatic_title(listing.car, "en")
        ),
    )


def mileage_nudges(mileage_label: str | None) -> list[str]:
    """052: only a current photo verifies mileage."""
    if mileage_label == MileageLabel.seller_reported.value:
        return [DocumentType.odometer_photo.value]
    return []


def detail_view(
    db: Session,
    listing: Listing,
    seller: User,
    viewer: User | None,
    now: datetime,
    stale_days: int,
    winner: User | None = None,
) -> ListingDetailOut | SellerListingDetailOut:
    """One listing with its evidence: the seller's view for the seller (spec 006a V-1, V-2)."""
    photos = photo_refs(db, listing.id)
    model_stats = listing_model_stats(db, listing.car, stale_days)
    colour_check, refreshed_badges = _colour_detail(db, listing, photos, now)
    if viewer is not None and viewer.id == listing.seller_id:
        summary = seller_view(listing, seller, now, winner, photos=photos, badges=[])
        badges = seller_badges(db, listing.id)
        return SellerListingDetailOut(
            **_fields(summary)
            | {
                "evaluation_revision": evaluation_revision(db, listing.id),
                "badges": refreshed_badges if badges and refreshed_badges is not None else badges,
            },
            documents=seller_documents(db, listing.id, now),
            colour_check=colour_check,
            facts=public_facts(db, listing.id, for_seller=True),
            model_stats=model_stats,
            mileage_review=review_for(db, listing, now),
            mileage_nudges=mileage_nudges(listing.advertised_mileage_label),
            badge_actions=owner_actions(db, listing.id),
            gallery_review=(
                owner_view(db, listing, now) if db.info["settings"].gallery_review_enabled else None
            ),
        )
    summary = public_view(listing, seller, now, winner, photos=photos, badges=[])
    badges = public_badges(db, listing.id)
    if badges and refreshed_badges is not None:
        badges = without_check_only_sources(
            [BadgeOut.model_validate(badge.model_dump()) for badge in refreshed_badges],
            check_only_ids(db, listing.id),
        )
    return ListingDetailOut(
        **_fields(summary)
        | {
            "badges": badges,
            "evaluation_revision": badges[0].snapshot_revision if badges else None,
        },
        documents=public_documents(db, listing.id),
        colour_check=colour_check,
        facts=public_facts(db, listing.id),
        model_stats=model_stats,
    )


def _colour_detail(
    db: Session, listing: Listing, photos: list[PhotoRef], now: datetime
) -> tuple[ColourCheckOut | None, list[SellerBadgeOut] | None]:
    if listing.status == ListingStatus.draft.value:
        return None, None
    sources, inputs = load_colour_evidence(
        db, listing.id, now.date(), photo_ids=(photo.id for photo in photos)
    )
    cached = db.get(ListingColourReview, listing.id)
    check = current_check(sources, cached)
    if (
        publication.mode(db) == "live"
        or cached is None
        or cached.evidence == sources.key()
        or listing.status == ListingStatus.closed
    ):
        return check, None
    # A photo or accepted licence changed after the last worker evaluation.
    result = badge_rules.evaluate(with_registry_history(db, listing.plate, inputs))
    return check, [badge_out(badge) for badge in result.badges]


def winners_of(db: Session, listings: list[Listing]) -> dict[uuid.UUID, User]:
    """The winners of closed, sold listings, by user id, in one query."""
    ids = {listing.winner_id for listing in listings if listing.winner_id is not None}
    if not ids:
        return {}
    return {user.id: user for user in db.scalars(select(User).where(User.id.in_(ids)))}


def winner_of(db: Session, listing: Listing) -> User | None:
    return db.get(User, listing.winner_id) if listing.winner_id is not None else None


def colours_of(db: Session, listing: Listing) -> list[BadgeColourOut]:
    return badge_colours(db, [listing.id]).get(listing.id, [])


def load_seller_view(
    db: Session, listing: Listing, seller: User, now: datetime, winner: User | None = None
) -> SellerListingOut:
    """The seller's view of one listing, with its photos and badge colours loaded."""
    return seller_view(
        listing,
        seller,
        now,
        winner,
        photos=photo_refs(db, listing.id),
        badges=colours_of(db, listing),
    )


# ---------- helpers ----------


def plate_or_422(raw: str) -> str:
    plate = normalize_plate(raw)
    if plate is None:
        raise ProblemError(
            422, "invalid_plate", "A plate is 7 or 8 digits; dashes and spaces are ignored."
        )
    return plate


def listable_car(db: Session, plate: str, stale_days: int) -> dict[str, Any]:
    """The registry's car card for a plate that may be listed (L-3.a); the other four
    outcomes are refused, each with its own code."""
    result = lookup_plate(db, plate, stale_days)
    if result.outcome not in LISTABLE_OUTCOMES:
        raise ProblemError(422, result.outcome.value, "The plate cannot be listed.")
    return result.car or {}


def below_registry_reading(car: dict[str, Any], mileage: int) -> bool:
    """Spec 021 LS-8 (L-16), shared with the sell chat (spec 024 SL-5.8)."""
    last_test_km = car.get("last_test_km")
    return last_test_km is not None and mileage < last_test_km


def reserve_below_start(starting_price: int, reserve_price: int | None) -> bool:
    return reserve_price is not None and reserve_price < starting_price


def check_mileage_against_registry(car: dict[str, Any], mileage: int) -> None:
    """Spec 021 LS-8 (L-16): a mileage below the registry's last test reading is refused."""
    if below_registry_reading(car, mileage):
        raise ProblemError(
            422,
            "mileage_below_registry",
            "The mileage is below the registry's reading at the last test.",
            extra={
                "last_test_km": car["last_test_km"],
                "last_test_date": car.get("last_test_date"),
            },
        )


def require_custom_end_matches(duration: str, custom_ends_at: datetime | None) -> None:
    """LS-9: a custom end is required with duration `custom` and refused with any other."""
    if (duration == Duration.custom.value) == (custom_ends_at is not None):
        return
    message = "required" if duration == Duration.custom.value else "only_with_custom_duration"
    raise ProblemError(
        422,
        "validation_error",
        "custom_ends_at is set exactly when duration is custom.",
        errors=[{"field": "custom_ends_at", "message": message}],
    )


def check_custom_end_in_range(custom_ends_at: datetime, now: datetime, status: int) -> None:
    """LS-10: 422 on create and edit, 409 on submit."""
    if not CUSTOM_END_MIN_AHEAD <= custom_ends_at - now <= CUSTOM_END_MAX_AHEAD:
        raise ProblemError(
            status,
            "custom_end_out_of_range",
            "The auction must end between 10 minutes and 30 days from now.",
        )


def patched_custom_end(listing: Listing, body: ListingPatchIn, now: datetime) -> datetime | None:
    """The custom end after an edit: the one sent, else the stored one while the duration
    stays `custom`, else none."""
    duration = body.duration or listing.duration
    sent = "custom_ends_at" in body.model_fields_set
    if sent:
        custom_ends_at = body.custom_ends_at
    elif duration == Duration.custom.value:
        custom_ends_at = listing.custom_ends_at
    else:
        custom_ends_at = None
    require_custom_end_matches(duration, custom_ends_at)
    if sent and custom_ends_at is not None:
        check_custom_end_in_range(custom_ends_at, now, 422)
    return custom_ends_at


def auction_end(listing: Listing, live_at: datetime) -> datetime:
    """L-4: a fixed duration runs from going live; a custom end is kept unless the check
    ran so long that less than the shortest auction is left (LS-11)."""
    if listing.duration == Duration.custom.value:
        return max(listing.custom_ends_at, live_at + CUSTOM_END_MIN_AHEAD)
    return live_at + DURATIONS[listing.duration]


def _check_reserve(starting_price: int, reserve_price: int | None) -> None:
    if reserve_below_start(starting_price, reserve_price):
        raise ProblemError(
            422, "reserve_below_start", "reserve_price must be at least starting_price."
        )


_STARTING_PRICE_PROBLEMS = {
    "starting_price_too_low": (
        "The starting price is below the minimum.",
        {"minimum_starting_price": MINIMUM_STARTING_PRICE},
    ),
    "starting_price_too_high": (
        "The starting price is above the maximum.",
        {"maximum_starting_price": MAXIMUM_STARTING_PRICE},
    ),
}


def _check_starting_price(starting_price: int) -> None:
    """L-20 (spec 044 SP-2): 500 to 5,000,000 NIS."""
    code = starting_price_problem(starting_price)
    if code is not None:
        detail, bound = _STARTING_PRICE_PROBLEMS[code]
        raise ProblemError(422, code, detail, extra=bound)


def _check_reserve_cap(reserve_price: int | None) -> None:
    """L-20 (spec 044 SP-3): at most 5,000,000 NIS."""
    if reserve_price_too_high(reserve_price):
        raise ProblemError(
            422,
            "reserve_price_too_high",
            "The reserve price is above the maximum.",
            extra={"maximum_reserve_price": MAXIMUM_RESERVE_PRICE},
        )


def record_status(
    db: Session,
    listing: Listing,
    from_status: str | None,
    to_status: str,
    reason: dict,
    at: datetime | None = None,
) -> None:
    db.add(
        ListingStatusEvent(
            id=uuid.uuid4(),
            listing_id=listing.id,
            from_status=from_status,
            to_status=to_status,
            reason=reason,
            created_at=at or utcnow(),
        )
    )


def load_for_update(
    db: Session, listing_id: uuid.UUID, not_found_code: str = "listing_not_found"
) -> Listing:
    listing = db.scalar(
        select(Listing)
        .where(Listing.id == listing_id)
        .with_for_update()
        .execution_options(populate_existing=True)
    )
    if listing is None:
        raise ProblemError(404, not_found_code, "No such listing.")
    return listing


def owned_for_update(
    db: Session, listing_id: uuid.UUID, user: User, not_found_code: str = "listing_not_found"
) -> Listing:
    """The listing, locked for this transaction; 403 not_owner for anyone but the seller."""
    listing = load_for_update(db, listing_id, not_found_code)
    if listing.seller_id != user.id:
        raise ProblemError(403, "not_owner", "Only the seller may do this.")
    return listing


def _is_plate_lock_violation(exc: IntegrityError) -> bool:
    diag = getattr(exc.orig, "diag", None)
    return getattr(diag, "constraint_name", None) == PLATE_LOCK_INDEX


def _plate_taken(db: Session, plate: str, other_than: uuid.UUID) -> bool:
    return (
        db.scalar(
            select(Listing.id).where(
                Listing.plate == plate,
                Listing.status.in_(PLATE_LOCKING_STATUSES),
                Listing.id != other_than,
            )
        )
        is not None
    )


def _plate_taken_error() -> ProblemError:
    return ProblemError(
        409, "plate_already_listed", "This car already has a listing in checking or live."
    )


# ---------- public routes ----------


@router.post(
    "/listings",
    status_code=201,
    response_model=SellerListingOut,
    responses=errors(
        (401, "not_authenticated"),
        (422, "validation_error"),
        (422, "invalid_plate"),
        (422, "starting_price_too_low"),
        (422, "starting_price_too_high"),
        (422, "reserve_price_too_high"),
        (422, "reserve_below_start"),
        (422, "mileage_below_registry"),
        (422, "custom_end_out_of_range"),
        *[(422, o.value) for o in LookupOutcome if o not in LISTABLE_OUTCOMES],
        (409, "car_already_yours"),
        (409, "draft_exists"),
        (409, "listing_limit_reached"),
    ),
)
def create_listing(
    body: ListingCreateIn, user: CurrentUser, db: DB, request: Request, clock: Clock
) -> SellerListingOut:
    settings = request.app.state.settings
    plate = plate_or_422(body.plate)
    _check_starting_price(body.starting_price)
    _check_reserve_cap(body.reserve_price)
    _check_reserve(body.starting_price, body.reserve_price)
    require_custom_end_matches(body.duration, body.custom_ends_at)
    if body.custom_ends_at is not None:
        check_custom_end_in_range(body.custom_ends_at, clock(), 422)
    lock_seller(db, user.id)  # SL-1, SL-2: held until the listing is committed
    require_car_not_already_yours(db, user.id, plate)
    require_no_open_draft(db, user.id, plate)  # 059F PD-2: one destination per car
    require_below_listing_limit(db, user.id, settings.seller_listing_limit)
    car = listable_car(db, plate, settings.registry_stale_days)
    check_mileage_against_registry(car, body.mileage)
    now = utcnow()
    listing = Listing(
        id=uuid.uuid4(),
        seller_id=user.id,
        plate=plate,
        car=car,
        car_make=car.get("make_he"),
        car_model=car.get("model_he"),
        car_year=car.get("year"),
        mileage=body.mileage,
        description_he=body.description.he,
        description_en=body.description.en,
        starting_price=body.starting_price,
        reserve_price=body.reserve_price,
        duration=body.duration,
        custom_ends_at=body.custom_ends_at,
        status=ListingStatus.draft.value,
        created_at=now,
        updated_at=now,
    )
    title_new_listing(listing, body.title, body.title_overrides)
    add_new_listing(db, settings, listing)
    db.commit()
    return seller_view(listing, user, clock(), photos=[], badges=[])


def add_new_listing(db: Session, settings: Settings, listing: Listing) -> None:
    """The creation every new draft listing gets, the sell form's and 059G's conversion
    alike: the row, its history origin and its `created` status event. The caller commits."""
    db.add(listing)
    if settings.history_origin is not None:
        db.flush()
        db.execute(
            text("INSERT INTO listing.history_listings (listing_id, origin) VALUES (:id, :origin)"),
            {"id": listing.id, "origin": settings.history_origin},
        )
    record_status(db, listing, None, ListingStatus.draft.value, {"code": "created"})


@router.patch(
    "/listings/{listing_id}",
    response_model=SellerListingOut,
    responses=errors(
        (401, "not_authenticated"),
        (403, "not_owner"),
        (404, "listing_not_found"),
        (409, "listing_not_editable"),
        (422, "validation_error"),
        (422, "starting_price_too_low"),
        (422, "starting_price_too_high"),
        (422, "reserve_price_too_high"),
        (422, "reserve_below_start"),
        (422, "mileage_below_registry"),
        (422, "custom_end_out_of_range"),
    ),
)
def patch_listing(
    listing_id: uuid.UUID, body: ListingPatchIn, user: CurrentUser, db: DB, clock: Clock
) -> SellerListingOut:
    listing = owned_for_update(db, listing_id, user)
    if listing.status not in EDITABLE_STATUSES:
        raise ProblemError(
            409, "listing_not_editable", "Only draft and check_failed listings can be edited."
        )
    changes = body.model_dump(exclude_unset=True)
    not_nullable = (
        "mileage",
        "title",
        "title_overrides",
        "description",
        "starting_price",
        "duration",
    )
    for field in not_nullable:
        if field in changes and changes[field] is None:
            raise ProblemError(
                422,
                "validation_error",
                "This field cannot be null.",
                errors=[{"field": field, "message": "null_not_allowed"}],
            )
    if body.mileage is not None:  # LS-8: against the snapshot stored on the listing
        check_mileage_against_registry(listing.car, body.mileage)
        listing.mileage_receipt = None
    if "starting_price" in changes:  # SP-6: a stored price is never re-judged
        _check_starting_price(changes["starting_price"])
    if "reserve_price" in changes:
        _check_reserve_cap(changes["reserve_price"])
    starting = changes.get("starting_price", listing.starting_price)
    reserve = changes.get("reserve_price", listing.reserve_price)
    _check_reserve(starting, reserve)
    listing.custom_ends_at = patched_custom_end(listing, body, clock())
    for field in ("mileage", "starting_price", "reserve_price", "duration"):
        if field in changes:
            setattr(listing, field, changes[field])
    retitle_listing(listing, body.title, body.title_overrides)
    if body.description is not None:
        listing.description_he, listing.description_en = body.description.he, body.description.en
    listing.updated_at = utcnow()
    db.commit()
    return load_seller_view(db, listing, user, clock())


@router.delete(
    "/listings/{listing_id}",
    status_code=204,
    responses=errors(
        (401, "not_authenticated"),
        (403, "not_owner"),
        (404, "listing_not_found"),
    ),
)
def delete_listing(listing_id: uuid.UUID, user: CurrentUser, db: DB, request: Request) -> None:
    """The seller deletes the listing for good, in any status, bids and all. Its files and
    agent-service data are removed after the commit, best effort."""
    listing = owned_for_update(db, listing_id, user)
    file_keys = stored_file_keys(db, listing.id)
    delete_listing_rows(db, listing.id)
    db.commit()
    remove_listing_files(request.app.state.file_store, file_keys)
    remove_agent_data(request.app.state.agent_client, listing_id)


@router.post(
    "/listings/{listing_id}/submit",
    status_code=202,
    response_model=SellerListingOut,
    responses=errors(
        (401, "not_authenticated"),
        (403, "not_owner"),
        (404, "listing_not_found"),
        (409, "invalid_transition"),
        (409, "photo_required"),
        (409, "photo_review_pending"),
        (409, "photo_review_unavailable"),
        (409, "photo_reference_required"),
        (409, "photo_replacement_required"),
        (409, "plate_already_listed"),
        (409, "custom_end_out_of_range"),
        (409, "listing_limit_reached"),
    ),
)
def submit_listing(
    listing_id: uuid.UUID, user: CurrentUser, db: DB, request: Request, clock: Clock
) -> SellerListingOut:
    return submit(db, listing_id, user, clock(), request.app.state.settings)


def _require_accepted_gallery(
    db: Session, listing: Listing, settings: Settings, now: datetime
) -> None:
    """056 J2: every proposed photo accepted, a surviving reference and an accepted
    exterior first. A review queued here is committed before the refusal."""
    block = submission_block(db, listing, settings, now)
    if block is None:
        return
    code, photo_ids = block
    db.commit()
    detail = {
        "photo_required": "Add at least one photo before submitting.",
        "photo_review_pending": "The photos are still being reviewed.",
        "photo_review_unavailable": "The photo review is unavailable; retry it.",
        "photo_reference_required": "Add a clear exterior photo of this car.",
        "photo_replacement_required": "Replace the photos that cannot be shown.",
    }[code]
    raise ProblemError(409, code, detail, extra={"photo_ids": [str(pid) for pid in photo_ids]})


def submit(
    db: Session, listing_id: uuid.UUID, user: User, now: datetime, settings: Settings
) -> SellerListingOut:
    """L-6.a: status, status event and outbox row in one transaction (ADR 001)."""
    lock_seller(db, user.id)  # SL-1: before the listing's row lock, held until the commit
    listing = owned_for_update(db, listing_id, user)
    if listing.status not in SUBMITTABLE_STATUSES:
        raise ProblemError(
            409, "invalid_transition", f"Cannot submit a listing in {listing.status}."
        )
    if listing.duration == Duration.custom.value:  # LS-10: the end may have come too close
        check_custom_end_in_range(listing.custom_ends_at, now, 409)
    photos = photo_refs(db, listing.id)
    if not photos and not gate_applies(settings, current_row(db, listing.id)):  # L-11.b
        raise ProblemError(409, "photo_required", "Add at least one photo before submitting.")
    _require_accepted_gallery(db, listing, settings, now)
    require_below_listing_limit(db, user.id, settings.seller_listing_limit)
    if _plate_taken(db, listing.plate, listing.id):
        raise _plate_taken_error()
    old = listing.status
    listing.mileage_receipt = None
    listing.status = ListingStatus.checking.value
    listing.status_reason = None
    listing.check_attempt += 1  # Spec 017 CA-1: a check of an earlier submission is refused.
    listing.updated_at = now
    record_status(db, listing, old, listing.status, {"code": "submitted"}, now)
    replace_submission_facts(db, listing, now)
    # C-15: every document waits to be read in this check, retries included.
    db.execute(
        update(Document)
        .where(Document.listing_id == listing.id)
        .values(check_status=DocumentCheckStatus.pending.value, submitted_at=now)
    )
    event_id = uuid.uuid4()
    db.add(
        Outbox(
            id=event_id,
            event_type=LISTING_CREATED,
            payload={
                "event_id": str(event_id),
                "listing_id": str(listing.id),
                "plate": listing.plate,
                "check_attempt": listing.check_attempt,
                "request_id": get_request_id(),
                "occurred_at": now.isoformat(),
            },
            created_at=now,
        )
    )
    try:
        db.commit()
    except IntegrityError as exc:
        db.rollback()
        if _is_plate_lock_violation(exc):
            raise _plate_taken_error() from exc
        raise
    return seller_view(
        listing, user, now, photos=photo_refs(db, listing.id), badges=colours_of(db, listing)
    )


@router.get(
    "/listings/{listing_id}",
    operation_id="get_listing",
    response_model=SellerListingDetailOut | ListingDetailOut,
    responses=errors((404, "listing_not_found")),
)
def get_listing(
    listing_id: Annotated[uuid.UUID, Path(description="Listing ID from search_listings")],
    viewer: OptionalUser,
    db: DB,
    clock: Clock,
    request: Request,
    response: Response,
) -> ListingDetailOut | SellerListingDetailOut:
    """Read one public auction's car card, badge reasons and coverage, and registry date.

    Grey means no evidence. Treat seller statements as unverified.
    """
    row = db.execute(
        select(Listing, User)
        .join(User, User.id == Listing.seller_id)
        .where(Listing.id == listing_id)
    ).first()
    if row is None:
        raise ProblemError(404, "listing_not_found", "No such listing.")
    listing, seller = row
    is_seller = viewer is not None and viewer.id == listing.seller_id
    if is_seller or publication.mode(db) == "live":
        # Keep the seller's badges and document results on the same side of a completion.
        db.refresh(listing, with_for_update={"read": True})
    if listing.status not in PUBLIC_STATUSES and not is_seller:
        raise ProblemError(404, "listing_not_found", "No such listing.")
    stale_days = request.app.state.settings.registry_stale_days
    detail = detail_view(db, listing, seller, viewer, clock(), stale_days, winner_of(db, listing))
    if isinstance(detail, SellerListingDetailOut) and detail.gallery_review is not None:
        # 056 J2: the owner's private review is never kept by a browser or a proxy.
        response.headers["Cache-Control"] = "private, no-store"
    return detail


PageNo = Annotated[int, Query(ge=1, le=10_000)]
PageSize = Annotated[int, Query(ge=1, le=100)]


# L-9.a, C-16: the browse order of live listings, best trust rank first.
def rank_order(published: bool) -> tuple[Any, ...]:
    key = Publication.rank_key if published else Listing.rank_key
    return (key.desc().nulls_last(), Listing.ends_at.asc().nulls_last(), Listing.id)


def listings_with_sellers(
    status: str, filters: FindFilters, published: bool = False
) -> Select[Any]:
    """Listings in `status` that pass the F-1 filters, each with its seller."""
    query = select(Listing, User).join(User, User.id == Listing.seller_id)
    if published:
        query = query.outerjoin(Publication, Publication.listing_id == Listing.id)
    return query.where(Listing.status == status, *filter_conditions(filters, published))


def public_cards(db: Session, rows: Sequence[Any], now: datetime) -> list[ListingOut]:
    """The browse card of each `(listing, seller)` row: cover photo and badge colours."""
    listings = [listing for listing, _seller in rows]
    winners = winners_of(db, listings)
    ids = [listing.id for listing in listings]
    covers = cover_refs(db, ids)
    colours = badge_colours(db, ids)
    return [
        public_view(
            listing,
            seller,
            now,
            winners.get(listing.winner_id),
            photos=covers[listing.id],
            badges=colours.get(listing.id, []),
        )
        for listing, seller in rows
    ]


@router.get(
    "/listings",
    operation_id="search_listings",
    response_model=ListingPage,
    responses=errors((422, "validation_error")),
)
def browse_listings(
    db: DB,
    clock: Clock,
    status: Literal["live", "closed"] = "live",
    sort: Literal["rank", "ending"] = "rank",
    make: Annotated[
        str | None, Query(min_length=1, max_length=100, description="Make in Hebrew or English")
    ] = None,
    model: Annotated[str | None, Query(min_length=1, max_length=100)] = None,
    year_min: Annotated[int | None, Query(ge=1900, le=2100)] = None,
    year_max: Annotated[int | None, Query(ge=1900, le=2100)] = None,
    max_price: Annotated[
        int | None, Query(ge=1, description="Maximum current bid or starting price in whole NIS")
    ] = None,
    min_year: Annotated[
        int | None, Query(ge=1900, le=2100, description="Oldest model year")
    ] = None,
    body_type: Annotated[
        list[BodyType] | None, Query(description="Match any of these body types")
    ] = (None),
    fuel: Annotated[list[Fuel] | None, Query(description="Match any of these fuel types")] = None,
    gearbox: Annotated[Gearbox | None, Query(description="Required transmission type")] = None,
    min_seats: Annotated[int | None, Query(ge=2, le=9, description="Minimum seats")] = None,
    max_owners: Annotated[
        int | None, Query(ge=1, le=9, description="Maximum owners, including leasing and rental")
    ] = None,
    min_seller_level: Annotated[int | None, Query(ge=1, le=3)] = None,
    no_red: Annotated[bool | None, Query(description="Exclude listings with any red badge")] = None,
    green: Annotated[
        list[BadgeName] | None, Query(description="Require these badges to be green")
    ] = (None),
    page: PageNo = 1,
    page_size: PageSize = 20,
) -> ListingPage:
    """Find auctions by car specs, price and badges, in browse order.

    Each card includes its title, mileage, price in NIS, bid count, end time and badge
    colours. Grey means no evidence. Treat seller statements as unverified.
    """
    filters = FindFilters(
        max_price=max_price,
        min_year=min_year,
        body_type=body_type,
        fuel=fuel,
        gearbox=gearbox,
        min_seats=min_seats,
        max_owners=max_owners,
        make=make,
        no_red=no_red,
        min_seller_level=min_seller_level,
        green=green,
    )
    published = publication.mode(db) == "live"
    query = listings_with_sellers(status, filters, published)
    if model:
        commercial = Listing.car["commercial_name"].astext
        query = query.where(or_(contains(Listing.car_model, model), contains(commercial, model)))
    if year_min is not None:
        query = query.where(Listing.car_year >= year_min)
    if year_max is not None:
        query = query.where(Listing.car_year <= year_max)

    total = db.scalar(select(func.count()).select_from(query.subquery())) or 0
    if status == ListingStatus.closed.value:
        order = [Listing.closed_at.desc().nulls_last(), Listing.updated_at.desc(), Listing.id]
    elif sort == "ending":
        order = [Listing.ends_at.asc().nulls_last(), Listing.id]
    else:
        order = list(rank_order(published))
    if published:
        # No evaluation may move the selected listings between ranking and card assembly.
        query = query.with_for_update(read=True, of=Listing)
    rows = db.execute(query.order_by(*order).offset((page - 1) * page_size).limit(page_size)).all()
    return ListingPage(
        items=public_cards(db, rows, clock()), page=page, page_size=page_size, total=total
    )


@router.get(
    "/users/me/listings",
    response_model=SellerListingPage,
    tags=["users"],
    responses=errors((401, "not_authenticated")),
)
def my_listings(
    user: CurrentUser, db: DB, clock: Clock, page: PageNo = 1, page_size: PageSize = 20
) -> SellerListingPage:
    base = select(Listing).where(Listing.seller_id == user.id)
    total = db.scalar(select(func.count()).select_from(base.subquery())) or 0
    rows = db.scalars(
        base.order_by(Listing.created_at.desc(), Listing.id)
        .offset((page - 1) * page_size)
        .limit(page_size)
    ).all()
    winners = winners_of(db, list(rows))
    ids = [listing.id for listing in rows]
    covers = cover_refs(db, ids)
    colours = badge_colours(db, ids)
    now = clock()
    return SellerListingPage(
        items=[
            seller_view(
                listing,
                user,
                now,
                winners.get(listing.winner_id),
                photos=covers[listing.id],
                badges=colours.get(listing.id, []),
            )
            for listing in rows
        ],
        page=page,
        page_size=page_size,
        total=total,
    )


# ---------- internal routes ----------


@internal_router.post(
    "/listings/{listing_id}/transitions",
    response_model=SellerListingOut,
    responses=errors(
        (404, "listing_not_found"),
        (409, "invalid_transition"),
        (409, "stale_check"),
        (409, "photo_review_pending"),
        (409, "photo_review_unavailable"),
        (409, "photo_reference_required"),
        (409, "photo_replacement_required"),
        (422, "validation_error"),
    ),
)
def transition(
    listing_id: uuid.UUID,
    body: TransitionIn,
    db: DB,
    clock: Clock,
    check_attempt: CheckAttempt = None,
) -> SellerListingOut:
    """Worker-driven transitions. Repeating the current status is a no-op (idempotent).

    Spec 002 L-live: going live also writes a `listing.live` outbox row, in the same
    transaction, so the worker can schedule the close at `ends_at`. Spec 009 NA-2: failing
    the checks writes a `listing.check_failed` row the same way. Spec 017 CA-3: a check's
    transition is refused once the listing has left that check.
    """
    listing = load_for_update(db, listing_id)
    require_current_attempt(listing, check_attempt)
    seller = db.get(User, listing.seller_id)
    now = clock()
    if listing.status == body.to:
        db.rollback()
        return load_seller_view(db, listing, seller, now)
    if body.to not in INTERNAL_TRANSITIONS.get(listing.status, set()):
        raise ProblemError(
            409, "invalid_transition", f"Cannot move a listing from {listing.status} to {body.to}."
        )
    # Another delivery can finish storing a licence after this worker evaluated the listing.
    if body.to == ListingStatus.live and submission_licence_block(db, listing.id):
        raise ProblemError(409, "invalid_transition", "The vehicle licence blocks this listing.")
    if body.to == ListingStatus.live:
        # 056 J2: only the accepted gallery revision goes live, and it is in `photos` now.
        gallery_block = live_transition_block(db, listing, db.info["settings"], now)
        if gallery_block is not None:
            code, photo_ids = gallery_block
            raise ProblemError(
                409,
                code,
                "The gallery is not accepted.",
                extra={"photo_ids": [str(pid) for pid in photo_ids]},
            )
    if body.to == ListingStatus.live:
        if publication.mode(db) == "legacy":
            check_history(db, listing, now, first_publication=True)
        else:
            from listing.evaluation import evaluate_in_transaction

            checked = evaluate_in_transaction(
                db,
                listing,
                now,
                first_publication=True,
                review_before_publish=db.info["settings"].seller_review_before_publish,
            )
            if checked.blocked:
                raise ProblemError(409, "invalid_transition", "Seller review required.")
    old = listing.status
    reason = body.reason.model_dump()
    listing.status = body.to
    listing.updated_at = now
    if body.to == ListingStatus.live.value:
        listing.ends_at = auction_end(listing, now)
        cached = db.get(ListingColourReview, listing.id)
        if cached is not None and cached.evidence["photo_ids"] != [
            str(photo.id) for photo in listing_photos(db, listing.id)
        ]:
            announce_photo_change(db, listing, now)
        add_event(
            db,
            LISTING_LIVE,
            {
                "listing_id": str(listing.id),
                "seller_id": str(listing.seller_id),
                "ends_at": listing.ends_at.isoformat(),
                "request_id": get_request_id(),
            },
            now,
        )
    if body.to == ListingStatus.check_failed.value:
        listing.status_reason = reason
        # Spec 009 NA-2: the seller is told why, by email.
        add_event(
            db,
            LISTING_CHECK_FAILED,
            {
                "listing_id": str(listing.id),
                "seller_id": str(listing.seller_id),
                "reason": {"code": reason["code"], "message": reason["message"]},
                "request_id": get_request_id(),
            },
            now,
        )
    record_status(db, listing, old, body.to, reason, now)
    if body.to == ListingStatus.live.value:
        # 056 Demo F NEW-1: the one public announcement, visible when this commit is.
        record_public_event(
            db,
            PublicEventType.listing_live,
            listing.id,
            listing.id,
            listing_live_payload(db, listing),
            now,
        )
    db.commit()
    return load_seller_view(db, listing, seller, now)


@internal_router.get("/listings/live-ids", response_model=ListingIdsOut)
def live_listing_ids(db: DB) -> ListingIdsOut:
    """For the worker's nightly re-evaluation (C-17)."""
    ids = db.scalars(
        select(Listing.id).where(Listing.status == ListingStatus.live.value).order_by(Listing.id)
    )
    return ListingIdsOut(listing_ids=list(ids))


@internal_router.get("/listings/stuck-checking", response_model=ListingIdsOut)
def stuck_checking_listing_ids(db: DB, clock: Clock, request: Request) -> ListingIdsOut:
    """NF-8 (spec 016 SK-1): listings in `checking` whose last status change is older than
    CHECK_TIMEOUT_MINUTES, for the worker's sweeper to fail with `check_timeout`."""
    timeout = timedelta(minutes=request.app.state.settings.check_timeout_minutes)
    last_change = (
        select(func.max(ListingStatusEvent.created_at))
        .where(ListingStatusEvent.listing_id == Listing.id)
        .scalar_subquery()
    )
    ids = db.scalars(
        select(Listing.id)
        .where(Listing.status == ListingStatus.checking.value, last_change < clock() - timeout)
        .order_by(Listing.id)
    )
    return ListingIdsOut(listing_ids=list(ids))


@internal_router.get(
    "/listings/{listing_id}",
    response_model=InternalListingOut,
    responses=errors((404, "listing_not_found")),
)
def internal_listing(listing_id: uuid.UUID, db: DB) -> InternalListingOut:
    """The listing's status, plate, model key and check attempt, in any status, for the
    worker."""
    listing = db.get(Listing, listing_id)
    if listing is None:
        raise ProblemError(404, "listing_not_found", "No such listing.")
    return InternalListingOut(
        publication_revision=(
            db.scalar(select(Publication.revision).where(Publication.listing_id == listing.id)) or 0
            if publication.mode(db) == "live"
            else None
        ),
        id=listing.id,
        status=listing.status,
        plate=listing.plate,
        model_key=model_ref(listing.car),
        check_attempt=listing.check_attempt,
        vin=(listing.car or {}).get("vin"),
        evaluation_revision=evaluation_revision(db, listing.id),
    )
