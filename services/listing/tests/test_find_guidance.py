"""Find's answers besides exact results (spec 050.2; 048 S4 to S7): the same request in
English and Hebrew finds the same cars, one question comes before an ambiguous or
unsupported search, an empty search offers opt-in alternatives, preferences only reorder,
and every word the visitor reads is this service's own.

agent-service is mocked at the HTTP boundary (NF-34) and answers each pair of requests
with the same interpretation, so these tests check what listing-service does with it.
Postgres is real; the cars are the made-up registry-form inventory of `find_testkit`.
"""

from __future__ import annotations

import re
from collections.abc import Iterator
from datetime import date
from typing import Any

import httpx
import pytest
from find_testkit import FakeFindAgent, inventory, live_car
from listing.agent_client import AgentClient
from listing.find_criteria import Criterion, Search, request_text
from listing.find_guidance import relaxable_keys
from listing.models import Dataset, FindRequest
from listing.schemas import FindConstraints, FindFilters
from sqlalchemy import select
from sqlalchemy.orm import Session

__all__ = ["inventory"]  # the fixture, imported for pytest

HEBREW = re.compile("[֐-׿]")


@pytest.fixture
def agent(app) -> Iterator[FakeFindAgent]:
    fake = FakeFindAgent()
    original = app.state.agent_client
    app.state.agent_client = AgentClient(
        "http://agent.test", 5, transport=httpx.MockTransport(fake)
    )
    yield fake
    app.state.agent_client = original


def find_cars(client, text: str) -> dict[str, Any]:
    resp = client.post(
        "/api/v1/listings/find", json={"text": text}, headers={"X-Forwarded-For": "203.0.113.7"}
    )
    assert resp.status_code == 200, resp.text
    return resp.json()


def interpret(
    agent: FakeFindAgent,
    language: str,
    filters: dict[str, Any] | None = None,
    constraints: dict[str, Any] | None = None,
    preferences: dict[str, Any] | None = None,
    unsupported: list[dict[str, Any]] | None = None,
    ambiguity: dict[str, Any] | None = None,
) -> None:
    agent.language = language
    agent.filters = filters or {}
    agent.constraints = constraints or {}
    agent.preferences = preferences or {}
    agent.unsupported = unsupported or []
    agent.ambiguity = ambiguity


def names_of(body: dict[str, Any], inventory: dict[str, str]) -> list[str]:
    names = {listing_id: name for name, listing_id in inventory.items()}
    return [names[result["listing"]["id"]] for result in body["results"]]


# (048 case, English, Hebrew, the shared interpretation, every eligible car)
PAIRS: list[tuple[str, str, str, dict[str, Any], set[str]]] = [
    (
        "B001",
        "SUV up to 80K",
        "ג׳יפון עד 80 אלף",
        {"filters": {"body_type": ["suv"], "max_price": 80_000}},
        {"peugeot_2008", "niro_ev", "niro_phev", "sportage", "xc60", "xv"},
    ),
    (
        "B002",
        "Electric 50,000 NIS",
        "חשמלית עד 50,000 ש״ח",
        {"filters": {"fuel": ["electric"], "max_price": 50_000}},
        {"niro_ev"},
    ),
    (
        "B004",
        "Anything under ₪45,500",
        "כל רכב בפחות מ־45,500 ₪",
        {"filters": {"max_price": 45_499}},
        {"yaris", "mazda2", "peugeot_2008", "peugeot_208"},
    ),
    (
        "B014",
        "Mazda 3",
        "מאזדה 3",
        {"filters": {"make": "Mazda"}, "constraints": {"models": ["3"]}},
        {"mazda3"},
    ),
    (
        "B021",
        "Up to 300 miles on the odometer",
        "עד 300 מייל במד המרחק",
        {"constraints": {"max_mileage_km": 482}},
        {"yaris"},
    ),
    (
        "B034",
        "Just the Hyundai i20 N, no N Line",
        "רק יונדאי i20 N, בלי N Line",
        {
            "filters": {"make": "Hyundai"},
            "constraints": {"models": ["I20N"], "exclude_models": ["N LINE"]},
        },
        {"i20n"},
    ),
    (
        "B036",
        "Mazda MX5 under 150 grand",
        "מאזדה MX-5 בפחות מ־150 אלף שקל",
        {"filters": {"make": "Mazda", "max_price": 149_999}, "constraints": {"models": ["MX5"]}},
        {"mx5"},
    ),
    (
        "B044",
        "Anything but Mazda or Subaru, automatic, up to 50K",
        "אוטומטית עד 50 אלף, הכל חוץ ממאזדה וסובארו",
        {
            "filters": {"gearbox": "automatic", "max_price": 50_000},
            "constraints": {"exclude_makes": ["Mazda", "Subaru"]},
        },
        {"peugeot_2008", "peugeot_208", "niro_ev", "niro_phev"},
    ),
    (
        "B047",
        "Plug-in hybrid or fully electric, up to 110K",
        "פלאג־אין היברידית או חשמלית מלאה, עד 110 אלף שקל",
        {
            "filters": {"max_price": 110_000},
            "constraints": {"powertrain": ["plug_in_hybrid", "battery_electric"]},
        },
        {"niro_ev", "niro_phev"},
    ),
    (
        "B038",
        "No sports cars, just regular hatchbacks with a manual",
        "בלי רכבי ספורט, רק האצ׳בקים רגילים עם גיר ידני",
        {
            "filters": {"body_type": ["hatchback"], "gearbox": "manual"},
            "constraints": {"exclude_category": "sports"},
        },
        {"yaris", "mazda2"},
    ),
]


