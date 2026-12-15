"""065H: the public facts a buyer may refer to the cars on screen by, read in one request."""

from __future__ import annotations

from datetime import date

from fastapi import APIRouter
from sqlalchemy.orm import Session
from tb_common.colour_review import ColourCheckOut
from tb_common.openapi import errors

from listing import publication
from listing.auth import DB
from listing.clock import Clock
from listing.colour_checks import current_check, load_colour_evidence
from listing.listings import listings_with_sellers
from listing.models import Listing, ListingColourReview
from listing.schemas import FindFilters, VisibleFactOut, VisibleFactsIn, VisibleFactsOut

router = APIRouter(tags=["listings"])

NAME_FIELDS = ("make_en", "make_he", "commercial_name", "model_he")


@router.post(
    "/listings/visible-facts",
    operation_id="visible_listing_facts",
    response_model=VisibleFactsOut,
    responses=errors((422, "validation_error")),
)
def visible_listing_facts(body: VisibleFactsIn, db: DB, clock: Clock) -> VisibleFactsOut:
    """Names, year, registry colour, price and any photo colour conflict of up to 32 live
    listings. No sign-in needed, no model call: the photo colour is the one the listing's last
    review read, as its public detail shows it."""
    published = publication.mode(db) == "live"
    query = listings_with_sellers("live", FindFilters(), published)
    rows = db.execute(query.where(Listing.id.in_(body.listing_ids))).all()
    today = clock().date()
    return VisibleFactsOut(listings=[visible_fact(db, listing, today) for listing, _seller in rows])


def visible_fact(db: Session, listing: Listing, today: date) -> VisibleFactOut:
    car = listing.car
    names = [
        value.strip()
        for field in NAME_FIELDS
        if isinstance(value := car.get(field), str) and value.strip()
    ]
    return VisibleFactOut(
        id=listing.id,
        names=names,
        year=car.get("year"),
        colour_he=car.get("colour_he"),
        price=listing.current_price
        if listing.current_price is not None
        else listing.starting_price,
        conflicting_photo_colour=photo_colour_in_conflict(colour_check(db, listing, today)),
    )


def colour_check(db: Session, listing: Listing, today: date) -> ColourCheckOut:
    """The check the public detail shows, from the cached review: no model call."""
    evidence, _inputs = load_colour_evidence(db, listing.id, today)
    return current_check(evidence, db.get(ListingColourReview, listing.id))


def photo_colour_in_conflict(check: ColourCheckOut) -> str | None:
    """The photos' colour, only where the check found it in conflict with the registry's."""
    conflict = any(
        pair.result == "conflict" and set(pair.sources) == {"photos", "registry"}
        for pair in check.pairs
    )
    return check.photos.label if conflict else None
