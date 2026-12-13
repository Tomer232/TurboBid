"""Dated model comparisons, published at the end of a registry load (spec 060, G-13, ADR 013).

    OK run with vehicles, mileage, ownership and recalls on one data date?
        no  -> skip: the previous publication and its timestamps stay as they are
        yes -> in one transaction:
            eligible cars -> cohorts of 30+ -> history rows for this date
            -> replace registry.model_stats -> commit (or roll everything back)

A cohort is one make, model type, normalised commercial name and manufacture year, counting
only cars first registered in that year. Each statistic needs its own support: at least 30
observations and at least half of the cohort's cars, or it is withheld. Readers never wait:
the swap is DELETE + INSERT, which does not block SELECT (NF-39.a).

Only aggregates leave this module. No plate, VIN or other identifier of a car is stored in
the history, logged or returned.
"""

from __future__ import annotations

import enum
import logging
import time
import uuid
from collections import Counter
from collections.abc import Callable, Mapping
from dataclasses import asdict, dataclass, replace
from datetime import UTC, date, datetime
from typing import Any

from sqlalchemy import Connection, Engine, text

from listing.registry_colours import colour_family

log = logging.getLogger("listing.model_comparisons")

COMPARISON_INPUTS = ("vehicles", "mileage", "ownership", "recalls")
MIN_COHORT_CARS = 30
MIN_OBSERVATIONS = 30
# RI-2 clarification: readings whose lease/rental share differs this much from the cohort's
# matched mileage rows do not stand for the cohort (a conservative product threshold).
MAX_LEASING_SKEW_POINTS = 20

COHORT_KEY = "make_code, model_type, commercial_name, year"


class PublicationStatus(enum.StrEnum):
    published = "published"
    skipped = "skipped"
    refused = "refused"
    failed = "failed"


@dataclass(frozen=True)
class PublicationResult:
    """What the run row records about the comparisons. `reason` is a fixed code."""

    status: PublicationStatus
    reason: str | None = None
    data_date: date | None = None
    cohorts: int = 0
    variant_keys: int = 0
    duration_s: float = 0.0

    def as_json(self) -> dict[str, Any]:
        out = asdict(self)
        out["status"] = self.status.value
        out["data_date"] = self.data_date.isoformat() if self.data_date else None
        return out


# ---------- when to publish ----------


def publication_date(
    conn: Connection, loaded: Mapping[str, str], run_ok: bool
) -> tuple[date | None, PublicationResult | None]:
    """The data date to publish for, or the reason not to. `loaded` maps each dataset of
    this run to its status."""
    if not run_ok:
        return None, PublicationResult(PublicationStatus.skipped, "run_not_ok")
    if any(loaded.get(name) != "ok" for name in COMPARISON_INPUTS):
        return None, PublicationResult(PublicationStatus.skipped, "inputs_not_loaded")
    dates = set(
        conn.execute(
            text("SELECT data_date FROM registry.datasets WHERE name = ANY(:names)"),
            {"names": list(COMPARISON_INPUTS)},
        ).scalars()
    )
    if len(dates) != 1 or None in dates:
        return None, PublicationResult(PublicationStatus.skipped, "mixed_data_dates")
    data_date = dates.pop()
    latest = conn.execute(
        text("SELECT max(data_date) FROM registry.model_stats_publications")
    ).scalar()
    if latest is not None and data_date < latest:
        return None, PublicationResult(PublicationStatus.refused, "older_than_published", data_date)
    return data_date, None


# ---------- the build, step by step ----------

ELIGIBLE_CARS_SQL = """
CREATE TEMP TABLE cohort_cars ON COMMIT DROP AS
SELECT
    v.plate, v.make_code, v.model_code, v.model_type, v.year, v.colour_he, v.last_test_date,
    upper(btrim(regexp_replace(v.commercial_name, '\\s+', ' ', 'g'))) AS commercial_name,
    split_part(v.first_registration, '-', 1)::int * 12
        + split_part(v.first_registration, '-', 2)::int AS registration_month
FROM registry.vehicles v
WHERE v.make_code IS NOT NULL AND v.model_code IS NOT NULL AND v.year IS NOT NULL
  AND btrim(coalesce(v.model_type, '')) <> ''
  AND btrim(coalesce(v.commercial_name, '')) <> ''
  AND v.first_registration IS NOT NULL
  AND split_part(v.first_registration, '-', 1)::int = v.year
"""

