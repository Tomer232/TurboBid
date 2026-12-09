"""Plate lookup and the car card, read only from the local registry copy (G-8 to G-10, NF-5).

Nothing in this module talks to data.gov.il. Every query is by primary key or by the leading
plate column of a primary key (NF-15).
"""

from __future__ import annotations

import enum
import re
from dataclasses import dataclass
from datetime import UTC, date, datetime
from typing import Any

from sqlalchemy import select
from sqlalchemy.orm import Session

from listing.badge_rules import as_int
from listing.models import (
    Dataset,
    Fuel,
    ListPrice,
    Mileage,
    ModelSpec,
    Ownership,
    OwnerType,
    PlateStatus,
    PlateStatusRow,
    Recall,
    RecallCampaign,
    Vehicle,
)
from listing.registry_sources import DRIVE_TECHNOLOGY_FROM_HE, FUEL_FROM_HE, OWNER_TYPE_FROM_HE

_PLATE_SEPARATORS = re.compile(r"[-\s]")
_PLATE_DIGITS = re.compile(r"^[0-9]{7,8}$")

DEFAULT_STALE_DAYS = 3


class LookupOutcome(enum.StrEnum):
    """All six outcomes of G-8, each a stable code."""

    ok = "ok"
    ok_personal_import = "ok_personal_import"
    vehicle_class_not_supported = "vehicle_class_not_supported"
    vehicle_inactive = "vehicle_inactive"
    vehicle_cancelled = "vehicle_cancelled"
    plate_not_found = "plate_not_found"


LISTABLE_OUTCOMES = frozenset({LookupOutcome.ok, LookupOutcome.ok_personal_import})

# G-8.a: after `vehicles`, the status lists in this order.
STATUS_ORDER: tuple[tuple[frozenset[str], LookupOutcome], ...] = (
    (frozenset({PlateStatus.personal_import}), LookupOutcome.ok_personal_import),
    (
        frozenset({PlateStatus.motorcycle, PlateStatus.truck, PlateStatus.public_vehicle}),
        LookupOutcome.vehicle_class_not_supported,
    ),
    (frozenset({PlateStatus.inactive}), LookupOutcome.vehicle_inactive),
    (frozenset({PlateStatus.cancelled}), LookupOutcome.vehicle_cancelled),
)

# The datasets an `ok` card reads; its data_date is the oldest of theirs (G-5.a).
CARD_DATASETS = (
    "vehicles",
    "mileage",
    "ownership",
    "recalls",
    "recall_campaigns",
    "model_specs",
    "list_prices",
)


def normalize_plate(raw: str) -> str | None:
    """L-2: drop dashes and spaces; the rest must be exactly 7 or 8 ASCII digits."""
    if not isinstance(raw, str) or len(raw) > 32:
        return None
    digits = _PLATE_SEPARATORS.sub("", raw)
    return digits if _PLATE_DIGITS.match(digits) else None


def fuel_from_he(value: str | None) -> Fuel | None:
    return FUEL_FROM_HE.get(value.strip()) if value else None


def owner_type_from_he(value: str | None) -> OwnerType | None:
    return OWNER_TYPE_FROM_HE.get(value.strip()) if value else None


CAR_FIELDS = (
    "make_code",
    "make_he",
    "make_en",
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
    "tyre_front",
    "tyre_rear",
    "engine_model",
)


def _iso(value: Any) -> Any:
    return value.isoformat() if isinstance(value, date) else value


def today_utc() -> date:
    return datetime.now(UTC).date()


def is_stale(data_date: date | None, stale_days: int, today: date | None = None) -> bool:
    """NF-5.a: more than `stale_days` old. A dataset never loaded is stale."""
    if data_date is None:
        return True
    return ((today or today_utc()) - data_date).days > stale_days


def _data_date(db: Session, vehicle: Vehicle) -> date:
    dates = [
        d
        for d in db.scalars(select(Dataset.data_date).where(Dataset.name.in_(CARD_DATASETS))).all()
        if d is not None
    ]
    return min([vehicle.data_date, *dates])


def _specs(spec: ModelSpec) -> dict[str, Any]:
    return {
        "horsepower": spec.horsepower,
        "engine_cc": spec.engine_cc,
        "gearbox": spec.gearbox,
        "body_type_he": spec.body_type_he,
        "airbags": spec.airbags,
        "safety_systems": sorted(k for k, v in (spec.safety or {}).items() if v),
        "weight_kg": spec.weight_kg,
        "drive_technology_he": spec.drive_technology_he,
        "drive_technology": DRIVE_TECHNOLOGY_FROM_HE.get(spec.drive_technology_he),
    }


