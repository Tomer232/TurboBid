"""Spec 065F: recommendations on the first search, listing-service and agent's find parse.

listing-service calls the real find route of agent-service in process; only Bedrock is a
mock that plays the reply a correct parse of the words would get, and counts the calls.
Postgres is real. The inventory below is made up and is the oracle: every expected order is
worked out by hand from its prices, body types, parking aids and trust ranks, and the tests
name cars, never fixed listing ids.

Points per car for compact + parking + affordability (lower median of ₪45k, ₪60k, ₪90k and
₪180k is ₪60k): hatch_camera 3, hatch_plain 2, suv_large 1, sedan_braking 1.
"""

from __future__ import annotations

import json
import re
import uuid
from collections.abc import Iterator
from dataclasses import replace
from typing import Any
from unittest.mock import Mock

import httpx
import pytest
from agent.bedrock import ModelReply
from agent.find_filters import router
from agent.query_cache import ExpiringCache
from fastapi import FastAPI
from fastapi.testclient import TestClient
from find_testkit import FIND_FILTERS_PATH, live_car
from listing import find
from listing.agent_client import AgentClient
from listing.find_criteria import Search
from listing.find_guidance import NOTICES, SIGNAL_NOTICES
from listing.schemas import FindFilters, FindPreferences
from listing_testkit import sign_up
from vehicle_journeys_testkit import (
    HATCH,
    SEDAN,
    SUV,
    Car,
    catalog_loaded,
    parse,
    set_catalog,
    set_price,
    set_trust,
)

STALE_DAYS = 3  # the deployed REGISTRY_STALE_DAYS
HEBREW = re.compile("[֐-׿]")
STUDENT_IN_TEL_AVIV = {
    "he": "תמצא לי רכב קטן שמתאים לחניה בתל אביב עבור סטודנט",
    "en": "Find me a small car that's easy to park in Tel Aviv, for a student",
}
LIFESTYLE = {"prefer": {"signals": ["compact", "parking", "affordability"]}}

INVENTORY: dict[str, Car] = {
    # Small and cheap, with a reverse camera; last by trust (a higher rank_key ranks first).
    "hatch_camera": Car(
        "6500001",
        dict(merkav=HATCH, price=45_000, commercial_name="YARIS", trim="CITY"),
        {"reverse_camera": True},
        trust=1,
    ),
    # Small, ₪60,000, manual, and its parking aids are not recorded: unknown, no bonus.
    "hatch_plain": Car(
        "6500002",
        dict(merkav=HATCH, price=60_000, commercial_name="I20", gearbox="manual"),
        trust=2,
    ),
    # The large, expensive alternative: first by trust, with a camera.
    "suv_large": Car(
        "6500003",
        dict(merkav=SUV, price=180_000, commercial_name="RAV4"),
        {"reverse_camera": True},
        trust=9,
    ),
    "sedan_braking": Car(
        "6500004",
        dict(merkav=SEDAN, price=90_000, commercial_name="COROLLA"),
        {"reverse_camera": False, "reverse_auto_braking": True},
        trust=8,
    ),
}


@pytest.fixture
def model(app: FastAPI) -> Iterator[Mock]:
    """agent-service's real find route behind listing-service's client; Bedrock is a mock
    whose `ask_json` plays the scripted reply and counts the parser calls."""
    agent = FastAPI()
    agent.include_router(router, prefix="/internal/v1")
    agent.state.bedrock = Mock()
    agent.state.find_model_id = "offline"
    agent.state.find_filters_cache = ExpiringCache()
    with TestClient(agent) as internal:

        def forward(request: httpx.Request) -> httpx.Response:
            assert request.url.path == FIND_FILTERS_PATH
            response = internal.post(request.url.path, json=json.loads(request.content))
            return httpx.Response(response.status_code, content=response.content)

        bridge = AgentClient("http://agent.test", 5, transport=httpx.MockTransport(forward))
        original, settings = app.state.agent_client, app.state.settings
        app.state.agent_client = bridge
        app.state.settings = replace(settings, find_rate_limit_per_hour=1_000)
        try:
            yield agent.state.bedrock.ask_json
        finally:
            app.state.agent_client, app.state.settings = original, settings
            bridge.close()


