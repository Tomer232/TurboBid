"""Sports car and hot hatch requests in find me a car: spec 015 FB-3, FB-4, FB-6, FB-8;
Q-11, Q-12.

An explicit request for a sports car, sporty car, performance car or hot hatch keeps only
registry-backed sporty models, before the 200 cap and whatever the ranking does. agent-
service is mocked at the HTTP boundary (NF-34); Postgres is real. Plates are made up.
"""

from __future__ import annotations

from collections.abc import Iterator
from functools import partial
from typing import Any

import httpx
import pytest
from find_testkit import FakeFindAgent, live_car
from listing import find
from listing.agent_client import AgentClient
from listing.find_registry import RegistryRequest, extract
from listing.models import FindRequest
from listing.sports_cars import (
    SportsRequest,
    is_standalone_sports_request,
    names_body_type,
    sports_request_of,
    sporty_model,
)
from listing_testkit import bid, end_now, sign_up
from sqlalchemy import select

# The make, commercial name and trim of real cars, as the live registry gives them.
MX5 = {"make_en": "Mazda", "commercial_name": "MX 5", "trim": "S"}
POLO_GTI = {"make_en": "Volkswagen", "commercial_name": "POLO", "trim": "GTI"}
I20N = {"make_en": "Hyundai", "commercial_name": "I20N", "trim": "PERFORMANCE"}
Q3_S_LINE = {"make_en": "Audi", "commercial_name": "Q3", "trim": "S LINE"}
ATTO_3 = {"make_en": "BYD", "commercial_name": "ATTO 3", "trim": "COMFORT"}
NIRO = {"make_en": "Kia", "commercial_name": "NIRO", "trim": "EX"}
NIRO_PHEV = {"make_en": "Kia", "commercial_name": "NIRO PHEV", "trim": "LX"}
CAPTUR = {"make_en": "Renault", "commercial_name": "CAPTUR", "trim": "RESSION PACK"}


@pytest.fixture
def agent(app) -> Iterator[FakeFindAgent]:
    fake = FakeFindAgent()
    original = app.state.agent_client
    app.state.agent_client = AgentClient(
        "http://agent.test", 5, transport=httpx.MockTransport(fake)
    )
    yield fake
    app.state.agent_client = original


@pytest.fixture
def showroom(client, engine, add_vehicle, no_listing_limit) -> dict[str, str]:
    """Three sporty cars and five that are not, all live, from one seller."""
    sign_up(client)
    car = partial(live_car, client, engine, add_vehicle)
    return {
        "mx5": car("2000001", **MX5, merkav="קבריולט"),
        "polo_gti": car("2000002", **POLO_GTI, merkav="האצ'בק"),
        "i20n": car("2000003", **I20N, merkav="האצ'בק"),
        "q3": car("2000004", **Q3_S_LINE),
        "atto": car("2000005", **ATTO_3, fuel="electric"),
        "niro": car("2000006", **NIRO),
        "niro_phev": car("2000007", **NIRO_PHEV),
        "captur": car("2000008", **CAPTUR),
    }


def find_cars(client, text: str):
    return client.post(
        "/api/v1/listings/find", json={"text": text}, headers={"X-Forwarded-For": "203.0.113.9"}
    )


def found_ids(resp) -> set[str]:
    assert resp.status_code == 200, resp.text
    return {result["listing"]["id"] for result in resp.json()["results"]}


def stored_requests(db) -> list[FindRequest]:
    db.expire_all()
    return list(db.scalars(select(FindRequest).order_by(FindRequest.created_at)))


# ---------- reading the request ----------


@pytest.mark.parametrize(
    ("text", "expected"),
    [
        ("sports car", SportsRequest.sports),
        ("Sports Cars", SportsRequest.sports),
        ("a sporty car please", SportsRequest.sports),
        ("performance car under 150k", SportsRequest.sports),
        ("looking for a sportscar", SportsRequest.sports),
        ("hot hatch", SportsRequest.hot_hatch),
        ("Hot-Hatchback, automatic", SportsRequest.hot_hatch),
        ("רכב ספורט", SportsRequest.sports),
        ("אני מחפש רכב ספורטיבי", SportsRequest.sports),
        ("מכונית ספורט עד 150 אלף", SportsRequest.sports),
        ("מכוניות ספורטיביות", SportsRequest.sports),
        ("הוט האץ'", SportsRequest.hot_hatch),
        ("תראה לי הוט האצ׳ים", SportsRequest.hot_hatch),
        ("family car, but a sports car would be fine", SportsRequest.sports),
    ],
)
def test_explicit_sports_requests_are_recognised(text: str, expected: SportsRequest) -> None:
    """Q-11: the request is read from the visitor's own words, in English and Hebrew."""
    assert sports_request_of(text) is expected


