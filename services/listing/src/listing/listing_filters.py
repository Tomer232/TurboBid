"""The F-1 filters as SQL conditions on listings (spec 015 F-1, F-3).

One set of conditions for the public list route and for find, so `search_listings` (spec
012) and "find me a car" can never disagree about what a filter means.
"""

from __future__ import annotations

from sqlalchemy import (
    ColumnElement,
    Integer,
    ScalarSelect,
    and_,
    case,
    cast,
    exists,
    func,
    or_,
    select,
)

from listing.badge_rules import GREEN, RED
from listing.models import Badge, BodyType, Listing, ModelSpec
from listing.registry_body_types import BODY_TYPE_FROM_HE, merkav_values
from listing.schemas import FindFilters

_MERKAV = Listing.car[("specs", "body_type_he")].astext
_SEATS = ModelSpec.extra["mispar_moshavim"].astext


def _escape_like(value: str) -> str:
    return value.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")


def contains(column, value: str) -> ColumnElement[bool]:
    """Case-insensitive substring match; LIKE wildcards in `value` are matched literally."""
    return column.ilike(f"%{_escape_like(value)}%", escape="\\")


def make_matches(make: str) -> ColumnElement[bool]:
    """I-8.a: the snapshot's Hebrew or English make name."""
    return or_(contains(Listing.car_make, make), contains(Listing.car["make_en"].astext, make))


def seat_count() -> ScalarSelect[int]:
    """The listing's seat count from the model spec sheet, which keeps it among its other
    columns; null when the car has no spec row or the value is not a whole number."""
    seats = case((_SEATS.regexp_match("^[0-9]+$"), cast(_SEATS, Integer)))
    return (
        select(seats)
        .where(
            ModelSpec.make_code == Listing.car["make_code"].astext,
            ModelSpec.model_code == Listing.car["model_code"].astext,
            ModelSpec.year == Listing.car_year,
            ModelSpec.model_type == func.coalesce(Listing.car["model_type"].astext, ""),
        )
        .scalar_subquery()
    )


def _body_type_in(body_types: list[BodyType]) -> ColumnElement[bool]:
    """F-2: `other` is any registry value the map does not know; a blank one is none."""
    matches = [_MERKAV.in_(merkav_values(body_types))]
    if BodyType.other in body_types:
        matches.append(and_(_MERKAV.is_not(None), _MERKAV.not_in(list(BODY_TYPE_FROM_HE))))
    return or_(*matches)


def _has_badge(*conditions: ColumnElement[bool]) -> ColumnElement[bool]:
    return exists().where(Badge.listing_id == Listing.id, *conditions)


def filter_conditions(filters: FindFilters) -> list[ColumnElement[bool]]:
    """F-1: one condition per filter that is set; a list means "any of"."""
    conditions: list[ColumnElement[bool]] = []
    if filters.max_price is not None:
        # L-10.b: the current price, or the starting price while there are no bids.
        price = func.coalesce(Listing.current_price, Listing.starting_price)
        conditions.append(price <= filters.max_price)
    if filters.min_year is not None:
        conditions.append(Listing.car_year >= filters.min_year)
    if filters.body_type:
        conditions.append(_body_type_in(filters.body_type))
    if filters.fuel:
        conditions.append(Listing.car["fuel"].astext.in_([fuel.value for fuel in filters.fuel]))
    if filters.gearbox is not None:
        conditions.append(Listing.car[("specs", "gearbox")].astext == filters.gearbox.value)
    if filters.min_seats is not None:
        # A listing with no known seat count compares as null, so it never matches.
        conditions.append(seat_count() >= filters.min_seats)
    if filters.make:
        conditions.append(make_matches(filters.make))
    if filters.no_red:
        conditions.append(~_has_badge(Badge.colour == RED))
    for badge in filters.green or []:
        conditions.append(_has_badge(Badge.badge == badge, Badge.colour == GREEN))
    return conditions
