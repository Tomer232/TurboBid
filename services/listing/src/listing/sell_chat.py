"""Sell in chat (spec 024b): `POST /api/v1/sell/turns` and `POST /api/v1/sell/plate-photos`.

agent-service reads typed values out of the seller's words, or a plate out of a photo.
Everything else is decided here, in code: which car the chat is about, whether it can be
listed, the sell form's value rules and what is still missing. The browser carries the
draft between turns; these routes never create or change a listing (SL-6).
"""

from __future__ import annotations

import logging
import time
import uuid
from datetime import datetime
from typing import Annotated, Any

from fastapi import APIRouter, File, Request, UploadFile
from sqlalchemy import select
from sqlalchemy.orm import Session
from tb_common.errors import ProblemError
from tb_common.openapi import errors

from listing.agent_client import AgentClient, AgentUnavailable, UnreadableImage
from listing.auction_rules import reserve_price_too_high, starting_price_problem
from listing.auth import DB, CurrentUser
from listing.clock import Clock
from listing.listings import (
    EDITABLE_STATUSES,
    below_registry_reading,
    load_seller_view,
    reserve_below_start,
)
from listing.model_stats import listing_model_stats
from listing.models import (
    PLATE_LOCKING_STATUSES,
    Duration,
    Listing,
    SellRequest,
    SellRequestKind,
    User,
    Vehicle,
)
from listing.rate_limit import check_hourly_limit, lock_requester
from listing.registry import LISTABLE_OUTCOMES, lookup_plate, normalize_plate
from listing.schemas import (
    MyCar,
    PlatePhotoOut,
    SellCarDetails,
    SellDraft,
    SellField,
    SellFieldsResult,
    SellProblem,
    SellTurnIn,
    SellTurnOut,
)
from listing.seller_rules import (
    OPEN_STATUSES,
    at_listing_limit,
    own_open_listing_for_plate,
    own_open_listings,
)
from listing.settings import Settings
from listing.uploads import JPEG, MIB, PNG, read_upload

router = APIRouter(tags=["sell"])

log = logging.getLogger("listing.sell_chat")

PLATE_PHOTOS_PATH = "/sell/plate-photos"
MAX_PLATE_PHOTO_BYTES = 10 * MIB
PLATE_PHOTO_TYPES = (JPEG, PNG)
MAX_MY_CARS = 10  # SA-2
SELL_RETRY_AFTER_SECONDS = 10
DRAFT_FIELDS = ("plate", "mileage", "starting_price", "reserve_price", "duration")
REQUIRED_FIELDS = ("plate", "mileage", "starting_price", "duration")  # SL-5.9, in this order
VALUE_FIELDS = ("mileage", "starting_price", "reserve_price", "duration")


# ---------- shared by both routes (SL-7, SL-8) ----------


def count_request(
    db: Session, user: User, kind: SellRequestKind, now: datetime, limit: int
) -> None:
    """SL-7, counted as find counts (spec 015 FB-1): turns and photos together, every
    request whatever its outcome."""
    lock_requester(db, f"sell:user:{user.id}")
    check_hourly_limit(
        db,
        SellRequest.created_at,
        SellRequest.user_id == user.id,
        now,
        limit,
        f"At most {limit} sell chat messages and photos an hour.",
    )
    db.add(SellRequest(id=uuid.uuid4(), user_id=user.id, kind=kind.value, created_at=now))
    db.commit()


def sell_unavailable() -> ProblemError:
    return ProblemError(
        503,
        "sell_unavailable",
        "Selling in the chat is unavailable. Try again, or use the sell form.",
        headers={"Retry-After": str(SELL_RETRY_AFTER_SECONDS)},
    )


def elapsed_ms(started: float) -> int:
    return round((time.monotonic() - started) * 1000)


# ---------- the model's values (SL-5.1, SL-5.2) ----------


def my_car(ref: str, listing: Listing, *, include_colour: bool) -> MyCar:
    """What the model may see of an own listing: never the plate, VIN or owners."""
    car = listing.car
    return MyCar(
        ref=ref,
        make=car.get("make_en") or car.get("make_he"),
        model=car.get("commercial_name") or car.get("model_he"),
        year=car.get("year"),
        colour=car.get("colour_he") if include_colour else None,
        title=listing.title_he,
    )