@pytest.mark.parametrize(
    "text",
    [
        "family car, automatic",
        "not a sports car",
        "no sports car please",
        "anything but a sports car",
        "family car without a sporty car feel",
        "לא רכב ספורט",
        "רכב משפחתי ולא רכב ספורט",
        "בלי מכונית ספורט",
        "בלי הוט האצ׳ים",
        "Kia Sportage",
        "קיה ספורטאז'",
        "Golf GT Line sports car",
        "Hyundai i20 N Line",
        "sports car with S line trim",
        "רכב ספורט ספורט ליין",
        "I want to sell my sports car",
        "אני רוצה למכור את רכב הספורט שלי",
    ],
)
def test_negated_styling_and_sell_requests_are_not_sports_requests(text: str) -> None:
    """Negations, Sportage, named styling trims and sell intent never narrow the search."""
    assert sports_request_of(text) is None


@pytest.mark.parametrize(
    ("text", "standalone"),
    [
        ("sports car", True),
        ("I want a sports car", True),
        ("show me hot hatches please", True),
        ("תראה לי הוט האצ׳ים", True),
        ("הוט האצ׳ים עד 90 אלף", False),
        ("רכב ספורט", True),
        ("אני מחפש מכונית ספורט למכירה", True),
        ("sports car under 150k", False),
        ("automatic sports car", False),
        ("רכב ספורט אוטומטי", False),
        ("Kia Sportage", False),
        ("not a sports car", False),
    ],
)
def test_standalone_sports_requests(text: str, standalone: bool) -> None:
    assert is_standalone_sports_request(text) is standalone


def test_a_body_type_is_named_only_outside_the_sports_phrase() -> None:
    assert not names_body_type("sports car under 150k")
    assert not names_body_type("hot hatch")
    assert names_body_type("sports car, a convertible")
    assert names_body_type("רכב ספורט קבריולט")


# ---------- matching the registry ----------


@pytest.mark.parametrize("car", [MX5, POLO_GTI, I20N])
def test_real_sporty_cars_match(car: dict[str, str]) -> None:
    assert sporty_model(car, SportsRequest.sports) is not None


@pytest.mark.parametrize("car", [Q3_S_LINE, ATTO_3, NIRO, NIRO_PHEV, CAPTUR])
def test_real_everyday_cars_do_not_match(car: dict[str, str]) -> None:
    assert sporty_model(car, SportsRequest.sports) is None
    assert sporty_model(car, SportsRequest.hot_hatch) is None


@pytest.mark.parametrize(
    "car",
    [
        {"make_en": "MAZDA", "commercial_name": "MX-5", "trim": ""},
        {"make_en": "mazda", "commercial_name": "mx5 rf", "trim": None},
        {"make_en": "Volkswagen", "commercial_name": "POLO GTI", "trim": ""},
        {"make_en": "Volkswagen", "commercial_name": "golf", "trim": "gti"},
        {"make_en": "Hyundai", "commercial_name": "I20", "trim": "N"},
        {"make_en": "Honda", "commercial_name": "CIVIC", "trim": "TYPE-R"},
        {"make_en": "Mercedes-Benz", "commercial_name": "AMG GT", "trim": ""},
    ],
)
def test_case_space_and_hyphen_variants_match(car: dict[str, str | None]) -> None:
    assert sporty_model(car, SportsRequest.sports) is not None