@pytest.fixture
def cars(client, engine, add_vehicle, no_listing_limit) -> dict[str, str]:
    sign_up(client)
    catalog_loaded(engine)
    ids = {}
    for name, car in INVENTORY.items():
        ids[name] = live_car(client, engine, add_vehicle, car.plate, **car.card)
        set_catalog(engine, ids[name], car)
        set_trust(engine, ids[name], car.trust)
    return ids


def find_cars(
    client: TestClient, model: Mock, text: str, language: str, conditions: dict[str, Any]
) -> dict[str, Any]:
    model.return_value = ModelReply(parse(language, conditions), "end_turn", 0, 0)
    resp = client.post("/api/v1/listings/find", json={"text": text})
    assert resp.status_code == 200, resp.text
    return resp.json()


def names_of(body: dict[str, Any], cars: dict[str, str]) -> list[str]:
    names = {listing_id: name for name, listing_id in cars.items()}
    return [names[item["listing"]["id"]] for item in body["results"] + body.get("more", [])]


def why_of(body: dict[str, Any], cars: dict[str, str]) -> dict[str, str]:
    names = {listing_id: name for name, listing_id in cars.items()}
    return {names[item["listing"]["id"]]: item["why"] for item in body["results"]}


def price(language: str, amount: int) -> str:
    return f"₪{amount:,}" if language == "en" else f"{amount:,}"


# ---------- F1: the student in Tel Aviv ----------


@pytest.mark.parametrize("language", ["he", "en"])
def test_f1_small_car_for_parking_and_a_student_returns_cards_at_once(
    client, model, cars, language
):
    """F1, Q-11, Q-12, Q-14, DJ-5: cards on the first search with no question, from one
    parser call. The small car with a parking aid and a lower price leads; the large,
    expensive car with a camera only earns parking and ranks after both small cars."""
    body = find_cars(client, model, STUDENT_IN_TEL_AVIV[language], language, LIFESTYLE)

    assert model.call_count == 1
    assert body.get("clarification") is None and body["language"] == language
    assert names_of(body, cars) == ["hatch_camera", "hatch_plain", "suv_large", "sedan_braking"]
    assert body["filters"] == FindFilters().model_dump(mode="json")
    keys = [criterion["key"] for criterion in body["criteria"]]
    assert keys == [f"prefer.signal.{s}" for s in ("compact", "parking", "affordability")]
    expected_notices = [SIGNAL_NOTICES[language][s] for s in ("compact", "parking")]
    expected_notices.append(SIGNAL_NOTICES[language]["affordability"])
    assert body["notices"][:3] == expected_notices
    assert NOTICES[language]["partial"] not in body["notices"]  # one car meets all three
    assert all(bool(HEBREW.search(notice)) == (language == "he") for notice in body["notices"])


def test_f1_each_card_explains_its_own_evidence(client, model, cars):
    """FB-6, Q-13: the reasons quote the body style and parking aid the catalog records and
    the lower price, only for the cars that earned each; no size or budget is invented."""
    body = find_cars(client, model, STUDENT_IN_TEL_AVIV["en"], "en", LIFESTYLE)
    why = why_of(body, cars)

    assert "hatchback" in why["hatch_camera"] and "Reverse camera" in why["hatch_camera"]
    assert "₪45,000, in the lower half of these matches" in why["hatch_camera"]
    assert "hatchback" in why["hatch_plain"] and "camera" not in why["hatch_plain"].lower()
    assert "lower half" in why["hatch_plain"]
    assert "Reverse camera" in why["suv_large"] and "lower half" not in why["suv_large"]
    assert "hatchback" not in why["suv_large"]
    assert "automatic reverse braking" in why["sedan_braking"].lower()
    for text in why.values():
        assert not re.search(r"\b(metre|meter|length|width|student)\b", text, re.IGNORECASE)