@pytest.mark.parametrize(("case", "english", "hebrew", "reading", "expected"), PAIRS)
def test_paired_requests_find_the_same_cars(
    client, agent, inventory, case, english, hebrew, reading, expected
):
    """048 §3, S7: each language finds only eligible cars (all of them, up to five), the
    same in both, with every further condition shown in the request's own language."""
    found = {}
    for language, text in (("en", english), ("he", hebrew)):
        interpret(agent, language, **reading)
        body = find_cars(client, text)
        found[language] = set(names_of(body, inventory))
        for criterion in body.get("criteria", []):
            assert bool(HEBREW.search(criterion["label"])) == (language == "he"), (case, criterion)
        assert "clarification" not in body and "alternatives" not in body, case
    assert found["en"] == found["he"], case
    assert found["en"] <= expected and len(found["en"]) == min(5, len(expected)), case


def test_hebrew_sports_words_need_no_model_call(client, agent, inventory):
    """048 B031, spec 015 amendment: "מכונית ספורט" and "Sports car" both admit MX 5 S,
    POLO GTI and I20N PERFORMANCE and nothing else, without asking agent-service."""
    for text in ("Sports car", "מכונית ספורט"):
        body = find_cars(client, text)
        assert set(names_of(body, inventory)) == {"mx5", "polo_gti", "i20n"}
        assert body["criteria"][0]["key"] == "category"
    assert agent.filter_requests == []
    assert [c["label"] for c in body["criteria"]] == ["רכב ספורט"]


def test_the_models_category_uses_the_same_rules(client, agent, inventory):
    """048 S2: a sports category the filter model read from other words admits only the
    reviewed sports models, before the cap."""
    interpret(agent, "en", filters={"max_price": 100_000}, constraints={"category": "sports"})
    body = find_cars(client, "something like a Miata but cheaper")
    assert set(names_of(body, inventory)) == {"polo_gti"}
    assert {"key": "category", "label": "sports car"} in body["criteria"]


