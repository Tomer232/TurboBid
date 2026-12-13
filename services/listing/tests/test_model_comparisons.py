"""Spec 060 RI-1 and RI-2: which cars form a cohort and what each statistic may say (AC1, AC2).

Real Postgres, made-up cars written straight into the registry tables, then one publication.
"""

from __future__ import annotations

import logging
import statistics
from datetime import date, timedelta
from typing import get_args

import pytest
from comparison_testkit import (
    LOAD_DATE,
    add_cars,
    add_mileage,
    add_periods,
    add_recalls,
    cars,
    cohort_rows,
    current_rows,
    publish,
)
from listing.model_comparisons import PublicationStatus, cohort_colour
from listing.model_stats import listing_model_stats
from listing.registry_colours import COLOUR_FAMILIES, colour_family
from listing.schemas import ColourFamilyCode
from listing_testkit import vehicle_row
from sqlalchemy import text

Q3 = ("990", "P", "Q3", 2024)
SPORTBACK = ("990", "P", "Q3 SPORTBACK", 2024)
STALE_DAYS = 3


def car_of(rows: list[dict], index: int = 0) -> dict:
    """A car card as a listing snapshot holds it, from one inserted row."""
    return {key: value for key, value in rows[index].items() if key != "data_date"}


# ---------- AC1: cohorts ----------


def test_ac1_small_variants_pool_and_sportback_stays_apart(engine, db):
    """RI-1: two model codes of one commercial name pool into a cohort; the Sportback is its
    own cohort; a sparse variant gets the family figures without its own small count."""
    big = add_cars(engine, cars(31, model_code="100"))
    small_rows = cars(4, model_code="101") + cars(1, model_code="101", commercial_name=" q3  ")
    add_cars(engine, small_rows)
    sportback_rows = cars(30, model_code="102", commercial_name="Q3 SPORTBACK")
    add_cars(engine, sportback_rows)

    assert publish(engine).status is PublicationStatus.published

    cohorts = cohort_rows(engine)
    assert {key: row["car_count"] for key, row in cohorts.items()} == {Q3: 36, SPORTBACK: 30}
    current = current_rows(engine)
    assert {key: row["variant_car_count"] for key, row in current.items()} == {
        ("990", "100", 2024): 31,
        ("990", "101", 2024): 5,
        ("990", "102", 2024): 30,
    }
    sparse = listing_model_stats(db, car_of(small_rows, 4), STALE_DAYS, LOAD_DATE)
    assert sparse.car_count == 36 and sparse.commercial_name == "Q3"
    assert sparse.variant_car_count is None  # 5 cars: never shown
    shown = listing_model_stats(db, {**car_of(small_rows), "model_code": "100"}, 3, LOAD_DATE)
    assert shown.variant_car_count == 31
    assert len(big) == 31


def test_ac1_makes_types_and_registration_years_stay_disjoint(engine):
    """RI-1: another make, another model type or registration in another year is never pooled;
    a car first registered after its manufacture year is not compared at all."""
    add_cars(engine, cars(30))
    add_cars(engine, cars(30, make_code="991"))
    add_cars(engine, cars(30, model_type="M"))
    add_cars(engine, cars(29, year=2023, first_registration="2023-05"))
    add_cars(engine, cars(5, year=2023, first_registration="2024-01"))  # registered a year later

    publish(engine)

    assert {key: row["car_count"] for key, row in cohort_rows(engine).items()} == {
        Q3: 30,
        ("991", "P", "Q3", 2024): 30,
        ("990", "M", "Q3", 2024): 30,
    }  # the 2023 cohort has 29 eligible cars, one short


@pytest.mark.parametrize(("count", "published"), [(29, False), (30, True)])
def test_ac1_cohort_boundary_is_30_cars(engine, count, published):
    add_cars(engine, cars(count))
    publish(engine)
    assert (Q3 in cohort_rows(engine)) is published


def test_ac1_malformed_cars_are_left_out(engine):
    """RI-1: usable make/model codes, name, type, year and registration month are required."""
    add_cars(engine, cars(30))
    add_cars(
        engine,
        [
            *cars(1, commercial_name=None),
            *cars(1, commercial_name="   "),
            *cars(1, model_type=None),
            *cars(1, model_type=" "),
            *cars(1, model_code=None),
            *cars(1, year=None),
            *cars(1, first_registration=None),
        ],
    )
    publish(engine)
    assert cohort_rows(engine)[Q3]["car_count"] == 30