def current_car_details(
    db: Session, body: SellTurnIn, own_listings: list[Listing]
) -> SellCarDetails | None:
    """SC-1: an unlisted car can be the one the seller is already talking about."""
    plate = body.draft.plate
    if not body.text or plate is None or any(listing.plate == plate for listing in own_listings):
        return None
    vehicle = db.get(Vehicle, plate)
    if vehicle is None:
        return SellCarDetails()
    return SellCarDetails(
        make=vehicle.make_en or vehicle.make_he,
        model=vehicle.commercial_name or vehicle.model_he,
        year=vehicle.year,
        colour=vehicle.colour_he,
    )


def plate_typed_alone(body: SellTurnIn) -> str | None:
    """PF-1: a new car's plate, typed as the whole message, is read here and not by the
    model."""
    if body.listing_id is not None or body.draft.plate is not None:
        return None
    return normalize_plate(body.text)


def asked_fields(body: SellTurnIn) -> list[SellField]:
    """PF-7: until a new car has a plate, the plate is the only thing the chat asks for."""
    if body.listing_id is None and body.draft.plate is None:
        return ["plate"]
    return body.asked


def typed_values(
    agent: AgentClient,
    body: SellTurnIn,
    own_listings: list[Listing],
    current_car: SellCarDetails | None,
) -> tuple[SellFieldsResult, Listing | None]:
    """The values the model read from the text, and the own listing its `my_car` names.
    Empty text makes no model call."""
    if not body.text:
        return SellFieldsResult(), None
    by_ref = {str(number): listing for number, listing in enumerate(own_listings[:MAX_MY_CARS], 1)}
    my_cars = [
        my_car(ref, listing, include_colour=current_car is not None)
        for ref, listing in by_ref.items()
    ]
    try:
        reply = agent.sell_fields(body.text, asked_fields(body), my_cars, current_car)
    except AgentUnavailable as exc:
        raise sell_unavailable() from exc
    return reply, by_ref.get(reply.my_car or "")


def merged_draft(draft: SellDraft, reply: SellFieldsResult) -> SellDraft:
    returned = reply.model_dump(include=set(DRAFT_FIELDS), exclude_none=True)
    if reply.unsupported_duration:
        returned.pop("duration", None)
    return draft.model_copy(update=returned)


# ---------- which car (SL-5.3, SL-5.4) ----------


def chosen_listing(db: Session, user: User, listing_id: uuid.UUID) -> Listing:
    listing = db.get(Listing, listing_id)
    if listing is None or listing.status not in OPEN_STATUSES:
        raise ProblemError(404, "listing_not_found", "No such listing.")
    if listing.seller_id != user.id:
        raise ProblemError(403, "not_owner", "Only the seller may do this.")
    return listing


def turn_listing(
    db: Session,
    user: User,
    body: SellTurnIn,
    draft: SellDraft,
    reply: SellFieldsResult,
    named: Listing | None,
) -> Listing | None:
    """The own open listing the turn is about: a plate typed now, else the car the text
    names, else `listing_id`, else the draft's plate."""
    if reply.plate is not None:
        return own_open_listing_for_plate(db, user.id, reply.plate)
    if named is not None:
        return named
    if body.listing_id is not None:
        return chosen_listing(db, user, body.listing_id)
    if draft.plate is not None:
        return own_open_listing_for_plate(db, user.id, draft.plate)
    return None


# ---------- the form's value rules and what is missing (SL-5.8, SL-5.9) ----------


def apply_value_rules(
    draft: SellDraft, car: dict[str, Any] | None
) -> tuple[SellDraft, list[SellProblem]]:
    """A value that breaks a rule leaves the draft and becomes a problem on its field."""
    problems = []
    if draft.mileage is not None and car is not None and below_registry_reading(car, draft.mileage):
        draft = draft.model_copy(update={"mileage": None})
        problems.append(SellProblem(field="mileage", code="mileage_below_registry"))
    if draft.starting_price is not None:
        code = starting_price_problem(draft.starting_price)
        if code is not None:
            draft = draft.model_copy(update={"starting_price": None})
            problems.append(SellProblem(field="starting_price", code=code))
    if reserve_price_too_high(draft.reserve_price):
        draft = draft.model_copy(update={"reserve_price": None})
        problems.append(SellProblem(field="reserve_price", code="reserve_price_too_high"))
    if draft.starting_price is not None and reserve_below_start(
        draft.starting_price, draft.reserve_price
    ):
        draft = draft.model_copy(update={"reserve_price": None})
        problems.append(SellProblem(field="reserve_price", code="reserve_below_start"))
    return draft, problems