def test_f1_hebrew_reasons_are_hebrew(client, model, cars):
    body = find_cars(client, model, STUDENT_IN_TEL_AVIV["he"], "he", LIFESTYLE)
    why = why_of(body, cars)
    assert "בחצי הזול של ההתאמות" in why["hatch_camera"]
    assert all(HEBREW.search(text) for text in why.values())


def test_f1_a_city_car_is_ranked_not_asked_about(client, model, cars):
    """ADR 017: the model's old city reading becomes the small car signal: the automatic
    cars are searched at once, hatchbacks first, with the small car notice."""
    body = find_cars(
        client,
        model,
        "A city car that's automatic",
        "en",
        {"gearbox": "automatic", "unsupported": [{"topic": "city", "required": True}]},
    )
    assert body.get("clarification") is None
    assert names_of(body, cars) == ["hatch_camera", "suv_large", "sedan_braking"]
    assert SIGNAL_NOTICES["en"]["compact"] in body["notices"]


# ---------- F2: limits, unknowns, contradictions, cache and selling ----------


def test_f2_a_hard_price_decides_eligibility_before_the_lower_price_point(
    client, model, cars, db, clock
):
    """Hard limits first: only the cars at or under ₪70,000 are compared, so the lower
    median is ₪45,000 and only the cheaper hatchback earns the affordability point."""
    budget = {"bounds": [{"field": "price", "op": "le", "value": 70000, "unit": "nis"}]}
    body = find_cars(client, model, "small, student, up to 70k", "en", budget | LIFESTYLE)
    assert names_of(body, cars) == ["hatch_camera", "hatch_plain"]
    assert "lower half" in why_of(body, cars)["hatch_camera"]
    assert "lower half" not in why_of(body, cars)["hatch_plain"]

    search = Search(
        filters=FindFilters(max_price=70_000),
        preferences=FindPreferences(signals=["affordability"]),
    )
    found = find.eligible_candidates(db, search, clock(), STALE_DAYS).prefix
    lower = {candidate.id for candidate in found if candidate.lower_priced}
    assert lower == {uuid.UUID(cars["hatch_camera"])}


def candidate(price: int) -> find.Candidate:
    return find.Candidate(id=uuid.uuid4(), ends_at=None, preference=0, price=price)


def test_f2_one_car_or_equal_prices_earn_no_affordability_point():
    """Nothing to compare gives no bonus: the dearest car never earns the point, so one car
    or equal prices earn nothing, and a tie at the lower median earns it for both."""
    assert not find.with_affordability([candidate(50_000)])[0].lower_priced
    equal = find.with_affordability([candidate(50_000), candidate(50_000)])
    assert not any(row.lower_priced for row in equal)
    tied = find.with_affordability([candidate(40_000), candidate(40_000), candidate(90_000)])
    assert [row.lower_priced for row in tied] == [True, True, False]
    assert [row.preference for row in tied] == [1, 1, 0]
    three = find.with_affordability([candidate(50_000)] * 3)
    assert not any(row.lower_priced for row in three)


def test_f2_a_cheap_car_earns_the_point_when_the_median_is_the_highest_price():
    """[₪40k, ₪90k, ₪90k]: the lower median equals the highest price, yet the ₪40k car is
    below both and earns the point; the two dearest cars do not."""
    ranked = find.with_affordability([candidate(40_000), candidate(90_000), candidate(90_000)])
    assert [row.lower_priced for row in ranked] == [True, False, False]
    assert [row.preference for row in ranked] == [1, 0, 0]


def test_f2_unknown_equipment_earns_no_parking_point(db, clock, cars):
    """The plain hatchback's parking aids are unknown, so parking gives it nothing."""
    search = Search(filters=FindFilters(), preferences=FindPreferences(signals=["parking"]))
    found = find.eligible_candidates(db, search, clock(), STALE_DAYS).prefix
    points = {candidate.id: candidate.preference for candidate in found}
    assert points[uuid.UUID(cars["hatch_plain"])] == 0
    assert points[uuid.UUID(cars["hatch_camera"])] == 1
    assert points[uuid.UUID(cars["sedan_braking"])] == 1