@pytest.mark.parametrize(
    ("language", "text", "question", "choice_texts"),
    [
        (
            "en",
            "SUV 100",
            "What should 100 limit?",
            [
                "SUV, price up to ₪100,000",
                "SUV, price up to ₪100",
                "SUV, up to 100,000 km on the odometer",
            ],
        ),
        (
            "he",
            "ג׳יפון 100",
            "מה המספר 100 מגביל?",
            None,
        ),
    ],
)
def test_a_bare_number_asks_first_and_searches_nothing(
    client, db, agent, inventory, language, text, question, choice_texts
):
    """048 B011, S5: one question in the request's language, three explicit readings that
    each keep the SUV condition, no results and no card call."""
    interpret(
        agent,
        language,
        filters={"body_type": ["suv"]},
        ambiguity={"kind": "bare_number", "amount": 100, "thousands": False},
    )
    agent.query = ""
    body = find_cars(client, text)

    assert body["results"] == [] and agent.card_requests == []
    assert body["more"] == []  # spec 058 AC-2
    clarification = body["clarification"]
    assert clarification["question"] == question
    suv = "SUV" if language == "en" else "רכב פנאי-שטח"
    assert len(clarification["choices"]) == 3
    assert all(choice["text"].startswith(suv) for choice in clarification["choices"])
    if choice_texts is not None:
        texts = [normalize_spaces(choice["text"]) for choice in clarification["choices"]]
        assert texts == choice_texts
    assert "alternatives" not in body and "notices" not in body
    (stored,) = db.scalars(select(FindRequest)).all()
    assert stored.status == "ok" and stored.result_ids == []


def normalize_spaces(text: str) -> str:
    return text.replace(" ", " ").replace(" ", " ")


def test_a_distance_without_odometer_or_range_asks_and_keeps_sports_and_miles(
    client, agent, inventory
):
    """048 B012: odometer or driving range? Both answers keep the sports car and the miles."""
    interpret(agent, "he", ambiguity={"kind": "distance_kind", "amount": 300, "unit": "mi"})
    body = find_cars(client, "רכב ספורט עד 300 מייל")

    assert body["results"] == []
    question = body["clarification"]["question"]
    assert "300 מייל" in question
    texts = [choice["text"] for choice in body["clarification"]["choices"]]
    assert len(texts) == 2
    assert all(text.startswith("רכב ספורט") and "300 מייל" in text for text in texts)
    assert "במד המרחק" in texts[0] and "טווח נסיעה" in texts[1]


@pytest.mark.parametrize(
    ("ambiguity", "labels"),
    [
        (
            {"kind": "price_tolerance", "amount": 75_000},
            ["price up to ₪75,000", "preferably up to ₪75,000"],
        ),
        ({"kind": "gearbox_conflict"}, ["automatic", "manual"]),
        (
            {"kind": "bare_number", "amount": 80_000, "thousands": True},
            ["price up to ₪80,000", "up to 80,000 km on the odometer"],
        ),
    ],
)
def test_each_ambiguity_offers_its_readings(client, agent, inventory, ambiguity, labels):
    """048 B013, B018, B090: a price target or cap, one gearbox, "Honda 80k" as price or
    mileage; never both applied, nothing searched."""
    interpret(agent, "en", filters={"make": "Honda"}, ambiguity=ambiguity)
    body = find_cars(client, "Honda, something ambiguous")
    choices = body["clarification"]["choices"]
    assert [normalize_spaces(choice["label"]) for choice in choices] == labels
    assert all(choice["text"].startswith("Honda, ") for choice in choices)
    assert body["results"] == []


FAMILY_NOTICES = {
    "en": "“Family car” was read as at least 5 seats. Boot space and child-seat fit are not "
    "checked.",
    "he": "״רכב משפחתי״ פורש כלפחות 5 מושבים. נפח תא המטען והתאמה למושבי ילדים לא נבדקו.",
}
REQUIRED_FAMILY = [{"topic": "family", "required": True}]
# Every car of the inventory under ₪80,000 with a known count of at least 5 seats.
FAMILY_UNDER_80K = {
    "yaris",
    "mazda3",
    "mazda2",
    "peugeot_2008",
    "peugeot_208",
    "niro_ev",
    "niro_phev",
    "sportage",
    "xc60",
    "polo",
    "xv",
}