def missing_fields(draft: SellDraft, required: tuple[str, ...] = REQUIRED_FIELDS) -> list[str]:
    return [name for name in required if getattr(draft, name) is None]


# ---------- a car the seller has not listed (SL-5.7) ----------


def plate_listed_by_another_seller(db: Session, plate: str, user: User) -> bool:
    return (
        db.scalar(
            select(Listing.id).where(
                Listing.plate == plate,
                Listing.status.in_(PLATE_LOCKING_STATUSES),
                Listing.seller_id != user.id,
            )
        )
        is not None
    )


def valid_plate_car(
    db: Session, user: User, plate: str | None, stale_days: int
) -> tuple[dict[str, Any] | None, list[SellProblem]]:
    """PF-2: the registry card of a plate that can be listed and is not live under another
    seller. Any other plate gets no card, and its problem."""
    if plate is None:
        return None, []
    result = lookup_plate(db, plate, stale_days)
    if result.outcome not in LISTABLE_OUTCOMES:
        return None, [SellProblem(field="plate", code=result.outcome.value)]
    if plate_listed_by_another_seller(db, plate, user):
        return None, [SellProblem(field="plate", code="plate_already_listed")]
    return result.car, []


def plate_only_turn(
    draft: SellDraft, problems: list[SellProblem], unsupported_duration: bool
) -> SellTurnOut:
    """PF-2 to PF-4: without a valid plate every other value is dropped unchecked, and the
    answer asks for the plate alone. The seller is told why when a value was dropped and the
    plate has no problem of its own."""
    dropped = unsupported_duration or any(getattr(draft, name) is not None for name in VALUE_FIELDS)
    if dropped and not any(problem.field == "plate" for problem in problems):
        problems.append(SellProblem(field="plate", code="plate_required_first"))
    return SellTurnOut(
        draft=SellDraft(), car=None, listing=None, missing=["plate"], problems=problems, ready=False
    )


def new_car_turn(
    db: Session, user: User, draft: SellDraft, unsupported_duration: bool, settings: Settings
) -> SellTurnOut:
    problems = []
    if at_listing_limit(db, user.id, settings.seller_listing_limit):
        problems.append(SellProblem(field=None, code="listing_limit_reached"))
    car, plate_problems = valid_plate_car(db, user, draft.plate, settings.registry_stale_days)
    if car is None:
        return plate_only_turn(draft, problems + plate_problems, unsupported_duration)
    draft, value_problems = apply_value_rules(draft, car)
    problems += value_problems
    if unsupported_duration:  # SC-2: the last valid duration, if any, is still in the draft.
        problems.append(SellProblem(field="duration", code="duration_not_offered"))
    missing = missing_fields(draft)
    return SellTurnOut(
        draft=draft,
        car=car,
        listing=None,
        missing=missing,
        problems=problems,
        ready=not missing and not problems,
        model_stats=listing_model_stats(db, car, settings.registry_stale_days),
    )


# ---------- a car the seller already has (SL-5.5, SL-5.6) ----------


def listing_draft(listing: Listing, typed: SellDraft) -> SellDraft:
    """The listing's values with the values typed in this chat on top. The plate never
    changes, and a custom end is the form's alone, so the chat leaves its duration out."""
    has_custom_end = listing.duration == Duration.custom.value
    stored = {
        "plate": listing.plate,
        "mileage": listing.mileage,
        "starting_price": listing.starting_price,
        "reserve_price": listing.reserve_price,
        "duration": None if has_custom_end else listing.duration,
    }
    on_top = typed.model_dump(exclude={"plate", "duration"} if has_custom_end else {"plate"})
    return SellDraft.model_validate(stored | on_top)


def changes_listing(draft: SellDraft, listing: Listing) -> bool:
    values = draft.model_dump(exclude={"plate"})
    return any(value != getattr(listing, name) for name, value in values.items())


