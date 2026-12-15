"""065O/R (Q-11, Q-14, C-16): factual match reasons and informational notices."""

from __future__ import annotations

import uuid
from dataclasses import replace
from typing import Any

import pytest
from listing.find import Candidate, by_relevance, with_affordability
from listing.find_why import ListingFacts, why_line
from listing.models import Badge
from listing.schemas import FindFilters

pytestmark = pytest.mark.nodb

SIMULATED = {
    "rule_id": "seller.simulated_disclosure",
    "level": "colour",
    "severity": "disclosure",
    "params": {},
    "fact_ids": [],
}
CHECKED_PERIOD = {
    "rule_id": "car.history_covered",
    "level": "colour",
    "severity": "green",
    "params": {},
    "fact_ids": [],
}
COMMERCIAL_ORIGIN = {
    "rule_id": "car.commercial_origin",
    "level": "notice",
    "severity": "notice",
    "params": {},
    "fact_ids": [],
}
# Words of the simulated level in either language; none may reach a Find reason.
SIMULATION_WORDS = ("Simulated", "demo", "מדומה", "הדגמה", "הדמיה")
CAR_FACT = {
    "en": "No adverse finding in the checked intervals only",
    "he": "לא נמצאו ממצאים חריגים בתקופות שנבדקו בלבד",
}


def badge(name: str, colour: str, *reasons: dict[str, Any]) -> Badge:
    return Badge(badge=name, colour=colour, reasons=list(reasons))


def facts(*badges: Badge) -> ListingFacts:
    car = {"year": 2019, "make_en": "Hyundai", "make_he": "יונדאי", "commercial_name": "TUCSON"}
    return ListingFacts(car=car, price=95_000, seats=5, badges=list(badges))


def assert_no_simulation(text: str) -> None:
    assert not any(word in text for word in SIMULATION_WORDS), text


@pytest.mark.parametrize("language", ["en", "he"])
def test_o2_a_simulated_seller_level_gives_way_to_the_car_fact(language: str) -> None:
    """O2: a green simulated Seller badge comes first, yet the reason is the Car's fact."""
    seller = badge("seller", "green", SIMULATED)
    why = why_line(language, FindFilters(), facts(seller, badge("car", "green", CHECKED_PERIOD)))
    assert why == CAR_FACT[language]
    assert_no_simulation(why)


@pytest.mark.parametrize("language", ["en", "he"])
def test_o2_without_a_car_fact_the_reason_names_only_the_matched_filters(language: str) -> None:
    """O2: fewer truthful facts rather than filler; nothing is invented in its place."""
    simulated_only = facts(badge("seller", "green", SIMULATED), badge("car", "grey"))
    assert why_line(language, FindFilters(), simulated_only) == ""
    why = why_line(language, FindFilters(min_year=2018), simulated_only)
    assert why == "2019"


@pytest.mark.parametrize("language", ["en", "he"])
def test_o2_a_genuine_seller_reason_is_still_given(language: str) -> None:
    """O2: only the simulated reason is skipped; a checked Seller finding stays the reason."""
    basics = {**SIMULATED, "rule_id": "seller.basics_earned"}
    why = why_line(language, FindFilters(), facts(badge("seller", "green", basics)))
    expected = {"en": "Licence and odometer photo accepted", "he": "הרישיון ותמונת מד המרחק התקבלו"}
    assert why == expected[language]


@pytest.mark.parametrize("language", ["en", "he"])
def test_r2_a_cheaper_car_with_a_notice_still_ranks_first(language: str) -> None:
    """The affordability point wins even when the more expensive car starts ahead."""
    cheaper = facts(badge("car", "green", CHECKED_PERIOD, COMMERCIAL_ORIGIN))
    dearer = replace(facts(badge("car", "green", CHECKED_PERIOD)), price=105_000)
    candidates = with_affordability(
        [
            Candidate(
                id=uuid.uuid4(),
                ends_at=None,
                preference=0,
                price=item.price,
                badges=sum(b.colour == "green" for b in item.badges),
            )
            for item in (dearer, cheaper)
        ]
    )
    first, second = candidates
    assert first.badges == second.badges
    assert by_relevance([first.id, second.id], candidates) == [second.id, first.id]
    why = why_line(language, FindFilters(), replace(cheaper, lower_priced=second.lower_priced))
    assert {"en": "lower half", "he": "בחצי הזול"}[language] in why
    assert CAR_FACT[language] in why
    assert {"en": "Originally commercial", "he": "מקור מסחרי"}[language] not in why