def car_seat_count(db: Session, car: dict[str, Any]) -> int | None:
    """Seat count is not on the car card; the spec sheet keeps it among its other columns."""
    key = (
        car.get("make_code"),
        car.get("model_code"),
        car.get("year"),
        car.get("model_type") or "",
    )
    if None in key[:3]:
        return None
    spec = db.get(ModelSpec, key)
    seats = (spec.extra or {}).get("mispar_moshavim") if spec else None
    return as_int(seats)


def car_card(db: Session, vehicle: Vehicle, stale_days: int = DEFAULT_STALE_DAYS) -> dict:
    """G-9.a: the full card for an `ok` plate: Hebrew as stored, enum codes beside (I-7)."""
    card: dict[str, Any] = {f: _iso(getattr(vehicle, f)) for f in CAR_FIELDS}
    plate = vehicle.plate

    owners = db.scalars(
        select(Ownership).where(Ownership.plate == plate).order_by(Ownership.start_month)
    ).all()
    card["owners"] = [
        {"owner_type": o.owner_type, "owner_type_he": o.owner_type_he, "start_month": o.start_month}
        for o in owners
    ]
    card["owner_count"] = len(owners)

    mileage = db.get(Mileage, plate)
    card["last_test_km"] = mileage.last_test_km if mileage else None
    card["never_tested"] = bool(mileage and mileage.never_tested)
    card["original_use"] = mileage.original_use if mileage else None
    card["original_use_he"] = mileage.original_use_he if mileage else None
    card["change_flags"] = (
        {
            "structural_change": mileage.structural_change,
            "lpg_added": mileage.lpg_added,
            "colour_changed": mileage.colour_changed,
            "tyre_changed": mileage.tyre_changed,
        }
        if mileage
        else None
    )

    recalls = db.execute(
        select(Recall, RecallCampaign.fix_he)
        .outerjoin(RecallCampaign, RecallCampaign.recall_id == Recall.recall_id)
        .where(Recall.plate == plate)
        .order_by(Recall.opened_on, Recall.recall_id)
    ).all()
    card["recalls"] = [
        {
            "recall_id": r.recall_id,
            "recall_type": r.recall_type,
            "recall_type_he": r.recall_type_he,
            "category": r.category,
            "category_he": r.category_he,
            "description_he": r.description_he,
            "opened_on": _iso(r.opened_on),
            "fix_he": fix,
        }
        for r, fix in recalls
    ]

    # G-9.b: the spec and price joins use the four keys; a miss is named, not an error.
    key = (vehicle.make_code, vehicle.model_code, vehicle.year, vehicle.model_type or "")
    has_key = None not in key[:3]
    spec = db.get(ModelSpec, key) if has_key else None
    price = db.get(ListPrice, key) if has_key else None
    card["specs"] = _specs(spec) if spec else None
    card["list_price"] = (
        {"price_nis": price.price_nis, "importer": price.importer} if price else None
    )
    card["missing_joins"] = [
        name for name, row in (("model_specs", spec), ("list_prices", price)) if row is None
    ]

    card["has_registry_history"] = mileage is not None or bool(owners)  # G-10.a
    card["needs_odometer_photo"] = card["never_tested"]  # L-14.a
    data_date = _data_date(db, vehicle)
    card["data_date"] = data_date.isoformat()
    card["stale"] = is_stale(data_date, stale_days)
    return card


@dataclass(frozen=True)
class LookupResult:
    outcome: LookupOutcome
    plate: str
    car: dict[str, Any] | None = None


def lookup_plate(db: Session, plate: str, stale_days: int = DEFAULT_STALE_DAYS) -> LookupResult:
    """G-8.a: the one lookup every caller uses. `plate` must already be normalised."""
    vehicle = db.get(Vehicle, plate)
    if vehicle is not None:  # in `vehicles` -> ok, whatever plate_status says
        return LookupResult(LookupOutcome.ok, plate, car_card(db, vehicle, stale_days))
    statuses = set(
        db.scalars(select(PlateStatusRow.status).where(PlateStatusRow.plate == plate)).all()
    )
    for wanted, outcome in STATUS_ORDER:
        if statuses & wanted:
            if outcome is LookupOutcome.ok_personal_import:
                # G-9.c: plate and status only.
                return LookupResult(
                    outcome, plate, {"plate": plate, "status": PlateStatus.personal_import.value}
                )
            return LookupResult(outcome, plate)
    return LookupResult(LookupOutcome.plate_not_found, plate)
