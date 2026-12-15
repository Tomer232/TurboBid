"""Find's hard conditions (spec 050.2; 048 S1 to S3, S7, B001 to B060).

Every condition is applied in SQL, or by the one sports rule definition, before the 200
cap, ranking and fallback. A car whose record lacks a value never satisfies a condition,
an exclusion included. Postgres is real; the cars are made up, with the make, commercial
name and trim spellings the live registry uses (MX 5 S, POLO GTI, I20N PERFORMANCE,
Q3 S LINE, NIRO PHEV). Each check names the 048 case it probes.
"""

from __future__ import annotations

from typing import Any

import pytest
from find_testkit import INVENTORY, inventory
from listing import find
from listing.find_criteria import Search
from listing.schemas import FindConstraints, FindFilters
from listing.sports_cars import SportsRequest

ALL = set(INVENTORY)
STALE_DAYS = 3  # the deployed REGISTRY_STALE_DAYS; the test registry is fresh
__all__ = ["inventory"]  # the fixture, imported for pytest


@pytest.fixture
def eligible(db, clock, inventory):
    names = {listing_id: name for name, listing_id in inventory.items()}

    def _eligible(
        filters: dict[str, Any] | None = None,
        sports: SportsRequest | None = None,
        **constraints: Any,
    ) -> set[str]:
        search = Search(
            filters=FindFilters(**(filters or {})),
            constraints=FindConstraints(**constraints),
            sports=sports,
        )
        rows = find.eligible_candidates(db, search, clock(), STALE_DAYS).prefix
        return {names[str(row.id)] for row in rows}

    return _eligible


def test_prices_are_whole_shekel_bounds(eligible):
    """048 S3, B001, B004, B006, B007, B009: "under" is strict, "up to" inclusive; agent-
    service sends both as inclusive whole shekels."""
    assert eligible({"max_price": 45_499}) == {"yaris", "mazda2", "peugeot_2008", "peugeot_208"}
    assert eligible({"max_price": 30_000, "body_type": ["hatchback"]}) == {"mazda2"}
    assert eligible({"max_price": 42_500}, min_price=30_000) == {"mazda2", "peugeot_2008"}
    assert eligible({"max_price": 40_000}, min_price=25_001) == {"mazda2"}
    assert eligible(min_price=90_000) == {"mx5", "polo_gti", "i20n", "q3_s_line"}
    suvs_to_80k = {"peugeot_2008", "niro_ev", "niro_phev", "sportage", "xc60", "xv"}
    assert eligible({"max_price": 80_000, "body_type": ["suv"]}) == suvs_to_80k
    assert "corolla" in eligible({"max_price": 80_000})
    assert "corolla_hybrid" not in eligible({"max_price": 80_000})


def test_odometer_bounds_use_the_listed_mileage(eligible):
    """048 B021, B023, B024, B025: at most 482 km (300 miles) keeps 482 and drops 483; under
    100,000 km keeps 99,999; a diesel between 120,000 and 150,000 keeps both ends."""
    assert eligible(max_mileage_km=482) == {"yaris"}
    under_100k = eligible(max_mileage_km=99_999)
    assert {"corolla", "yaris", "mazda3"} <= under_100k
    assert under_100k.isdisjoint({"corolla_hybrid", "mazda2", "peugeot_2008", "sportage"})
    assert eligible({"fuel": ["diesel"]}, min_mileage_km=120_000, max_mileage_km=150_000) == {
        "sportage"
    }
    assert eligible(min_mileage_km=120_000, max_mileage_km=120_000) == {"peugeot_2008"}


def test_model_and_trim_names_follow_the_registry(eligible):
    """048 B014 to B017, B020, B029, B034, B035: model names match the start of the
    commercial name, so Mazda 3 is not Mazda 2 or MX 5 and Peugeot 2008 is not 208."""
    assert eligible({"make": "Mazda"}, models=["3"]) == {"mazda3"}
    assert eligible({"make": "מאזדה"}, models=["MX-5"]) == {"mx5"}
    assert eligible({"make": "Peugeot", "min_year": 2021}, models=["2008"]) == {"peugeot_2008"}
    assert eligible({"min_year": 2020}, models=["COROLLA"], max_year=2020) == {"corolla"}
    assert eligible({"make": "Hyundai"}, models=["I20N"], exclude_models=["N LINE"]) == {"i20n"}
    assert eligible({"make": "Audi"}, models=["Q3"], trims=["S LINE"]) == {"q3_s_line"}
    assert eligible({"make": "Audi"}, models=["Q3"], trims=["Black Edition"]) == set()
    assert eligible(min_horsepower=150) == {"mazda3"}
    assert eligible({"min_seats": 7}, max_seats=7) == {"sportage"}
    assert eligible(max_seats=2) == {"mx5"}


