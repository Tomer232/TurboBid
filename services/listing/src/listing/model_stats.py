"""A car's model key and the published comparison of its model (G-13, C-19, spec 060 RI-4).

The figures describe the car's registration cohort, never this car: they are shown beside the
badges and after a plate lookup, and never read by the badge rules (spec 016 MS-2).

A comparison is served only when all of these hold, otherwise the reader gets nothing:
the car has a model key and was first registered in its manufacture year; the key has a
current published row (not a pre-060 one); that row is within the registry stale-days policy;
and its model type and commercial name are the car's own.
"""

from __future__ import annotations

from datetime import date, timedelta
from typing import Any

from sqlalchemy.orm import Session

from listing.models import ModelStats
from listing.registry import is_stale
from listing.schemas import ListingModelStatsOut, ModelRef, ModelStatsOut

MIN_VARIANT_CARS = 30


def model_ref(car: dict) -> ModelRef | None:
    """The car's model key; None when the registry has no model details (a personal import)."""
    if car.get("make_code") is None or car.get("model_code") is None or car.get("year") is None:
        return None
    return ModelRef(make_code=car["make_code"], model_code=car["model_code"], year=car["year"])


def normalized_commercial_name(name: str | None) -> str | None:
    """RI-1: trimmed, inner whitespace collapsed, upper case; the loader's SQL does the same."""
    if name is None:
        return None
    return " ".join(name.split()).upper() or None


def registered_in_manufacture_year(car: dict) -> bool:
    registration = car.get("first_registration")
    return isinstance(registration, str) and registration[:4] == str(car.get("year"))


def current_model_stats(
    db: Session, car: dict, stale_days: int, today: date | None = None
) -> ModelStats | None:
    """The car's published comparison row, or None (see the module docstring)."""
    key = model_ref(car)
    if key is None or not registered_in_manufacture_year(car):
        return None
    row = db.get(ModelStats, (key.make_code, key.model_code, key.year))
    if not is_served(row, stale_days, today):
        return None
    if row.model_type != car.get("model_type"):
        return None
    if row.commercial_name != normalized_commercial_name(car.get("commercial_name")):
        return None
    return row


def is_served(row: ModelStats | None, stale_days: int, today: date | None) -> bool:
    """RI-4: a published, still fresh row. A legacy row has no load date or publishing run."""
    return (
        row is not None
        and row.data_date is not None
        and row.run_id is not None
        and not is_stale(row.data_date, stale_days, today)
    )


def _figures(row: ModelStats) -> dict[str, Any]:
    reported = (row.km_reading_count or 0) + (row.no_test_count or 0)
    # RI-1: a small variant borrows its cohort's figures but never shows its own count.
    variant = row.variant_car_count
    shown_variant = variant if variant is not None and variant >= MIN_VARIANT_CARS else None
    return {
        "commercial_name": row.commercial_name,
        "model_type": row.model_type,
        "year": row.year,
        "car_count": row.car_count,
        "variant_car_count": shown_variant,
        "data_date": row.data_date,
        "built_at": row.built_at,
        "previous_data_date": row.previous_data_date,
        "car_count_change": row.car_count_change,
        "km_reading_count": row.km_reading_count,
        "no_test_count": row.no_test_count,
        "km_unavailable_count": row.car_count - reported,
        "mileage_withheld_reason": row.mileage_withheld_reason,
        "median_last_test_km": row.median_last_test_km,
        "median_test_age_months": row.median_test_age_months,
        "timeline_count": row.timeline_count,
        "median_owner_count": row.median_owner_count,
        "mileage_row_count": row.mileage_row_count,
        "leasing_or_rental_count": row.leasing_or_rental_count,
        "leasing_or_rental_share": row.leasing_or_rental_share,
        "open_recall_vehicles": row.open_recall_vehicles,
        "recall_campaigns": row.recall_campaigns,
        "colour_code": row.colour_code,
        "colour_count": row.colour_count,
        "colour_recognized": row.colour_recognized,
    }


def listing_model_stats(
    db: Session, car: dict, stale_days: int, today: date | None = None
) -> ListingModelStatsOut | None:
    """MS-1, RI-4: the comparison for a listing, a plate lookup or a sell turn."""
    row = current_model_stats(db, car, stale_days, today)
    return ListingModelStatsOut(**_figures(row)) if row else None


def internal_model_stats(
    db: Session, key: ModelRef, stale_days: int, today: date | None = None
) -> ModelStatsOut | None:
    """G-13: one model key's comparison for agent-service, never past its freshness."""
    row = db.get(ModelStats, (key.make_code, key.model_code, key.year))
    if not is_served(row, stale_days, today):
        return None
    return ModelStatsOut(
        **_figures(row),
        make_code=row.make_code,
        model_code=row.model_code,
        revision=row.run_id,
        fresh_until=row.data_date + timedelta(days=stale_days),
    )
