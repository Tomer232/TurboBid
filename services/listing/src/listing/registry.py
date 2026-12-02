"""Plate lookup against registry.vehicles (G-8, first slice)."""

from __future__ import annotations

import enum
import re
from dataclasses import dataclass
from datetime import date
from typing import Any

from sqlalchemy.orm import Session

from listing.models import Fuel, OwnerType, Vehicle

_PLATE_SEPARATORS = re.compile(r"[-\s]")
_PLATE_DIGITS = re.compile(r"^[0-9]{7,8}$")


class LookupOutcome(enum.StrEnum):
    """All six outcomes of G-8. Spec 001 produces `ok` and `plate_not_found`;
    spec 014 adds the others without changing this contract."""

    ok = "ok"
    ok_personal_import = "ok_personal_import"
    vehicle_class_not_supported = "vehicle_class_not_supported"
    vehicle_inactive = "vehicle_inactive"
    vehicle_cancelled = "vehicle_cancelled"
    plate_not_found = "plate_not_found"


LISTABLE_OUTCOMES = frozenset({LookupOutcome.ok, LookupOutcome.ok_personal_import})


def normalize_plate(raw: str) -> str | None:
    """L-2: drop dashes and spaces; the rest must be exactly 7 or 8 ASCII digits."""
    if not isinstance(raw, str) or len(raw) > 32:
        return None
    digits = _PLATE_SEPARATORS.sub("", raw)
    return digits if _PLATE_DIGITS.match(digits) else None


# Value sets from docs/data/israel-vehicle-data.md. The loader (spec 014) uses these.
FUEL_FROM_HE: dict[str, Fuel] = {
    "בנזין": Fuel.petrol,
    "דיזל": Fuel.diesel,
    "חשמל": Fuel.electric,
    "חשמל/בנזין": Fuel.hybrid_petrol,
    "חשמל/דיזל": Fuel.hybrid_diesel,
}

OWNER_TYPE_FROM_HE: dict[str, OwnerType] = {
    "פרטי": OwnerType.private,
    "ליסינג": OwnerType.leasing,
    "החכר": OwnerType.leasing,  # spelling used in the ownership timeline
    "חברה": OwnerType.company,
    "סוחר": OwnerType.dealer,
    "השכרה": OwnerType.rental,
}


def fuel_from_he(value: str | None) -> Fuel | None:
    return FUEL_FROM_HE.get(value.strip()) if value else None


def owner_type_from_he(value: str | None) -> OwnerType | None:
    return OWNER_TYPE_FROM_HE.get(value.strip()) if value else None


CAR_FIELDS = (
    "make_code",
    "make_he",
    "model_code",
    "model_he",
    "model_type",
    "commercial_name",
    "trim",
    "year",
    "colour_he",
    "fuel_he",
    "fuel",
    "owner_type_he",
    "owner_type",
    "vin",
    "last_test_date",
    "test_valid_until",
    "first_registration",
    "data_date",
)


def car_card(vehicle: Vehicle) -> dict[str, Any]:
    """The car as JSON-ready values: Hebrew as stored, enum codes beside them (I-7)."""
    card: dict[str, Any] = {}
    for field in CAR_FIELDS:
        value = getattr(vehicle, field)
        card[field] = value.isoformat() if isinstance(value, date) else value
    return card


@dataclass(frozen=True)
class LookupResult:
    outcome: LookupOutcome
    plate: str
    car: dict[str, Any] | None = None


def lookup_plate(db: Session, plate: str) -> LookupResult:
    """The one lookup every caller uses. `plate` must already be normalised."""
    vehicle = db.get(Vehicle, plate)
    if vehicle is None:
        return LookupResult(LookupOutcome.plate_not_found, plate)
    return LookupResult(LookupOutcome.ok, plate, car_card(vehicle))