def test_ac1_an_ambiguous_model_key_is_withheld(engine, db):
    """RI-1: one model code under two commercial names maps to two families: no lookup, while
    both cohorts still publish under their other codes."""
    add_cars(engine, cars(30, model_code="300", commercial_name="A4"))
    add_cars(engine, cars(30, model_code="301", commercial_name="A4 AVANT"))
    split = cars(2, model_code="302", commercial_name="A4") + cars(
        2, model_code="302", commercial_name="A4 AVANT"
    )
    add_cars(engine, split)

    publish(engine)

    assert set(current_rows(engine)) == {("990", "300", 2024), ("990", "301", 2024)}
    assert listing_model_stats(db, car_of(split), STALE_DAYS, LOAD_DATE) is None


def test_ac1_one_vote_per_car_with_many_recalls_and_periods(engine):
    """RI-1: a car with three open campaigns and three ownership periods counts once."""
    plates = add_cars(engine, cars(30))
    add_recalls(engine, plates[0], [9001, 9002, 9003])
    add_recalls(engine, plates[1], [9001])
    add_periods(engine, plates[0], ["2024-03", "2024-09", "2025-02"], "private")

    publish(engine)

    row = cohort_rows(engine)[Q3]
    assert row["car_count"] == 30
    assert row["open_recall_vehicles"] == 2
    assert row["recall_campaigns"] == 3
    assert row["timeline_count"] == 1


def test_ac1_snapshot_must_match_the_published_family(engine, db):
    """RI-1, RI-4: a listing whose snapshot names another family or year gets nothing."""
    rows = cars(30)
    add_cars(engine, rows)
    publish(engine)
    car = car_of(rows)
    assert listing_model_stats(db, car, STALE_DAYS, LOAD_DATE) is not None
    for changed in (
        {"commercial_name": "Q3 SPORTBACK"},
        {"model_type": "M"},
        {"first_registration": "2025-01"},
        {"first_registration": None},
    ):
        assert listing_model_stats(db, car | changed, STALE_DAYS, LOAD_DATE) is None


# ---------- AC2: mileage ----------


def test_ac2_mileage_counts_validity_and_median(engine):
    """RI-2: valid readings (positive, tested after the registration month, not after the load
    date), source zero and the rest; an even median rounds; an extreme reading stays in."""
    plates = add_cars(engine, cars(40, first_registration="2024-01"))
    readings = [10_000 + 1_000 * i for i in range(29)] + [1_479_552]
    test_months = [2 + i % 10 for i in range(30)]  # 1 to 10 months after registration
    for plate, km, month in zip(plates[:30], readings, test_months, strict=True):
        add_mileage(engine, plate, km)
        set_test_date(engine, plate, date(2024, month, 15))
    for plate in plates[30:34]:
        add_mileage(engine, plate, 0)  # source zero: no test yet
    add_mileage(engine, plates[34], None)  # blank reading
    add_mileage(engine, plates[35], 5_000)
    set_test_date(engine, plates[35], date(2024, 1, 20))  # same month as registration
    add_mileage(engine, plates[36], 5_000)
    set_test_date(engine, plates[36], LOAD_DATE + timedelta(days=1))  # after the load date
    add_mileage(engine, plates[37], 5_000)  # no test date at all
    # plates[38:] have no mileage row

    publish(engine)

    row = cohort_rows(engine)[Q3]
    assert (row["car_count"], row["km_reading_count"], row["no_test_count"]) == (40, 30, 4)
    assert row["median_last_test_km"] == 24_500  # (24,000 + 25,000) / 2
    expected_age = statistics.median(month - 1 for month in test_months)
    assert row["median_test_age_months"] == pytest.approx(expected_age)


def set_test_date(engine, plate: str, tested: date) -> None:
    with engine.begin() as conn:
        conn.execute(
            text("UPDATE registry.vehicles SET last_test_date = :d WHERE plate = :p"),
            {"d": tested, "p": plate},
        )


def test_ac2_median_rounds_half_up(engine):
    plates = add_cars(engine, cars(30, first_registration="2024-01"))
    for i, plate in enumerate(plates):
        add_mileage(engine, plate, 1_000 + i)  # 15th and 16th: 1,014 and 1,015
        set_test_date(engine, plate, date(2025, 1, 10))
    publish(engine)
    assert cohort_rows(engine)[Q3]["median_last_test_km"] == 1_015  # 1,014.5


@pytest.mark.parametrize(
    ("cohort", "readings", "supported"),
    [(40, 29, False), (40, 30, True), (70, 34, False), (70, 35, True)],
)
def test_ac2_mileage_needs_30_readings_and_half_the_cohort(engine, cohort, readings, supported):
    plates = add_cars(engine, cars(cohort, first_registration="2024-01"))
    for plate in plates[:readings]:
        add_mileage(engine, plate, 20_000)
        set_test_date(engine, plate, date(2025, 1, 10))
    publish(engine)
    row = cohort_rows(engine)[Q3]
    assert row["km_reading_count"] == readings
    assert (row["median_last_test_km"] is not None) is supported
    assert (row["median_test_age_months"] is not None) is supported