@pytest.mark.parametrize(
    "car",
    [
        {"make_en": "Hyundai", "commercial_name": "I20", "trim": "N LINE"},
        {"make_en": "Hyundai", "commercial_name": "I30 N-LINE", "trim": ""},
        {"make_en": "Kia", "commercial_name": "CEED", "trim": "GT LINE"},
        {"make_en": "Volkswagen", "commercial_name": "GOLF", "trim": "R-LINE"},
        {"make_en": "Ford", "commercial_name": "FOCUS", "trim": "ST LINE"},
        {"make_en": "Lexus", "commercial_name": "RC", "trim": "F SPORT"},
        {"make_en": "BMW", "commercial_name": "M340I", "trim": ""},
        {"make_en": "Peugeot", "commercial_name": "2008", "trim": "GTI"},
        {"make_en": "Ford", "commercial_name": "MUSTANG MACH-E", "trim": ""},
        {"make_en": "Kia", "commercial_name": "SPORTAGE", "trim": "GT"},
        {"make_en": None, "commercial_name": "MX 5", "trim": "S"},
    ],
)
def test_styling_packs_and_look_alikes_do_not_match(car: dict[str, str | None]) -> None:
    assert sporty_model(car, SportsRequest.sports) is None


def test_hot_hatch_excludes_roadsters() -> None:
    assert sporty_model(MX5, SportsRequest.hot_hatch) is None
    assert sporty_model(POLO_GTI, SportsRequest.hot_hatch) is not None
    assert sporty_model(I20N, SportsRequest.hot_hatch) is not None


# ---------- the find route ----------


@pytest.mark.parametrize(
    "text",
    [
        "no red flags",
        "no red checks",
        "green Car badge",
        "בלי בדיקה אדומה",
        "שני התגים חייבים להיות ירוקים",
        "בלי דגלים אדומים",
        "red leather seats",
    ],
)
def test_badge_and_interior_words_are_not_paint(text: str) -> None:
    assert extract(text) == RegistryRequest(text, {})


def test_registry_turns_and_chip_labels() -> None:
    """053, Q-11. A later colour replaces only paint. Preserve unrelated exclusions."""
    assert extract("German brand, red exterior, excluding Audi\nblue colour") == RegistryRequest(
        "excluding Audi",
        {"brand_origin": ["german"], "exterior_color": ["blue"]},
    )
    assert extract("מכונית גרמנית בצבע אדום\nכחולה") == RegistryRequest(
        "",
        {"brand_origin": ["german"], "exterior_color": ["blue"]},
    )
    assert extract("red sports car with no red flags") == RegistryRequest(
        "sports car with no red flags",
        {"exterior_color": ["red"]},
    )
    assert extract("not German or Japanese") == RegistryRequest(
        "",
        {"exclude_brand_origin": ["german", "japanese"]},
    )


@pytest.mark.parametrize(
    "language,automatic,paint,origin,mixed,either",
    [
        (
            "en",
            "automatic",
            "automatic, preferably red",
            "sports car preferably German",
            "German car or red car",
            "German or Japanese",
        ),
        (
            "he",
            "אוטומטי",
            "אוטומטי, עדיף אדום",
            "רכב ספורט עדיף גרמני",
            "רכב גרמני או רכב אדום",
            "גרמני או יפני",
        ),
    ],
)
def test_registry_preferences_and_alternatives(
    client: Any,
    engine: Any,
    add_vehicle: Any,
    no_listing_limit: Any,
    agent: FakeFindAgent,
    language: str,
    automatic: str,
    paint: str,
    origin: str,
    mixed: str,
    either: str,
) -> None:
    """053, 048 S4/5: only requirements narrow the candidate set."""
    sign_up(client)
    car = partial(live_car, client, engine, add_vehicle)
    mazda = car("2200001", **MX5)
    polo = car("2200002", **POLO_GTI)
    hyundai = car("2200003", **I20N)
    agent.language = language
    agent.filters = {"gearbox": "automatic"}
    response = find_cars(client, paint)
    assert found_ids(response) == {mazda, polo, hyundai}
    assert agent.filter_requests == [{"text": automatic}]
    assert response.json()["criteria"][0]["key"] == "prefer.exterior_color"
    response = find_cars(client, origin)
    assert found_ids(response) == {mazda, polo, hyundai}
    assert response.json()["results"][0]["listing"]["id"] == polo
    assert "prefer.brand_origin" in {c["key"] for c in response.json()["criteria"]}
    response = find_cars(client, mixed)
    assert found_ids(response) == set()
    assert response.json()["clarification"]["question"]
    assert not response.json().get("criteria")
    assert found_ids(find_cars(client, either)) == {mazda, polo}
    assert len(agent.filter_requests) == 1