def test_f2_partial_matches_disclose_the_trade_off(client, model, cars):
    """With the camera hatchback ruled out by a hard minimum price, no car meets all three
    preferences: the cards still come at once, with the trade-off notice."""
    floor = {"bounds": [{"field": "price", "op": "ge", "value": 50000, "unit": "nis"}]}
    body = find_cars(client, model, "small for a student, from 50k", "en", floor | LIFESTYLE)

    # hatch_plain: compact + affordability; sedan_braking: parking + affordability (₪90k is
    # the lower median of 60, 90 and 180); suv_large: parking only. Trust breaks the tie.
    assert names_of(body, cars) == ["sedan_braking", "hatch_plain", "suv_large"]
    assert NOTICES["en"]["partial"] in body["notices"]


@pytest.mark.parametrize("language", ["he", "en"])
def test_f2_zero_stock_is_an_honest_empty_state(client, model, cars, language):
    """None meets the hard budget: no cards, no question, the budget is kept in the
    criteria and never offered for removal, and the signals are still disclosed."""
    budget = {"bounds": [{"field": "price", "op": "le", "value": 30000, "unit": "nis"}]}
    body = find_cars(client, model, STUDENT_IN_TEL_AVIV[language], language, budget | LIFESTYLE)

    assert body["results"] == [] and body.get("more", []) == []
    assert body.get("clarification") is None and body.get("alternatives", []) == []
    assert body["filters"]["max_price"] == 30000
    assert SIGNAL_NOTICES[language]["compact"] in body["notices"]


def test_f2_an_empty_search_offers_relaxations_but_never_drops_the_budget(client, model, cars):
    """048 S6: a manual car under ₪50,000 does not exist here; the one alternative drops
    the gearbox and keeps the budget, and it is only offered, never run."""
    conditions = {
        "bounds": [{"field": "price", "op": "le", "value": 50000, "unit": "nis"}],
        "gearbox": "manual",
        **LIFESTYLE,
    }
    body = find_cars(client, model, "small manual for a student up to 50k", "en", conditions)

    assert body["results"] == []
    assert [choice["label"] for choice in body["alternatives"]] == ["Without: Manual"]
    assert "50,000" in body["alternatives"][0]["text"]


def test_f2_contradictory_requirements_ask_and_never_search(client, model, cars):
    """Two hard conditions no car can meet together are asked about, with no "search
    without it" choice that would keep both, even beside lifestyle signals."""
    camera = "safety.reverse_camera"
    conditions = {
        "catalog": [
            {"any_of": [{"key": camera, "op": "eq", "value": True}]},
            {"any_of": [{"key": camera, "op": "eq", "value": False}]},
        ],
        **LIFESTYLE,
    }
    body = find_cars(client, model, "camera and no camera, small", "en", conditions)

    assert body["results"] == [] and model.call_count == 1
    assert body["clarification"]["question"].startswith("Two of the conditions")
    assert body["clarification"]["choices"] == []


def test_f2_a_cached_parse_searches_the_changed_inventory(client, model, cars, engine):
    """The same words again reuse the parse (no second parser call), but every search reads
    current listings: once the SUV drops to ₪40,000 it earns the lower price point too."""
    first = find_cars(client, model, STUDENT_IN_TEL_AVIV["en"], "en", LIFESTYLE)
    set_price(engine, cars["suv_large"], 40_000)
    resp = client.post("/api/v1/listings/find", json={"text": STUDENT_IN_TEL_AVIV["en"]})
    again = resp.json()

    assert model.call_count == 1
    assert names_of(first, cars)[2] == "suv_large"
    # Lower median of 40, 45, 60 and 90 is ₪45,000: the SUV earns parking and the lower
    # price; the plain hatchback and the sedan tie on one point and trust orders them.
    assert names_of(again, cars) == ["hatch_camera", "suv_large", "sedan_braking", "hatch_plain"]
    assert "₪40,000, in the lower half" in why_of(again, cars)["suv_large"]


