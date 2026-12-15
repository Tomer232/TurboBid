"""065Q: family suitability from catalog evidence, without a database (Q-11 to Q-14, DJ-5).

Pure cases for the family reading, the fit of one catalog row and its reason line. The
cars are described by catalog evidence alone, as find.py passes it; no listing IDs.
"""

from __future__ import annotations

from datetime import date

import pytest
from listing.catalog_evidence import CatalogEvidence, EvidenceState
from listing.find_family import (
    FAMILY_CATALOG_KEYS,
    family_fit,
    read_family_request,
)
from listing.find_why import ListingFacts, why_line
from listing.schemas import FindFilters, FindFiltersResult, UnsupportedRequest

pytestmark = pytest.mark.nodb

SOURCES = {
    "body_type": "merkav",
    "catalog.mispar_dlatot": "mispar_dlatot",
    "seats": "mispar_moshavim",
    "weight_kg": "mishkal_kolel",
}


def evidence(
    state: EvidenceState = EvidenceState.known, **values: object
) -> dict[str, CatalogEvidence]:
    """One catalog row's evidence for the family keys; a key not given is missing."""
    by_name = {
        "body_type": values.get("body"),
        "catalog.mispar_dlatot": values.get("doors"),
        "seats": values.get("seats"),
        "weight_kg": values.get("weight"),
    }
    return {
        key: CatalogEvidence(
            key=key,
            source=SOURCES[key],
            state=state if value is not None else EvidenceState.missing,
            value=value if state is EvidenceState.known else None,
            scope=None,
            catalog_date=date(2026, 12, 1),
            revision="test",
        )
        for key, value in by_name.items()
    }


CITY_MINI = evidence(body="hatchback", doors=5, seats=5, weight=1_420)
COMPACT_FAMILY_HATCH = evidence(body="hatchback", doors=5, seats=5, weight=1_620)
FAMILY_SEDAN = evidence(body="sedan", doors=4, seats=5, weight=1_850)
LARGER_FAMILY_SUV = evidence(body="suv", doors=5, seats=5, weight=2_150)


def test_the_family_keys_are_the_catalog_keys_read():
    assert set(FAMILY_CATALOG_KEYS) == set(SOURCES)


@pytest.mark.parametrize(
    "row",
    [
        pytest.param(CITY_MINI, id="five-seat city mini"),
        pytest.param(evidence(seats=5), id="five seats alone"),
        pytest.param(evidence(body="hatchback", doors=5, seats=5), id="weight unknown"),
        pytest.param(evidence(body="hatchback", seats=5, weight=1_600), id="doors unknown"),
        pytest.param(evidence(body="hatchback", doors=3, weight=1_600), id="three-door hatchback"),
        pytest.param(evidence(body="sedan", doors=2, weight=1_700), id="two-door body"),
        pytest.param(evidence(body="coupe", doors=4, weight=1_900), id="coupe"),
        pytest.param(evidence(body="pickup", doors=4, weight=3_000), id="pickup"),
        pytest.param(evidence(body="suv", doors=5, weight=1_380), id="city-sized crossover"),
        pytest.param(evidence(), id="no catalog row: year or trim mismatch"),
        pytest.param(
            evidence(EvidenceState.stale, body="suv", doors=5, weight=2_150), id="stale catalog"
        ),
        pytest.param(
            evidence(EvidenceState.conflicting, body="suv", doors=5, weight=2_150),
            id="conflicting catalog",
        ),
    ],
)
def test_a_car_without_family_evidence_is_no_family_car(row):
    """Q1: neither five seats, a price nor badges make a family car; the catalog must show
    a family body, rear doors where known and more than a city car's weight rating."""
    assert family_fit(row) is None


@pytest.mark.parametrize(
    "row",
    [
        pytest.param(COMPACT_FAMILY_HATCH, id="compact family hatchback"),
        pytest.param(FAMILY_SEDAN, id="sedan"),
        pytest.param(LARGER_FAMILY_SUV, id="larger SUV"),
        pytest.param(evidence(body="station", doors=5, weight=1_950), id="station wagon"),
        pytest.param(evidence(body="mpv", seats=7, weight=2_300), id="MPV, doors unknown"),
    ],
)
def test_a_family_body_with_rear_doors_is_a_family_car(row):
    """Q1: compact and larger family cars both qualify, so smaller suitable cars stay."""
    assert family_fit(row) is not None


def test_a_family_body_alone_qualifies_but_ranks_after_known_size():
    """Sparse evidence: a sedan with no doors or weight is a family car by its body, and
    its unknown size is never given a value."""
    fit = family_fit(evidence(body="sedan"))

    assert fit is not None and fit.gross_weight_kg is None and fit.evidence == (0,)


def test_a_larger_family_car_ranks_ahead_of_a_compact_one():
    """Q2: among family cars, the higher gross weight rating, the one size-class figure the
    catalog gives, ranks first; the order never depends on make or listing."""
    fits = [family_fit(row) for row in (COMPACT_FAMILY_HATCH, LARGER_FAMILY_SUV, FAMILY_SEDAN)]

    ordered = sorted(fits, key=lambda fit: fit.evidence, reverse=True)

    assert [fit.gross_weight_kg for fit in ordered] == [2_150, 1_850, 1_620]


def family_wanted(**update: object) -> FindFiltersResult:
    wanted = FindFiltersResult(
        filters=FindFilters(),
        query="",
        language="en",
        unsupported=[UnsupportedRequest(topic="family", required=True)],
    )
    return wanted.model_copy(update=update)


def test_a_family_car_reads_as_five_seats_and_family_intent():
    wanted, family = read_family_request(family_wanted())

    assert family and wanted.filters.min_seats == 5 and wanted.unsupported == []


def test_the_buyers_seat_count_wins_and_family_intent_stays():
    """User-entered constraints win: "a family car with 7 seats" keeps 7."""
    wanted, family = read_family_request(family_wanted(filters=FindFilters(min_seats=7)))

    assert family and wanted.filters.min_seats == 7 and wanted.unsupported == []


@pytest.mark.parametrize(
    "wanted",
    [
        pytest.param(
            FindFiltersResult(filters=FindFilters(min_seats=5), query="", language="en"),
            id="seats only",
        ),
        pytest.param(
            family_wanted(unsupported=[UnsupportedRequest(topic="family", required=False)]),
            id="family as a preference",
        ),
    ],
)
def test_a_seat_count_or_a_family_preference_is_no_family_intent(wanted):
    """Q3: an ordinary seats request keeps its behaviour and is not a family search."""
    assert read_family_request(wanted) == (wanted, False)


@pytest.mark.parametrize(
    ("language", "expected"),
    [
        ("en", "Body style: SUV · Door count: 5 · Maximum gross weight: 2150 kg"),
        ("he", 'מרכב: רכב פנאי-שטח · מספר דלתות: 5 · משקל כולל מותר: 2150 ק"ג'),
    ],
)
def test_the_reason_states_the_family_evidence(language, expected):
    """Q3: a concise factual reason from the catalog's own values, in both languages."""
    facts = ListingFacts(
        car={}, price=90_000, seats=5, badges=[], family=family_fit(LARGER_FAMILY_SUV)
    )

    assert why_line(language, FindFilters(), facts) == expected


def test_a_family_reason_never_lists_unknown_evidence():
    fit = family_fit(evidence(body="sedan"))
    facts = ListingFacts(car={}, price=90_000, seats=None, badges=[], family=fit)

    assert why_line("en", FindFilters(), facts) == "Body style: sedan"