def own_listing_turn(
    db: Session, user: User, listing: Listing, typed: SellDraft, now: datetime
) -> SellTurnOut:
    view = load_seller_view(db, listing, user, now)
    car = listing.car or None
    if listing.status not in EDITABLE_STATUSES:  # L-8: checking or live cannot change
        return SellTurnOut(
            draft=SellDraft(), car=car, listing=view, missing=[], problems=[], ready=False
        )
    draft, problems = apply_value_rules(listing_draft(listing, typed), car)
    # A custom end needs no duration from the chat.
    required = tuple(
        name
        for name in REQUIRED_FIELDS
        if name != "duration" or listing.duration != Duration.custom.value
    )
    missing = missing_fields(draft, required)
    return SellTurnOut(
        draft=draft,
        car=car,
        listing=view,
        missing=missing,
        problems=problems,
        ready=not missing and not problems and changes_listing(draft, listing),
    )


# ---------- routes ----------


@router.post(
    "/sell/turns",
    response_model=SellTurnOut,
    responses=errors(
        (401, "not_authenticated"),
        (403, "not_owner"),
        (404, "listing_not_found"),
        (422, "validation_error"),
        (429, "rate_limited"),
        (503, "sell_unavailable"),
    ),
)
def take_sell_turn(
    body: SellTurnIn, user: CurrentUser, db: DB, request: Request, clock: Clock
) -> SellTurnOut:
    """SL-4 to SL-8. No transaction is open while agent-service works."""
    started = time.monotonic()
    settings: Settings = request.app.state.settings
    count_request(db, user, SellRequestKind.turn, clock(), settings.sell_rate_limit_per_hour)
    own_listings = own_open_listings(db, user.id)
    current_car = current_car_details(db, body, own_listings)
    db.commit()
    plate_alone = plate_typed_alone(body)
    if plate_alone is not None:
        reply, named = SellFieldsResult(plate=plate_alone), None
    else:
        reply, named = typed_values(request.app.state.agent_client, body, own_listings, current_car)
    draft = merged_draft(body.draft, reply)
    listing = turn_listing(db, user, body, draft, reply, named)
    unsupported_duration = bool(reply.unsupported_duration)
    if listing is None:
        answer = new_car_turn(db, user, draft, unsupported_duration, settings)
    else:
        answer = own_listing_turn(db, user, listing, draft, clock())
        if unsupported_duration:  # SC-2: the last valid duration, if any, is still in the draft.
            answer.problems.append(SellProblem(field="duration", code="duration_not_offered"))
            answer.ready = False
    log.info(
        "sell turn",
        extra={
            "duration_ms": elapsed_ms(started),
            "model_called": bool(body.text) and plate_alone is None,
            "own_listing": listing is not None,
            "ready": answer.ready,
        },
    )
    return answer


@router.post(
    PLATE_PHOTOS_PATH,
    response_model=PlatePhotoOut,
    responses=errors(
        (401, "not_authenticated"),
        (413, "payload_too_large"),
        (415, "unsupported_image"),
        (422, "unreadable_image"),
        (422, "validation_error"),
        (429, "rate_limited"),
        (503, "sell_unavailable"),
    ),
)
def read_plate_photo(
    image: Annotated[UploadFile, File(description="JPEG or PNG, at most 10 MB")],
    user: CurrentUser,
    db: DB,
    request: Request,
    clock: Clock,
) -> PlatePhotoOut:
    """SL-9. The image goes to agent-service and nowhere else: not S3, the database or the
    logs."""
    started = time.monotonic()
    settings: Settings = request.app.state.settings
    count_request(db, user, SellRequestKind.photo, clock(), settings.sell_rate_limit_per_hour)
    upload = read_upload(
        image,
        MAX_PLATE_PHOTO_BYTES,
        PLATE_PHOTO_TYPES,
        too_large_code="payload_too_large",
        unsupported_code="unsupported_image",
    )
    agent: AgentClient = request.app.state.agent_client
    try:
        result = agent.read_plate_photo(upload.data, upload.file_type.content_type)
    except UnreadableImage as exc:
        raise ProblemError(422, "unreadable_image", "The photo cannot be read.") from exc
    except AgentUnavailable as exc:
        raise sell_unavailable() from exc
    log.info(
        "sell plate photo",
        extra={
            "duration_ms": elapsed_ms(started),
            "plate_read": result.plate is not None,
            "seen": result.seen,
        },
    )
    return PlatePhotoOut(plate=result.plate)