# One row per eligible car: what each statistic may count of it.
CAR_FACTS_SQL = """
CREATE TEMP TABLE cohort_car_facts ON COMMIT DROP AS
WITH periods AS (
    SELECT o.plate, count(*) AS n
    FROM registry.ownership o
    WHERE o.plate IN (SELECT plate FROM cohort_cars)
    GROUP BY o.plate
),
tested AS (
    SELECT
        c.plate,
        extract(year FROM c.last_test_date)::int * 12
            + extract(month FROM c.last_test_date)::int - c.registration_month AS age_months
    FROM cohort_cars c
    WHERE c.last_test_date IS NOT NULL AND c.last_test_date <= :data_date
)
SELECT
    c.make_code, c.model_type, c.commercial_name, c.year,
    m.plate IS NOT NULL AS has_mileage_row,
    coalesce(m.never_tested, false) AS no_test,
    CASE WHEN m.last_test_km > 0 AND t.age_months > 0 THEN m.last_test_km END AS reading_km,
    CASE WHEN m.last_test_km > 0 AND t.age_months > 0 THEN t.age_months END AS reading_age,
    coalesce(m.original_use IN ('leasing', 'rental'), false) AS leasing_or_rental,
    p.n AS periods,
    EXISTS (SELECT 1 FROM registry.recalls r WHERE r.plate = c.plate) AS has_open_recall
FROM cohort_cars c
LEFT JOIN registry.mileage m ON m.plate = c.plate
LEFT JOIN tested t ON t.plate = c.plate
LEFT JOIN periods p ON p.plate = c.plate
"""

COHORTS_SQL = f"""
CREATE TEMP TABLE cohorts ON COMMIT DROP AS
SELECT
    {COHORT_KEY},
    count(*) AS car_count,
    count(reading_km) AS km_reading_count,
    count(*) FILTER (WHERE no_test) AS no_test_count,
    percentile_cont(0.5) WITHIN GROUP (ORDER BY reading_km) AS median_km,
    percentile_cont(0.5) WITHIN GROUP (ORDER BY reading_age) AS median_age,
    count(periods) AS timeline_count,
    percentile_cont(0.5) WITHIN GROUP (ORDER BY periods) AS median_periods,
    count(*) FILTER (WHERE has_mileage_row) AS mileage_row_count,
    count(*) FILTER (WHERE has_mileage_row AND leasing_or_rental) AS leasing_or_rental_count,
    count(*) FILTER (WHERE reading_km IS NOT NULL AND leasing_or_rental) AS reading_leasing_count,
    count(*) FILTER (WHERE has_open_recall) AS open_recall_vehicles
FROM cohort_car_facts
GROUP BY {COHORT_KEY}
HAVING count(*) >= :min_cars
"""  # noqa: S608 - fixed column names only

CAMPAIGNS_SQL = f"""
CREATE TEMP TABLE cohort_campaigns ON COMMIT DROP AS
SELECT c.make_code, c.model_type, c.commercial_name, c.year, count(DISTINCT r.recall_id) AS n
FROM cohort_cars c
JOIN cohorts k USING ({COHORT_KEY})
JOIN registry.recalls r ON r.plate = c.plate
GROUP BY c.make_code, c.model_type, c.commercial_name, c.year
"""  # noqa: S608

COLOUR_LABELS_SQL = f"""
SELECT {COHORT_KEY}, c.colour_he, count(*) AS n
FROM cohort_cars c JOIN cohorts k USING ({COHORT_KEY})
GROUP BY {COHORT_KEY}, c.colour_he
"""  # noqa: S608

# A (make, model code, year) key belongs to a cohort only when all its eligible cars share
# one model type and commercial name; a key split across families is ambiguous and withheld.
VARIANT_KEYS_SQL = """
CREATE TEMP TABLE variant_keys ON COMMIT DROP AS
SELECT
    make_code, model_code, year,
    min(model_type) AS model_type, min(commercial_name) AS commercial_name,
    count(*) AS variant_car_count
FROM cohort_cars
GROUP BY make_code, model_code, year
HAVING count(DISTINCT (model_type, commercial_name)) = 1
"""


def _supported(observations: str, total: str = "k.car_count") -> str:
    """RI-2: at least 30 observations and at least half of the cohort's cars."""
    return f"({observations} >= {MIN_OBSERVATIONS} AND 2 * {observations} >= {total})"


# Why the two mileage medians are withheld, if they are: too few readings, or readings whose
# lease/rental share is 20+ points away from the matched rows' share. The shares are compared
# unrounded, as integers: |a/b - c/d| >= 20/100 <=> 100 * |a*d - c*b| >= 20 * b * d.
MILEAGE_WITHHELD_SQL = f"""
CASE
    WHEN NOT {_supported("k.km_reading_count")} THEN 'too_few_readings'
    WHEN 100 * abs(k.reading_leasing_count * k.mileage_row_count
                   - k.leasing_or_rental_count * k.km_reading_count)
         >= {MAX_LEASING_SKEW_POINTS} * k.km_reading_count * k.mileage_row_count
        THEN 'insufficient_comparable_readings'
END
"""