def test_ac2_young_cohort_with_8_of_239_readings_shows_no_estimate(engine, db):
    """The measured 2024 Q3: 8 positive readings of 239 cars. Both medians are withheld; the
    count of readings is what is said instead."""
    rows = cars(239, first_registration="2024-02")
    plates = add_cars(engine, rows)
    for plate in plates[:8]:
        add_mileage(engine, plate, 28_000, original_use="leasing")
        set_test_date(engine, plate, date(2025, 11, 1))
    for plate in plates[8:238]:
        add_mileage(engine, plate, 0)
    add_mileage(engine, plates[238], None)

    publish(engine)

    out = listing_model_stats(db, car_of(rows), STALE_DAYS, LOAD_DATE)
    assert (out.car_count, out.km_reading_count, out.no_test_count) == (239, 8, 230)
    assert out.km_unavailable_count == 1
    assert out.median_last_test_km is None and out.median_test_age_months is None


def add_readings(engine, plates: list[str], leasing: int) -> None:
    """A valid last-test reading for each car; the first `leasing` marked leasing."""
    for i, plate in enumerate(plates):
        add_mileage(engine, plate, 20_000 + i, original_use="leasing" if i < leasing else None)
        set_test_date(engine, plate, date(2025, 1, 10))


def add_no_test_rows(engine, plates: list[str], leasing: int) -> None:
    for i, plate in enumerate(plates):
        add_mileage(engine, plate, 0, original_use="leasing" if i < leasing else None)


@pytest.mark.parametrize(("other_leasing", "withheld"), [(16, True), (17, False)])
def test_ac2_mileage_withheld_at_a_20_point_leasing_skew(engine, db, other_leasing, withheld):
    """RI-2 clarification: 40 readings, all leasing (100%), against 70 matched rows of which
    40 + 16 = 56 are leasing (80%): exactly 20 points apart, withheld. With 57 (81.4%) the
    gap is under 20 points and the medians show. Coverage counts stay either way."""
    rows = cars(70, first_registration="2024-01")
    plates = add_cars(engine, rows)
    add_readings(engine, plates[:40], leasing=40)
    add_no_test_rows(engine, plates[40:], leasing=other_leasing)

    publish(engine)

    out = listing_model_stats(db, car_of(rows), STALE_DAYS, LOAD_DATE)
    assert (out.km_reading_count, out.no_test_count, out.mileage_row_count) == (40, 30, 70)
    if withheld:
        assert out.mileage_withheld_reason == "insufficient_comparable_readings"
        assert out.median_last_test_km is None and out.median_test_age_months is None
    else:
        assert out.mileage_withheld_reason is None
        assert out.median_last_test_km is not None and out.median_test_age_months is not None


def test_ac2_high_coverage_skewed_sample_is_withheld(engine, db):
    """RI-2 clarification, the Picanto shape: 60% of the cohort has a reading, enough for the
    ordinary support rule, but 59/60 readings are leasing against 61/100 matched rows."""
    rows = cars(100, first_registration="2024-01")
    plates = add_cars(engine, rows)
    add_readings(engine, plates[:60], leasing=59)
    add_no_test_rows(engine, plates[60:], leasing=2)

    publish(engine)

    out = listing_model_stats(db, car_of(rows), STALE_DAYS, LOAD_DATE)
    assert out.mileage_withheld_reason == "insufficient_comparable_readings"
    assert out.median_last_test_km is None and out.median_test_age_months is None
    assert (out.km_reading_count, out.leasing_or_rental_count) == (60, 61)


def test_ac2_too_few_readings_has_its_own_reason(engine, db):
    rows = cars(40, first_registration="2024-01")
    plates = add_cars(engine, rows)
    add_readings(engine, plates[:29], leasing=0)
    publish(engine)
    out = listing_model_stats(db, car_of(rows), STALE_DAYS, LOAD_DATE)
    assert out.mileage_withheld_reason == "too_few_readings"


# ---------- AC2: ownership periods, leasing marker, open records ----------


def test_ac2_ownership_periods_dealers_and_unknown_history(engine):
    """RI-2: recorded start months per car, dealers included; a car with no timeline is
    unknown, not zero."""
    plates = add_cars(engine, cars(40))
    for plate in plates[:20]:
        add_periods(engine, plate, ["2024-03"], "private")
    for plate in plates[20:30]:
        add_periods(engine, plate, ["2024-03", "2024-04"], "dealer")
    for plate in plates[30:32]:
        add_periods(engine, plate, ["2024-03", "2024-05", "2025-01"], "private")
    publish(engine)
    row = cohort_rows(engine)[Q3]
    assert row["timeline_count"] == 32
    assert row["median_owner_count"] == 1.0


def test_ac2_ownership_withheld_without_support(engine):
    plates = add_cars(engine, cars(60))
    for plate in plates[:29]:
        add_periods(engine, plate, ["2024-03"], "private")
    publish(engine)
    row = cohort_rows(engine)[Q3]
    assert (row["timeline_count"], row["median_owner_count"]) == (29, None)


