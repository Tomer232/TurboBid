"""Public match facts for the live feed, version 1 (056 Demo F, ADR 015 "Vocabulary").

Demo I matches a visitor's watch against these facts in the browser, with no model call.
Every value comes from the same registry mapping find uses (`listing_filters`), so a watch
and the equivalent search agree on the same car. A fact the snapshot does not carry stays
null, and a null never satisfies a constrained watch. Nothing here reads the seller's
title, a localized label, a photo review or a cohort identifier.
"""

from __future__ import annotations

import re
from typing import Any

from sqlalchemy import select
from sqlalchemy.orm import Session

from listing.listing_filters import HYBRID_FUEL_BY_BASE, seat_count
from listing.models import HYBRID_DRIVE_TECHNOLOGIES, Fuel, Gearbox, Listing
from listing.registry_body_types import body_type_of
from listing.registry_makes import MAKE_EN
from listing.registry_sources import drive_technology_of
from listing.sports_cars import compact

MATCH_VERSION = 1


def make_key(make_en: str) -> str:
    """The canonical make key: "Audi" is "audi", "Mercedes-Benz" is "mercedes_benz"."""
    return re.sub(r"[^0-9a-z]+", "_", make_en.lower()).strip("_")


MAKE_KEYS: tuple[str, ...] = tuple(sorted({make_key(name) for name in MAKE_EN.values()}))


def _make_code(car: dict[str, Any]) -> str | None:
    """Several factory codes name one make (Audi is 19, 21 and more): one key for them all."""
    name = MAKE_EN.get(str(car.get("make_code")))
    return make_key(name) if name else None


def _model_family_code(car: dict[str, Any]) -> str | None:
    """The commercial name as find compares it: "MX-5", "MX 5" and "MX5" all read "MX5"."""
    return compact(car.get("commercial_name")) or None


def _fuel_codes(car: dict[str, Any], specs: dict[str, Any]) -> tuple[str | None, str | None]:
    """The fuel find's filter would place the car under, hybrids by their drive technology,
    and the base fuel find's plain filter also admits it under (ADR 015, 13 December
    amendment). A petrol record with a hybrid drive is `hybrid_petrol` that also matches
    petrol; a record registered as `hybrid_petrol` matches the hybrid only. An electric
    record that also names a hybrid drive matches no fuel filter in find, so it is null."""
    try:
        fuel = Fuel(car.get("fuel"))
    except ValueError:
        return None, None
    hybrid_drive = drive_technology_of(specs) in HYBRID_DRIVE_TECHNOLOGIES
    if fuel is Fuel.electric and hybrid_drive:
        return None, None
    if fuel in HYBRID_FUEL_BY_BASE and hybrid_drive:
        return HYBRID_FUEL_BY_BASE[fuel].value, fuel.value
    return fuel.value, None


def _gearbox(specs: dict[str, Any]) -> str | None:
    value = specs.get("gearbox")
    return value if value in set(Gearbox) else None


def match_facts(db: Session, listing: Listing) -> dict[str, Any]:
    """The version 1 facts of one listing, read inside the caller's transaction."""
    car = listing.car or {}
    specs = car.get("specs") or {}
    body_type = body_type_of(specs.get("body_type_he"))
    seats = db.scalar(select(seat_count()).where(Listing.id == listing.id))
    fuel, also_matches_fuel = _fuel_codes(car, specs)
    return {
        "version": MATCH_VERSION,
        "body_type": body_type.value if body_type else None,
        "make_code": _make_code(car),
        "model_family_code": _model_family_code(car),
        "year": listing.car_year,
        "fuel": fuel,
        "also_matches_fuel": also_matches_fuel,
        "gearbox": _gearbox(specs),
        "seats": seats,
    }