@pytest.mark.parametrize(
    ("language", "text"),
    [("en", "A family car under 80K"), ("he", "משפחתית בפחות מ־80 אלף שקל")],
)
def test_a_family_car_is_searched_as_at_least_five_seats(
    client, db, engine, add_vehicle, agent, inventory, language, text
):
    """048 B072, S2: no question; at least 5 seats joins the budget, so the 7-seat Sportage
    is found and a cheap 4-seat car is not, and a notice says how "family" was read."""
    four_seats = live_car(client, engine, add_vehicle, "3000099", seats="4", price=30_000)
    interpret(agent, language, filters={"max_price": 79_999}, unsupported=REQUIRED_FAMILY)
    agent.query = "family"
    agent.card_order = [four_seats, inventory["sportage"]]
    body = find_cars(client, text)

    assert "clarification" not in body and "alternatives" not in body
    assert body["filters"] == {"max_price": 79_999, "min_seats": 5}
    names = names_of(body, inventory)
    assert "sportage" in names and len(names) == 5 and set(names) <= FAMILY_UNDER_80K
    assert four_seats not in {result["listing"]["id"] for result in body["results"]}
    assert body["notices"][0] == FAMILY_NOTICES[language]
    (stored,) = db.scalars(select(FindRequest)).all()
    assert stored.filters == {"max_price": 79_999, "min_seats": 5}


@pytest.mark.parametrize(("language", "text"), [("en", "family car"), ("he", "רכב משפחתי")])
def test_family_alone_needs_no_question(client, agent, inventory, language, text):
    """048 B072: the family word alone is a search for at least 5 seats."""
    interpret(agent, language, unsupported=REQUIRED_FAMILY)
    body = find_cars(client, text)

    assert "clarification" not in body
    assert body["filters"] == {"min_seats": 5}
    assert len(body["results"]) == 5
    assert body["notices"] == [FAMILY_NOTICES[language]]


def test_the_family_notice_is_shown_when_nothing_is_found(client, agent, inventory):
    """048 B072: the reading is disclosed whether or not a car matches."""
    interpret(agent, "en", filters={"max_price": 10}, unsupported=REQUIRED_FAMILY)
    body = find_cars(client, "a family car for up to ₪10")

    assert body["results"] == [] and "clarification" not in body
    assert body["notices"] == [FAMILY_NOTICES["en"]]


@pytest.mark.parametrize(
    ("reading", "filters", "found"),
    [
        ({"filters": {"min_seats": 7}}, {"min_seats": 7}, {"sportage"}),
        ({"constraints": {"max_seats": 2}}, {}, {"mx5"}),
    ],
)
def test_a_stated_seat_count_replaces_the_family_reading(
    client, agent, inventory, reading, filters, found
):
    """048 B072: "a family car with 7 seats" keeps the visitor's own number, with no family
    notice; a seat maximum counts as a stated seat count too."""
    interpret(agent, "en", unsupported=REQUIRED_FAMILY, **reading)
    body = find_cars(client, "a family car with my own seat count")

    assert "clarification" not in body
    assert body["filters"] == filters
    assert set(names_of(body, inventory)) == found
    assert "notices" not in body


def test_room_for_five_is_five_seats_without_a_family_notice(client, agent, inventory):
    """048 B054: a plain seat count adds no family label."""
    interpret(agent, "en", filters={"min_seats": 5})
    body = find_cars(client, "Room for five including the driver")

    assert body["filters"] == {"min_seats": 5}
    assert len(body["results"]) == 5
    assert "clarification" not in body and "notices" not in body


def test_a_family_preference_is_disclosed_and_ignored(client, agent, inventory):
    """048 B072, S4: "preferably a family car" sets no seat condition, since a seat count can
    only be a requirement; the notice says how to apply it."""
    interpret(
        agent,
        "en",
        filters={"max_price": 79_999},
        unsupported=[{"topic": "family", "required": False}],
    )
    body = find_cars(client, "Under 80K, preferably a family car")

    assert "clarification" not in body
    assert body["filters"] == {"max_price": 79_999}
    assert len(body["results"]) == 5
    assert body["notices"][0] == (
        "Not applied: A family car means at least 5 seats here, and a seat count can only be "
        "a requirement. Ask for at least 5 seats to apply it."
    )


def test_a_hebrew_family_preference_explains_the_seat_rule(client, agent, inventory):
    """048 B072, S4: the same disclosure in Hebrew, with no question in it."""
    interpret(agent, "he", unsupported=[{"topic": "family", "required": False}])
    body = find_cars(client, "עדיף רכב משפחתי")

    assert "clarification" not in body
    assert body["notices"] == [
        "לא הופעל: ״רכב משפחתי״ הוא כאן רכב עם לפחות 5 מושבים, ומספר מושבים יכול להיות רק "
        "דרישה. כדי להחיל אותו, בקשו לפחות 5 מושבים."
    ]