def test_f2_sale_intent_searches_nothing(client, model, cars):
    """Spec 024 SL-3: the visitor selling their own car gets no cards, question or notice,
    whatever the parse says, from one parser call."""
    model.return_value = ModelReply(parse("en", LIFESTYLE, intent="sell"), "end_turn", 0, 0)
    resp = client.post("/api/v1/listings/find", json={"text": "I want to sell my small car"})
    selling = resp.json()

    assert selling["intent"] == "sell" and selling["results"] == []
    assert selling.get("notices", []) == [] and selling.get("clarification") is None
    assert selling.get("criteria", []) == [] and selling.get("alternatives", []) == []
    assert model.call_count == 1


def test_f2_a_price_change_during_ranking_refreshes_order_notice_and_reasons(
    app, client, model, cars, engine
):
    """The only full match turns dearest while the cards are ranked. The order, the
    affordability reasons and the partial notice all come from the refreshed candidates:
    ₪200k for the camera hatchback makes ₪90k the lower median, so no car meets all three."""

    def reprice_during_card_call(query: str, ids: list[uuid.UUID]) -> list[uuid.UUID]:
        set_price(engine, cars["hatch_camera"], 200_000)
        return ids

    live = replace(app.state.settings, history_origin="presentation", disclosure_publication="live")
    # Restored here, before the fixtures that changed the settings restore theirs.
    with pytest.MonkeyPatch.context() as patch:
        patch.setitem(app.state._state, "settings", live)
        patch.setattr(app.state.agent_client, "rank_listing_cards", reprice_during_card_call)
        reply = parse("en", LIFESTYLE) | {"query": "city commuting"}
        model.return_value = ModelReply(reply, "end_turn", 0, 0)
        body = client.post("/api/v1/listings/find", json={"text": STUDENT_IN_TEL_AVIV["en"]}).json()

    # Refreshed points: hatch_plain 2 (compact, ₪60k), sedan_braking 2 (parking, ₪90k),
    # hatch_camera 2 (compact, parking), suv_large 1. Live mode ranks by the publication's
    # trust key, which these unpublished cars lack, so the three-way tie has no set order.
    assert body["ranking"] == "trust_only"
    shown = names_of(body, cars)
    assert set(shown[:3]) == {"sedan_braking", "hatch_plain", "hatch_camera"}
    assert shown[3] == "suv_large"
    assert NOTICES["en"]["partial"] in body["notices"]
    why = why_of(body, cars)
    assert "lower half" not in why["hatch_camera"]
    assert "₪60,000, in the lower half of these matches" in why["hatch_plain"]
    assert "₪90,000, in the lower half of these matches" in why["sedan_braking"]


def test_p3_cached_student_search_with_new_order_and_bid(client, model, cars, engine) -> None:
    """Q-11, DJ-5: the same cached criteria see live prices and a replaced order."""
    base = STUDENT_IN_TEL_AVIV["en"]
    first = find_cars(client, model, base + "\ncheapest first", "en", LIFESTYLE)
    assert names_of(first, cars)[0] == "hatch_camera"
    set_price(engine, cars["hatch_camera"], 200_000)
    again = find_cars(client, model, base + "\ncheapest first", "en", LIFESTYLE)
    assert names_of(again, cars)[0] == "hatch_plain"
    changed = find_cars(client, model, base + "\ncheapest first\nmost expensive", "en", LIFESTYLE)
    assert names_of(changed, cars)[0] == "hatch_camera"
    assert changed["sort"] == "price_desc"
    reset = find_cars(client, model, base, "en", LIFESTYLE)
    assert reset["sort"] == "relevance"
    assert model.call_count == 1