def test_registry_evidence_survives_rank_failure(
    client: Any,
    engine: Any,
    add_vehicle: Any,
    no_listing_limit: Any,
    agent: FakeFindAgent,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """053, FB-3/4/6. Factory location is irrelevant and unmapped makes fail both ways."""
    sign_up(client)
    car = partial(live_car, client, engine, add_vehicle)
    car("2100001", make_en=None, make_he="לא ידוע גרמניה")
    car("2100002", make_en="Unknown", make_he="לא ידוע גרמניה")
    mazda = car("2100003", make_he="מאזדה גרמניה", **MX5)
    polo = car("2100004", make_he="פולקסווגן ספרד", **POLO_GTI)
    car("2100005", price=85_000, **POLO_GTI)
    car("2100006", **Q3_S_LINE)
    assert found_ids(find_cars(client, "not German")) == {mazda}
    agent.filters = {"max_price": 80_000}
    agent.constraints = {"exclude_makes": ["Audi"]}
    agent.query = "fun"
    agent.cards_status = 503
    monkeypatch.setattr(find, "MAX_CANDIDATES", 1)
    response = find_cars(client, "white German car under 80k excluding Audi, fun")
    assert found_ids(response) == {polo}
    assert agent.card_requests[0]["listing_ids"] == [polo]
    assert response.json()["ranking"] == "trust_only"
    assert {c["key"] for c in response.json()["criteria"]} == {
        "brand_origin",
        "exterior_color",
        "exclude_makes",
    }


def test_standalone_english_request_skips_both_model_calls(client, db, agent, showroom) -> None:
    """Q-11, FB-4: "sports car" alone returns only sporty models, with no filters call and
    no card call, and the request is still stored and counted."""
    resp = find_cars(client, "sports car")

    assert found_ids(resp) == {showroom["mx5"], showroom["polo_gti"], showroom["i20n"]}
    body = resp.json()
    assert body["filters"] == {} and body["language"] == "en"
    assert body["ranking"] == "trust_only" and body["intent"] == "find"
    assert agent.filter_requests == [] and agent.card_requests == []
    whys = {result["listing"]["id"]: result["why"] for result in body["results"]}
    assert whys[showroom["mx5"]].startswith("Sports model: Mazda MX 5")
    assert whys[showroom["polo_gti"]].startswith("Sports model: Volkswagen POLO GTI")
    [stored] = stored_requests(db)
    assert stored.status == "ok" and stored.language == "en"
    assert set(stored.result_ids) == found_ids(resp)


def test_standalone_hebrew_request_answers_in_hebrew(client, agent, showroom) -> None:
    resp = find_cars(client, "אני מחפש רכב ספורט")

    assert found_ids(resp) == {showroom["mx5"], showroom["polo_gti"], showroom["i20n"]}
    assert resp.json()["language"] == "he"
    assert agent.filter_requests == []
    assert all(result["why"].startswith("דגם ספורט: ") for result in resp.json()["results"])


def test_hot_hatch_request_leaves_out_the_roadster(client, agent, showroom) -> None:
    resp = find_cars(client, "hot hatch")

    assert found_ids(resp) == {showroom["polo_gti"], showroom["i20n"]}
    whys = [result["why"] for result in resp.json()["results"]]
    assert "Hot hatch: Hyundai I20N PERFORMANCE" in [why.split(" · ")[0] for why in whys]


def test_no_sporty_car_live_returns_none(
    client, db, engine, add_vehicle, agent, no_listing_limit
) -> None:
    """Zero results is a valid answer: the everyday cars are not padded in."""
    sign_up(client)
    live_car(client, engine, add_vehicle, "2000010", **NIRO)
    live_car(client, engine, add_vehicle, "2000011", **CAPTUR)

    resp = find_cars(client, "רכב ספורטיבי")

    assert resp.status_code == 200, resp.text
    assert resp.json()["results"] == []
    assert stored_requests(db)[0].status == "ok"


def test_compound_request_keeps_typed_filters_and_drops_a_guessed_body_type(
    client, engine, agent, showroom
) -> None:
    """The filter model reads "under 60 thousand"; its coupe guess for "sports car" is
    dropped, so hot hatches stay. Card ranking sees sporty candidates only."""
    with engine.begin() as conn:
        conn.exec_driver_sql(
            "UPDATE listing.listings SET starting_price = 80000 WHERE id = %(id)s",
            {"id": showroom["mx5"]},
        )
    agent.filters = {"max_price": 60000, "body_type": ["coupe", "convertible"]}
    agent.query = "fun to drive"
    agent.card_order = [showroom["i20n"]]

    resp = find_cars(client, "sports car under 60 thousand, fun to drive")

    assert found_ids(resp) == {showroom["polo_gti"], showroom["i20n"]}
    assert resp.json()["filters"] == {"max_price": 60000}
    assert resp.json()["ranking"] == "blended"
    [card_call] = agent.card_requests
    assert set(card_call["listing_ids"]) == {showroom["polo_gti"], showroom["i20n"]}
    [first, _second] = resp.json()["results"]
    assert first["listing"]["id"] == showroom["i20n"]
    assert first["why"] == "Sports model: Hyundai I20N PERFORMANCE · ₪50,000"


def test_compound_request_keeps_a_body_type_the_visitor_named(client, agent, showroom) -> None:
    agent.filters = {"body_type": ["convertible"]}

    resp = find_cars(client, "sports car, a convertible")

    assert resp.json()["filters"] == {"body_type": ["convertible"]}
    assert found_ids(resp) == {showroom["mx5"]}


def test_card_ranking_failure_does_not_pad_sports_results(client, agent, showroom) -> None:
    """FB-8: trust rank alone, still only sporty models."""
    agent.query = "comfortable"
    agent.cards_status = 503

    resp = find_cars(client, "performance car, comfortable")

    assert resp.json()["ranking"] == "trust_only"
    assert found_ids(resp) == {showroom["mx5"], showroom["polo_gti"], showroom["i20n"]}


def test_sporty_models_are_picked_before_the_candidate_cap(
    client, engine, agent, showroom, monkeypatch
) -> None:
    """FB-3: everyday cars with a better trust rank never use up the cap."""
    monkeypatch.setattr(find, "MAX_CANDIDATES", 1)
    with engine.begin() as conn:
        conn.exec_driver_sql(
            "UPDATE listing.listings SET rank_key = 5 WHERE id <> %(id)s", {"id": showroom["i20n"]}
        )

    resp = find_cars(client, "hot hatch")

    assert found_ids(resp) == {showroom["polo_gti"]}


@pytest.mark.parametrize("text", ["not a sports car, a family car", "Kia Sportage"])
def test_other_searches_are_unchanged(client, agent, showroom, text: str) -> None:
    """Without an explicit sports request the filters call runs and nothing is narrowed."""
    resp = find_cars(client, text)

    assert len(agent.filter_requests) == 1
    results = resp.json()["results"]
    assert len(results) == 5
    assert not any(result["why"].startswith("Sports model") for result in results)


def test_sell_intent_searches_nothing(client, agent, showroom) -> None:
    """Spec 024 SL-3 still holds: a sell message is never a sports search."""
    agent.intent = "sell"

    resp = find_cars(client, "I want to sell my sports car")

    assert resp.json()["intent"] == "sell"
    assert resp.json()["results"] == []
    assert len(agent.filter_requests) == 1


def test_ended_auction_is_left_out_before_the_close_job_runs(
    client, engine, agent, showroom
) -> None:
    """A live listing whose end time has passed is not offered, sports or not."""
    end_now(engine, showroom["polo_gti"])

    assert showroom["polo_gti"] not in found_ids(find_cars(client, "sports car"))
    assert showroom["polo_gti"] not in found_ids(find_cars(client, "family car"))


def test_a_bid_moves_a_sports_car_past_the_price_filter(
    client, make_client, agent, showroom
) -> None:
    """The price filter and the card read the current bid, not the starting price."""
    bidder = make_client()
    sign_up(bidder, display_name="Bidder")
    assert bid(bidder, showroom["mx5"], 70000).status_code == 201
    agent.filters = {"max_price": 60000}

    under_60 = find_cars(client, "sports car up to 60 thousand")
    agent.filters = {}
    any_price = find_cars(client, "sports car")

    assert showroom["mx5"] not in found_ids(under_60)
    [mx5] = [r for r in any_price.json()["results"] if r["listing"]["id"] == showroom["mx5"]]
    assert mx5["listing"]["current_price"] == 70000