def test_an_unsupported_requirement_is_explained_with_measurable_revisions(
    client, agent, inventory
):
    """048 B073, S4: "a city car that's automatic" explains the missing definition, offers
    a body type the visitor may pick and a search without it that keeps the gearbox."""
    interpret(
        agent,
        "en",
        filters={"gearbox": "automatic"},
        unsupported=[{"topic": "city", "required": True}],
    )
    body = find_cars(client, "A city car that's automatic")

    assert body["results"] == []
    clarification = body["clarification"]
    assert clarification["question"] == (
        "A city car has no agreed definition in the listing data. Say which body type you need."
    )
    texts = [normalize_spaces(choice["text"]) for choice in clarification["choices"]]
    assert texts == ["Automatic, hatchback", "Automatic"]


def test_family_with_another_unsupported_requirement_asks_only_about_the_other(
    client, agent, inventory
):
    """048 B072, S5: the family part is already answered, so the question is about
    reliability alone, and the search it offers keeps the budget and the 5 seats."""
    interpret(
        agent,
        "en",
        filters={"max_price": 79_999},
        unsupported=[*REQUIRED_FAMILY, {"topic": "reliability", "required": True}],
    )
    body = find_cars(client, "A reliable family car under 80K")

    assert body["results"] == []
    clarification = body["clarification"]
    assert clarification["question"] == "No listing evidence measures reliability."
    texts = [normalize_spaces(choice["text"]) for choice in clarification["choices"]]
    assert texts == ["up to ₪79,999, at least 5 seats"]


def test_reliability_and_safety_are_explained_in_hebrew(client, agent, inventory):
    """048 B071: both gaps explained; with nothing else asked, no search is offered."""
    interpret(
        agent,
        "he",
        unsupported=[
            {"topic": "reliability", "required": True},
            {"topic": "safety", "required": True},
        ],
    )
    body = find_cars(client, "אמין ובטיחותי")
    question = body["clarification"]["question"]
    assert "אמינות" in question and "בטיחות" in question
    assert body["clarification"]["choices"] == [] and body["results"] == []


@pytest.mark.parametrize(
    "language,text,disclosure",
    [
        (
            "en",
            "Something fun to drive would be nice, as long as it's automatic",
            "“Fun to drive” ranks reviewed performance versions higher",
        ),
        ("he", "חייב אוטומט, עדיף משהו שכיף לנהוג בו", "״כיף לנהוג״ מדרג גבוה יותר"),
    ],
)
def test_a_fun_wish_ranks_automatics_by_performance_and_says_so(
    client, agent, inventory, engine, language, text, disclosure
):
    """048 B066 under ADR 016 (spec 063C): fun is a performance preference, not a gate.
    Every automatic stays eligible, a manual never joins, the known horsepower orders
    equally preferred cars, and the applied signal is disclosed, not reported unused."""
    with Session(engine) as db:  # a fresh catalog load: horsepower is read from it
        db.add(Dataset(name="model_specs", resource_id="made-up", data_date=date.today()))
        db.commit()
    interpret(
        agent,
        language,
        filters={"gearbox": "automatic", "max_price": 45_500},
        preferences={"signals": ["performance"]},
    )
    body = find_cars(client, text)

    names = names_of(body, inventory)
    assert set(names) == {"mazda3", "peugeot_2008", "peugeot_208"}
    assert names[0] == "mazda3"  # the only one with a known horsepower
    assert "clarification" not in body
    assert body["notices"][0].startswith(disclosure)
    assert not any(n.startswith(("Not applied", "לא הופעל")) for n in body["notices"])
    assert "prefer.signal.performance" in [c["key"] for c in body["criteria"]]


def test_zero_matches_offers_one_relaxation_at_a_time_and_never_the_budget(
    client, agent, inventory
):
    """048 B091, S6: a manual SUV up to ₪50,000 does not exist; each offer drops one named
    condition, keeps the budget and the other condition, and is not run."""
    interpret(agent, "en", filters={"body_type": ["suv"], "gearbox": "manual", "max_price": 50_000})
    body = find_cars(client, "Manual SUV up to 50K")

    assert body["results"] == []
    offers = {
        normalize_spaces(o["label"]): normalize_spaces(o["text"]) for o in body["alternatives"]
    }
    assert offers == {
        "Without: SUV": "up to ₪50,000, Manual",
        "Without: Manual": "up to ₪50,000, SUV",
    }