def test_battery_electric_excludes_plug_ins_even_on_a_conflicting_record(eligible):
    """048 B002, B045 to B047 and the decision table: electric is battery electric only; a
    hybrid subtype needs the registry drive technology; an exclusion of hybrids takes the
    hybrid drives too."""
    assert eligible({"fuel": ["electric"], "max_price": 50_000}) == {"niro_ev"}
    assert eligible({"max_price": 110_000}, powertrain=["plug_in_hybrid", "battery_electric"]) == {
        "niro_ev",
        "niro_phev",
    }
    assert eligible({"fuel": ["hybrid_petrol", "hybrid_diesel"]}, powertrain=["hybrid"]) == {
        "corolla_hybrid",
        "xc60",
    }
    conventional_automatics = eligible(
        {"gearbox": "automatic"}, exclude_fuel=["hybrid_petrol", "hybrid_diesel", "electric"]
    )
    assert conventional_automatics == {
        "corolla",
        "mazda3",
        "peugeot_2008",
        "peugeot_208",
        "sportage",
        "polo",
        "q3_s_line",
        "xv",
    }


def test_no_diesel_means_no_diesel_engine(eligible):
    """048 B042: sedan or SUV under ₪65,000 with no diesel drops the diesel hybrid SUV too."""
    assert eligible(
        {"body_type": ["sedan", "suv"], "max_price": 64_999}, exclude_fuel=["diesel"]
    ) == {
        "mazda3",
        "peugeot_2008",
        "niro_ev",
        "niro_phev",
    }


def test_exclusions_need_known_values(eligible):
    """048 B038, B044, B048, B050: a named make, model or body type is left out, and so is
    a car whose record cannot show it is not one."""
    assert eligible(exclude_makes=["Mazda", "סובארו"]) == ALL - {"mazda3", "mazda2", "mx5", "xv"}
    assert eligible({"make": "Kia", "min_year": 2019}, exclude_models=["NIRO"]) == {"sportage"}
    corolla_or_yaris = eligible(
        makes=["Toyota"], models=["COROLLA", "YARIS"], exclude_body_type=["hatchback"]
    )
    assert corolla_or_yaris == {"corolla"}
    without_hatchbacks = eligible(exclude_body_type=["hatchback"])
    assert "civic_no_spec" not in without_hatchbacks and "polo" not in without_hatchbacks
    assert eligible(makes=["Toyota", "הונדה"], filters={"gearbox": "automatic"}) == {
        "corolla",
        "corolla_hybrid",
    }


def test_sports_category_uses_the_reviewed_rules(eligible):
    """048 B031 to B033, B038 to B040: MX 5 S, POLO GTI and I20N PERFORMANCE qualify; the
    Q3 S LINE styling pack and an ordinary Polo do not; "no sports cars" keeps only known
    non-sports models."""
    assert eligible(sports=SportsRequest.sports) == {"mx5", "polo_gti", "i20n"}
    assert eligible(sports=SportsRequest.hot_hatch) == {"polo_gti", "i20n"}
    assert eligible(sports=SportsRequest.sports, exclude_body_type=["convertible"]) == {
        "polo_gti",
        "i20n",
    }
    assert eligible({"gearbox": "manual", "min_seats": 2}, SportsRequest.sports, max_seats=2) == {
        "mx5"
    }
    assert eligible({"min_year": 2022, "max_price": 120_000}, SportsRequest.sports) == {
        "mx5",
        "polo_gti",
        "i20n",
    }
    regular_hatches = eligible({"body_type": ["hatchback"]}, exclude_category="sports")
    assert regular_hatches == {"corolla_hybrid", "yaris", "mazda2", "peugeot_208", "polo"}


def test_owner_counts_start_at_one(eligible):
    """048 B051 to B053: zero owner rows is unknown and never matches a bound."""
    assert eligible({"max_owners": 1}) == {"corolla", "mazda2", "niro_ev", "sportage"}
    assert eligible({"max_owners": 2, "gearbox": "automatic"}) == {
        "corolla",
        "corolla_hybrid",
        "peugeot_2008",
        "niro_ev",
        "sportage",
    }
    assert eligible(min_owners=2) == {"corolla_hybrid", "peugeot_2008", "yaris"}


def test_conditions_apply_before_the_candidate_cap(eligible, monkeypatch):
    """048 S3, B097: with the cap at one, the only eligible car is still the candidate,
    whatever outranks it."""
    monkeypatch.setattr(find, "MAX_CANDIDATES", 1)
    assert eligible({"fuel": ["electric"], "max_owners": 1}) == {"niro_ev"}
    assert eligible(max_mileage_km=482) == {"yaris"}
    assert eligible(models=["CIVIC"]) == {"civic_no_spec"}
