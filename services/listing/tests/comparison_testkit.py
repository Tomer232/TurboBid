"""Helpers for spec 060: made-up cohorts written straight into the registry tables, and a
publication run on them. Plates are invented 7-digit numbers; nothing here is real data."""

from __future__ import annotations

import uuid
from collections.abc import Iterable
from datetime import UTC, date, datetime
from typing import Any

from listing.model_comparisons import (
    COMPARISON_INPUTS,
    PublicationResult,
    publish_model_comparisons,
)
from listing.models import Mileage, ModelStats, Ownership, Recall, Vehicle
from listing_testkit import vehicle_row
from sqlalchemy import Engine, text
from sqlalchemy.orm import Session

LOAD_DATE = date(2026, 12, 12)
LOADED = dict.fromkeys(COMPARISON_INPUTS, "ok")

# A 2024 cohort, first registered in 2024: the defaults every car below starts from.
Q3 = {
    "make_code": "990",
    "make_en": "Audi",
    "model_code": "100",
    "model_type": "P",
    "commercial_name": "Q3",
    "year": 2024,
    "first_registration": "2024-03",
    "last_test_date": None,
    "colour_he": "לבן",
}

_next_plate = iter(range(4_000_000, 9_000_000))


def new_plate() -> str:
    return str(next(_next_plate))


def cars(count: int, **overrides: Any) -> list[dict[str, Any]]:
    """`count` cars of the Q3 cohort, each field overridable."""
    return [vehicle_row(new_plate(), **(Q3 | overrides)) for _ in range(count)]


def add_cars(engine: Engine, rows: Iterable[dict[str, Any]]) -> list[str]:
    rows = list(rows)
    with Session(engine) as s:
        s.add_all(Vehicle(**row) for row in rows)
        s.commit()
    return [row["plate"] for row in rows]


def add_mileage(engine: Engine, plate: str, km: int | None, **fields: Any) -> None:
    with Session(engine) as s:
        s.add(
            Mileage(
                plate=plate,
                last_test_km=km if km else None,
                never_tested=km == 0,
                **fields,
            )
        )
        s.commit()


def add_periods(engine: Engine, plate: str, months: Iterable[str], owner_type: str) -> None:
    with Session(engine) as s:
        s.add_all(Ownership(plate=plate, start_month=m, owner_type=owner_type) for m in months)
        s.commit()


def add_recalls(engine: Engine, plate: str, recall_ids: Iterable[int]) -> None:
    with Session(engine) as s:
        s.add_all(Recall(plate=plate, recall_id=recall_id) for recall_id in recall_ids)
        s.commit()


def mark_loaded(engine: Engine, data_date: date = LOAD_DATE) -> None:
    """The four comparison inputs, as the loader records a good load of each."""
    with engine.begin() as conn:
        for name in COMPARISON_INPUTS:
            conn.execute(
                text(
                    "INSERT INTO registry.datasets (name, resource_id, data_date, row_count, "
                    "last_run_at, last_status) VALUES (:n, 'test', :d, 1, now(), 'ok') "
                    "ON CONFLICT (name) DO UPDATE SET data_date = EXCLUDED.data_date"
                ),
                {"n": name, "d": data_date},
            )


def publish(engine: Engine, data_date: date = LOAD_DATE) -> PublicationResult:
    mark_loaded(engine, data_date)
    return publish_model_comparisons(engine, uuid.uuid4(), LOADED, run_ok=True)


def cohort_rows(engine: Engine, data_date: date = LOAD_DATE) -> dict[tuple, dict[str, Any]]:
    """The history rows of one date, by (make, type, name, year)."""
    with engine.connect() as conn:
        rows = conn.execute(
            text("SELECT * FROM registry.model_cohort_history WHERE data_date = :d"),
            {"d": data_date},
        ).mappings()
        return {
            (r["make_code"], r["model_type"], r["commercial_name"], r["year"]): dict(r)
            for r in rows
        }


def current_rows(engine: Engine) -> dict[tuple, dict[str, Any]]:
    """registry.model_stats, by (make, model code, year)."""
    with engine.connect() as conn:
        rows = conn.execute(text("SELECT * FROM registry.model_stats")).mappings()
        return {(r["make_code"], r["model_code"], r["year"]): dict(r) for r in rows}


COROLLA_STATS = {
    "make_code": "413",
    "model_code": "1092",
    "year": 2019,
    "commercial_name": "COROLLA",
    "model_type": "P",
    "car_count": 1234,
    "variant_car_count": 900,
    "recall_campaigns": 2,
    "open_recall_vehicles": 310,
    "km_reading_count": 1100,
    "no_test_count": 20,
    "mileage_withheld_reason": None,
    "median_last_test_km": 61000,
    "median_test_age_months": 70.0,
    "timeline_count": 1200,
    "median_owner_count": 2.0,
    "mileage_row_count": 1150,
    "leasing_or_rental_count": 287,
    "leasing_or_rental_share": 287 / 1150,
    "colour_code": "white",
    "colour_count": 500,
    "colour_recognized": 1200,
    "previous_data_date": None,
    "car_count_change": None,
    "built_at": datetime(2026, 12, 5, 3, 0, tzinfo=UTC),
}


def add_published_stats(engine: Engine, data_date: date, **overrides: Any) -> dict[str, Any]:
    """A spec 060 row for listing_testkit's car (2019 Corolla, registered 2019-04)."""
    row = COROLLA_STATS | {"data_date": data_date, "run_id": uuid.uuid4()} | overrides
    with Session(engine) as s:
        s.add(ModelStats(**row))
        s.commit()
    return row