def test_no_useful_relaxation_offers_none(client, agent, inventory):
    """048 B095: a green Car badge and a manual for up to ₪10 has no single relaxation that
    finds a car, and the literal budget is never raised."""
    interpret(agent, "en", filters={"green": ["car"], "gearbox": "manual", "max_price": 10})
    body = find_cars(client, "Green Car badge and a manual for up to ₪10")
    assert body["results"] == [] and "alternatives" not in body


def test_preferences_only_reorder(client, agent, inventory):
    """048 B061, S4: automatic under ₪70,000, preferably hybrid: the proven hybrid comes
    first even when card ranking puts it last; the other automatics stay eligible."""
    interpret(
        agent,
        "en",
        filters={"gearbox": "automatic", "max_price": 69_999},
        preferences={"fuel": ["hybrid_petrol", "hybrid_diesel"]},
    )
    agent.query = "comfortable"
    agent.card_order = [inventory[name] for name in ("polo", "mazda3", "sportage", "xc60")]
    body = find_cars(client, "Preferably hybrid, automatic under 70K, comfortable")

    names = names_of(body, inventory)
    assert names[0] == "xc60" and len(names) == 5
    assert set(names) < {
        "mazda3",
        "peugeot_2008",
        "peugeot_208",
        "niro_ev",
        "niro_phev",
        "sportage",
        "xc60",
        "polo",
    }
    assert {"key": "prefer.fuel", "label": "preferably petrol hybrid or diesel hybrid"} in body[
        "criteria"
    ]


def test_selling_carries_no_question_alternative_or_notice(client, agent, inventory):
    """Spec 050.2: a sell turn is never mixed with find's special responses."""
    interpret(
        agent,
        "he",
        constraints={"max_mileage_km": 482},
        unsupported=[{"topic": "family", "required": True}],
        ambiguity={"kind": "gearbox_conflict"},
    )
    agent.intent = "sell"
    body = find_cars(client, "אני רוצה למכור את הרכב שלי")
    assert body["intent"] == "sell" and body["results"] == []
    assert set(body) == {"intent", "filters", "language", "ranking", "results", "more"}
    assert body["more"] == []  # spec 058 AC-2


def test_why_line_and_labels_name_the_mileage(client, agent, inventory):
    """048 S4, S7: the match is explained with its odometer reading, in Hebrew too, and the
    listed-mileage caveat is shown."""
    interpret(agent, "he", constraints={"max_mileage_km": 482})
    body = find_cars(client, "עד 300 מייל במד המרחק")
    (result,) = body["results"]
    assert "482 ק״מ" in result["why"]
    assert body["criteria"] == [{"key": "max_mileage_km", "label": "עד 482 ק״מ במד המרחק"}]
    assert body["notices"] == ["הקילומטראז׳ הוא הקריאה שהמוכר ציין."]


def test_relaxable_keys_never_include_a_budget_or_a_lone_condition():
    """048 S6: alternatives never raise a budget, and dropping the only condition would
    search everything."""
    lone = Search(filters=FindFilters(gearbox="manual"))
    assert relaxable_keys(lone, "en") == []
    search = Search(
        filters=FindFilters(max_price=50_000, gearbox="manual"),
        constraints=FindConstraints(min_price=10_000, max_mileage_km=90_000),
    )
    assert relaxable_keys(search, "en") == ["gearbox", "max_mileage_km"]
    assert search.without("max_mileage_km").constraints.max_mileage_km is None
    assert search.without("max_mileage_km").filters == search.filters


def test_a_revised_request_longer_than_a_request_may_be_is_not_offered():
    """FindIn takes at most 500 characters, so a longer revised request is never offered."""
    long = [Criterion("models", "x" * 300), Criterion("trims", "y" * 300)]
    assert request_text("en", long, "") is None
    assert request_text("en", long[:1], "quiet") == "x" * 300 + ", quiet"