HISTORY_SQL = f"""
INSERT INTO registry.model_cohort_history (
    data_date, {COHORT_KEY}, run_id, car_count, km_reading_count, no_test_count,
    mileage_withheld_reason, median_last_test_km, median_test_age_months, timeline_count,
    median_owner_count, mileage_row_count, leasing_or_rental_count, open_recall_vehicles,
    recall_campaigns, colour_code, colour_count, colour_recognized)
WITH judged AS (
    SELECT k.*, {MILEAGE_WITHHELD_SQL} AS mileage_withheld_reason FROM cohorts k
)
SELECT
    :data_date, k.make_code, k.model_type, k.commercial_name, k.year, :run_id, k.car_count,
    k.km_reading_count, k.no_test_count, k.mileage_withheld_reason,
    CASE WHEN k.mileage_withheld_reason IS NULL THEN round(k.median_km::numeric)::int END,
    CASE WHEN k.mileage_withheld_reason IS NULL THEN k.median_age END,
    k.timeline_count,
    CASE WHEN {_supported("k.timeline_count")} THEN k.median_periods END,
    k.mileage_row_count,
    CASE WHEN {_supported("k.mileage_row_count")} THEN k.leasing_or_rental_count END,
    k.open_recall_vehicles, coalesce(p.n, 0),
    CASE WHEN {_supported("coalesce(c.recognized, 0)")} THEN c.colour_code END,
    CASE WHEN {_supported("coalesce(c.recognized, 0)")} THEN c.colour_count END,
    coalesce(c.recognized, 0)
FROM judged k
LEFT JOIN cohort_campaigns p USING ({COHORT_KEY})
LEFT JOIN cohort_colours c USING ({COHORT_KEY})
"""  # noqa: S608

CURRENT_STATS_SQL = """
INSERT INTO registry.model_stats (
    make_code, model_code, year, commercial_name, model_type, variant_car_count, car_count,
    recall_campaigns, median_last_test_km, leasing_or_rental_share, median_owner_count,
    built_at, data_date, run_id, previous_data_date, car_count_change, km_reading_count,
    no_test_count, mileage_withheld_reason, median_test_age_months, timeline_count,
    mileage_row_count, leasing_or_rental_count, open_recall_vehicles, colour_code, colour_count,
    colour_recognized)
SELECT
    v.make_code, v.model_code, v.year, h.commercial_name, h.model_type, v.variant_car_count,
    h.car_count, h.recall_campaigns, h.median_last_test_km,
    h.leasing_or_rental_count::float / nullif(h.mileage_row_count, 0),
    h.median_owner_count, :built_at, h.data_date, h.run_id,
    p.data_date, h.car_count - p.car_count, h.km_reading_count, h.no_test_count,
    h.mileage_withheld_reason, h.median_test_age_months, h.timeline_count, h.mileage_row_count,
    h.leasing_or_rental_count, h.open_recall_vehicles, h.colour_code, h.colour_count,
    h.colour_recognized
FROM variant_keys v
JOIN registry.model_cohort_history h
    ON h.data_date = :data_date AND h.make_code = v.make_code AND h.model_type = v.model_type
   AND h.commercial_name = v.commercial_name AND h.year = v.year
LEFT JOIN registry.model_cohort_history p
    ON p.data_date = :previous_date AND p.make_code = h.make_code
   AND p.model_type = h.model_type AND p.commercial_name = h.commercial_name
   AND p.year = h.year
"""


@dataclass(frozen=True)
class CohortColour:
    colour_code: str | None
    colour_count: int | None
    recognized: int


def cohort_colour(labels: Mapping[str | None, int]) -> CohortColour:
    """The most common recognised family of one cohort; a tie names none (RI-2)."""
    families: Counter[str] = Counter()
    for label, count in labels.items():
        family = colour_family(label)
        if family is not None:
            families[family] += count
    recognized = sum(families.values())
    ranked = families.most_common(2)
    if not ranked or (len(ranked) == 2 and ranked[0][1] == ranked[1][1]):
        return CohortColour(None, None, recognized)
    return CohortColour(ranked[0][0], ranked[0][1], recognized)


