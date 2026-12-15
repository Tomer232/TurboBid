"""065Q: family suitability from catalog evidence, without a database (Q-11 to Q-14, DJ-5).

Pure cases for the family reading, the fit of one catalog row and its reason line. The
cars are described by catalog evidence alone, as find.py passes it; no listing IDs.
"""

from __future__ import annotations

from datetime import date

import pytest
from listing.catalog_evidence import CatalogEvidence, EvidenceState
from listing.find_family import FAMILY_CATALOG_KEYS, family_fit, read_family_request
from listing.find_why import ListingFacts, why_line
from listing.schemas import FindFilters, FindFiltersResult, UnsupportedRequest

pytestmark = pytest.mark.nodb

SOURCES = {
    "body_type": "merkav",
    "catalog.mispar_dlatot": "mispar_dlatot",
    "seats": "mispar_moshavim",
}


def evidence(
    state: EvidenceState = EvidenceState.known, **values: object
) -> dict[str, CatalogEvidence]:
    """One catalog row's evidence for the family keys; a key not given is missing."""
    by_name = {
        "body_type": values.get("body"),
        "catalog.mispar_dlatot": values.get("doors"),
        "seats": values.get("seats"),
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


FIVE_DOOR_HATCH = evidence(body="hatchback", doors=5, seats=5)
FAMILY_SEDAN = evidence(body="sedan", doors=4, seats=5)
FAMILY_SUV = evidence(body="suv", doors=5, seats=5)


def test_the_family_keys_are_the_catalog_keys_read():
    assert set(FAMILY_CATALOG_KEYS) == set(SOURCES)


@pytest.mark.parametrize(
    "row",
    [
        pytest.param(evidence(body="hatchback", doors=3, seats=5), id="three-door hatchback"),
        pytest.param(evidence(body="sedan", doors=2, seats=4), id="two-door body"),
        pytest.param(evidence(body="coupe", seats=5), id="coupe"),
        pytest.param(evidence(body="pickup", doors=4, seats=5), id="pickup"),
        pytest.param(evidence(body="van", doors=4, seats=9), id="van"),
    ],
)
def test_contrary_catalog_evidence_rules_a_car_out(row):
    """Q1: a known non-family body or no rear doors is no family car."""
    assert family_fit(row) is None


@pytest.mark.parametrize(
    "row",
    [
        pytest.param(evidence(), id="no catalog row: year or trim mismatch"),
        pytest.param(evidence(seats=5), id="five seats alone"),
        pytest.param(
            evidence(EvidenceState.stale, body="suv", doors=5, seats=5), id="stale catalog"
        ),
        pytest.param(
            evidence(EvidenceState.conflicting, body="suv", doors=5, seats=5),
            id="conflicting catalog",
        ),
    ],
)
def test_sparse_evidence_keeps_the_car_without_credit(row):
    """Sparse data never excludes a car, and an unknown value is never guessed."""
    fit = family_fit(row)

    assert fit is not None and fit.evidence[0] == 0


def test_five_seats_alone_earn_only_the_seating_point():
    assert family_fit(evidence(seats=5)).evidence == (0, 0, 1)


def test_a_hatchback_body_alone_is_no_family_evidence():
    """Q1: a five-seat, five-door hatchback may be a city mini, so it never ranks with a
    family body on the body alone."""
    hatch, sedan = family_fit(FIVE_DOOR_HATCH), family_fit(FAMILY_SEDAN)

    assert hatch.evidence == (0, 1, 1)
    assert hatch.evidence < sedan.evidence


@pytest.mark.parametrize(
    ("row", "suitable"),
    [
        pytest.param(FAMILY_SEDAN, True, id="sedan"),
        pytest.param(evidence(body="mpv"), True, id="MPV, little else known"),
        pytest.param(FIVE_DOOR_HATCH, False, id="five-door hatchback: could be a city mini"),
        pytest.param(evidence(doors=5, seats=5), False, id="doors and seats, no body"),
        pytest.param(evidence(), False, id="nothing known"),
    ],
)
def test_only_a_family_body_makes_a_car_suitable(row, suitable):
    """Q1, Q2: the suitable tier comes first in every order, cheapest included, so a cheap
    city mini can never lead a family search on price or badges."""
    assert family_fit(row).suitable is suitable


@pytest.mark.parametrize(
    ("row", "expected"),
    [
        pytest.param(FAMILY_SUV, (1, 1, 1), id="SUV"),
        pytest.param(FAMILY_SEDAN, (1, 1, 1), id="sedan"),
        pytest.param(evidence(body="station", doors=5, seats=5), (1, 1, 1), id="station wagon"),
        pytest.param(evidence(body="mpv", seats=7), (1, 0, 1), id="MPV, doors unknown"),
        pytest.param(evidence(body="sedan"), (1, 0, 0), id="sedan, little else known"),
    ],
)
def test_family_evidence_ranks_body_then_doors_then_seats(row, expected):
    """Q2: verified family evidence orders the matches; price and listing play no part."""
    assert family_fit(row).evidence == expected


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


def family_reason(language: str, row: dict[str, CatalogEvidence]) -> str:
    facts = ListingFacts(car={}, price=90_000, seats=5, badges=[], family=family_fit(row))
    return why_line(language, FindFilters(), facts)


@pytest.mark.parametrize(
    ("language", "expected"),
    [
        ("en", "Body style: SUV · Door count: 5"),
        ("he", "מרכב: רכב פנאי-שטח · מספר דלתות: 5"),
    ],
)
def test_the_reason_states_the_family_evidence(language, expected):
    """Q3: a concise factual reason from the catalog's own values, in both languages; the
    seat filter already states the seats."""
    assert family_reason(language, FAMILY_SUV) == expected


def test_a_hatchback_reason_never_claims_a_family_body():
    assert family_reason("en", FIVE_DOOR_HATCH) == "Door count: 5"


def test_a_reason_never_lists_unknown_evidence():
    assert family_reason("en", evidence(body="sedan")) == "Body style: sedan"