def test_ac2_leasing_share_uses_matched_mileage_rows(engine, db):
    """RI-2: the denominator is cars with a mileage row; a blank marker is unmarked; a car with
    no mileage row is outside the denominator, and the current holder is never read."""
    rows = cars(40, owner_type="leasing")
    plates = add_cars(engine, rows)
    for plate in plates[:9]:
        add_mileage(engine, plate, 0, original_use="leasing")
    add_mileage(engine, plates[9], 0, original_use="rental")
    for plate in plates[10:32]:
        add_mileage(engine, plate, 0)  # blank: ordinary
    publish(engine)
    out = listing_model_stats(db, car_of(rows), STALE_DAYS, LOAD_DATE)
    assert (out.mileage_row_count, out.leasing_or_rental_count) == (32, 10)
    assert out.leasing_or_rental_share == pytest.approx(10 / 32)


def test_ac2_leasing_withheld_under_half_coverage(engine):
    plates = add_cars(engine, cars(70))
    for plate in plates[:34]:
        add_mileage(engine, plate, 0, original_use="leasing")
    publish(engine)
    row = cohort_rows(engine)[Q3]
    assert (row["mileage_row_count"], row["leasing_or_rental_count"]) == (34, None)


def test_ac2_zero_open_records(engine):
    add_cars(engine, cars(30))
    publish(engine)
    row = cohort_rows(engine)[Q3]
    assert (row["open_recall_vehicles"], row["recall_campaigns"]) == (0, 0)


# ---------- AC2: colour ----------


@pytest.mark.nodb
@pytest.mark.parametrize(
    ("label", "family"),
    [
        ("לבן", "white"),
        ("לבן שנהב", "white"),
        ("שחור", "black"),
        ("שחור מטלי", "black"),
        ("אפור", "grey"),
        ("אפור כהה מטלי", "grey"),
        ("אפור מטאלי", "grey"),
        ("כסף", "silver"),
        ("כסף מטלי", "silver"),
        ("בז'", "beige"),
        ("  לבן   ", "white"),
        ("בורדו", None),  # unknown word
        ("לבן שחור", None),  # two families
        ("מטלי", None),  # finish alone
        ("", None),
        (None, None),
    ],
)
def test_ac2_colour_families(label, family):
    assert colour_family(label) == family


@pytest.mark.nodb
def test_ac2_colour_codes_match_the_api_enum():
    assert set(get_args(ColourFamilyCode)) == set(COLOUR_FAMILIES)


@pytest.mark.nodb
def test_ac2_colour_tie_is_hidden_and_unknown_skipped():
    tie = cohort_colour({"לבן": 20, "שחור": 15, "שחור מטלי": 5, "בורדו": 3})
    assert (tie.colour_code, tie.colour_count, tie.recognized) == (None, None, 40)
    lead = cohort_colour({"לבן שנהב": 21, "לבן": 1, "אפור כהה מטלי": 12, None: 2})
    assert (lead.colour_code, lead.colour_count, lead.recognized) == ("white", 22, 34)


def test_ac2_colour_in_a_publication(engine):
    """RI-2: synonyms merge, silver stays apart from grey, unknown labels are skipped, and the
    family needs 30 recognised cars and half the cohort."""
    add_cars(engine, cars(15, colour_he="לבן שנהב") + cars(6, colour_he="לבן"))
    add_cars(engine, cars(8, colour_he="אפור כהה מטלי") + cars(8, colour_he="כסף מטלי"))
    add_cars(engine, cars(3, colour_he="בורדו"))
    publish(engine)
    row = cohort_rows(engine)[Q3]
    assert (row["colour_code"], row["colour_count"], row["colour_recognized"]) == ("white", 21, 37)


def test_ac2_colour_withheld_when_few_are_recognised(engine):
    add_cars(engine, cars(29, colour_he="לבן") + cars(31, colour_he="בורדו"))
    publish(engine)
    row = cohort_rows(engine)[Q3]
    assert (row["colour_code"], row["colour_count"], row["colour_recognized"]) == (None, None, 29)


# ---------- privacy ----------


def test_ac5_no_identifiers_in_history_or_logs(engine, caplog):
    """RI-1, AC5: history holds aggregates only, and the publication log names no car."""
    plates = add_cars(engine, cars(30))
    with caplog.at_level(logging.INFO):
        publish(engine)
    columns = set(next(iter(cohort_rows(engine).values())))
    assert not columns & {"plate", "vin", "vin_raw"}
    logged = " ".join(f"{r.getMessage()} {r.__dict__}" for r in caplog.records)
    assert not any(plate in logged for plate in plates)
    assert vehicle_row()["vin"] not in logged