def _store_colours(conn: Connection) -> None:
    labels: dict[tuple, dict[str | None, int]] = {}
    for make_code, model_type, name, year, label, count in conn.execute(text(COLOUR_LABELS_SQL)):
        labels.setdefault((make_code, model_type, name, year), {})[label] = count
    conn.execute(
        text(
            "CREATE TEMP TABLE cohort_colours (make_code text, model_type text, "
            "commercial_name text, year int, colour_code text, colour_count int, "
            "recognized int) ON COMMIT DROP"
        )
    )
    rows = []
    for key, by_label in labels.items():
        colour = cohort_colour(by_label)
        rows.append((*key, colour.colour_code, colour.colour_count, colour.recognized))
    raw = conn.connection.driver_connection
    with raw.cursor() as cur, cur.copy("COPY cohort_colours FROM STDIN") as copy:
        for row in rows:
            copy.write_row(row)


def _previous_date(conn: Connection, data_date: date) -> date | None:
    return conn.execute(
        text("SELECT max(data_date) FROM registry.model_stats_publications WHERE data_date < :d"),
        {"d": data_date},
    ).scalar()


def _record_publication(
    conn: Connection, data_date: date, run_id: uuid.UUID, built_at: datetime
) -> tuple[int, int]:
    cohorts = conn.execute(text("SELECT count(*) FROM cohorts")).scalar_one()
    variant_keys = conn.execute(
        text(
            f"SELECT count(*) FROM variant_keys JOIN cohorts USING ({COHORT_KEY})"  # noqa: S608
        )
    ).scalar_one()
    # A same-date retry replaces that date's publication; the previous date stays put.
    conn.execute(
        text(
            """
            INSERT INTO registry.model_stats_publications
                (data_date, run_id, built_at, cohort_count, variant_key_count)
            VALUES (:d, :run_id, :built_at, :cohorts, :variant_keys)
            ON CONFLICT (data_date) DO UPDATE SET
                run_id = EXCLUDED.run_id, built_at = EXCLUDED.built_at,
                cohort_count = EXCLUDED.cohort_count,
                variant_key_count = EXCLUDED.variant_key_count
            """
        ),
        {
            "d": data_date,
            "run_id": run_id,
            "built_at": built_at,
            "cohorts": cohorts,
            "variant_keys": variant_keys,
        },
    )
    return cohorts, variant_keys


def build_publication(
    conn: Connection, data_date: date, run_id: uuid.UUID, built_at: datetime
) -> tuple[int, int]:
    """Every step of one publication, on a connection inside its transaction."""
    conn.execute(text(ELIGIBLE_CARS_SQL))
    conn.execute(text(CAR_FACTS_SQL), {"data_date": data_date})
    conn.execute(text(COHORTS_SQL), {"min_cars": MIN_COHORT_CARS})
    conn.execute(text(CAMPAIGNS_SQL))
    _store_colours(conn)
    conn.execute(text(VARIANT_KEYS_SQL))
    cohorts, variant_keys = _record_publication(conn, data_date, run_id, built_at)
    conn.execute(
        text("DELETE FROM registry.model_cohort_history WHERE data_date = :d"), {"d": data_date}
    )
    conn.execute(text(HISTORY_SQL), {"data_date": data_date, "run_id": run_id})
    conn.execute(text("DELETE FROM registry.model_stats"))
    conn.execute(
        text(CURRENT_STATS_SQL),
        {
            "data_date": data_date,
            "previous_date": _previous_date(conn, data_date),
            "built_at": built_at,
        },
    )
    return cohorts, variant_keys


def publish_model_comparisons(
    engine: Engine,
    run_id: uuid.UUID,
    loaded: Mapping[str, str],
    run_ok: bool,
    before_commit: Callable[[], None] | None = None,
) -> PublicationResult:
    """RI-3: publish this run's comparisons, or leave the last publication untouched.
    Never raises; a failure rolls back and is reported with a fixed reason code."""
    started = time.monotonic()
    try:
        with engine.begin() as conn:
            data_date, not_published = publication_date(conn, loaded, run_ok)
            if not_published is not None:
                result = not_published
            else:
                assert data_date is not None
                cohorts, variant_keys = build_publication(
                    conn, data_date, run_id, datetime.now(UTC)
                )
                if before_commit:
                    before_commit()
                result = PublicationResult(
                    PublicationStatus.published, None, data_date, cohorts, variant_keys
                )
    except Exception as exc:  # noqa: BLE001 - the run records the failure and goes on
        # The type only: a database message could quote a row's values.
        log.error("registry model stats failed", extra={"error": type(exc).__name__})
        result = PublicationResult(PublicationStatus.failed, "build_failed")
    result = replace(result, duration_s=round(time.monotonic() - started, 2))
    log.info("registry model stats", extra=result.as_json())
    return result
