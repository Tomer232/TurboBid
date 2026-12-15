"""Spec 063C: Find with catalog groups and soft signals, from listing-service's side.

agent-service is mocked at the HTTP boundary (NF-34) and answers with the interpretation
each test gives, so these tests check what listing-service does with it: every catalog
group is applied in SQL before the 200-candidate cap, a car with unknown or stale evidence
never meets a group, signals only reorder, and the reasons quote retrieved values. Postgres
is real; the cars and their catalog rows are made up.
"""

from __future__ import annotations

import re
import uuid
from datetime import date, timedelta
from functools import partial
from typing import Any

import httpx
import pytest
from catalog_evidence_testkit import copy_listing
from find_testkit import FakeFindAgent, live_car
from listing import find
from listing.agent_client import AgentClient
from listing.find_criteria import Search, criteria_of
from listing.models import Dataset, Listing, ModelSpec
from listing.schemas import FindConstraints, FindFilters, FindPreferences
from listing_testkit import sign_up
from sqlalchemy import event, select, update
from sqlalchemy.orm import Session
from tb_common.find_catalog import group_id

ROOF = "catalog.halon_bagg_ind"
CAMERA = "safety.reverse_camera"
REVERSE_BRAKING = "safety.reverse_auto_braking"
DRIVE = "catalog.hanaa_nm"
BRAKED_TOWING = "catalog.kosher_grira_im_blamim"
SUV = "פנאי-שטח"
SEDAN = "סדאן"
CABRIO = "קבריולט"
STALE_DAYS = 3  # the deployed REGISTRY_STALE_DAYS
FAMILY_SIGNALS = ["family_access", "larger_body", "performance"]


def condition(key: str, op: str, value: Any) -> dict[str, Any]:
    return {"key": key, "op": op, "value": value}


def group(*alternatives: dict[str, Any]) -> dict[str, Any]:
    return {"any_of": list(alternatives)}


ROOF_GROUP = group(condition(ROOF, "eq", True))
ROOF_KEY = f"catalog:{group_id([condition(ROOF, 'eq', True)])}"


@pytest.fixture
def agent(app) -> FakeFindAgent:
    fake = FakeFindAgent()
    original = app.state.agent_client
    app.state.agent_client = AgentClient(
        "http://agent.test", 5, transport=httpx.MockTransport(fake)
    )
    yield fake
    app.state.agent_client = original


def catalog_loaded(engine, days_ago: int = 0) -> None:
    """The model_specs load the catalog snapshot reads its age from."""
    with Session(engine) as db:
        db.merge(
            Dataset(
                name="model_specs",
                resource_id="made-up",
                data_date=date.today() - timedelta(days=days_ago),
            )
        )
        db.commit()


def with_catalog(engine, listing_id: str, safety: dict[str, bool], **extra: str) -> None:
    """Adds made-up catalog values to the listing's own model spec row."""
    with Session(engine) as db:
        car = db.get(Listing, uuid.UUID(listing_id)).car
        spec = db.scalars(select(ModelSpec).where(ModelSpec.model_code == car["model_code"])).one()
        spec.safety = {**(spec.safety or {}), **safety}
        spec.extra = {**(spec.extra or {}), **extra}
        db.commit()


def set_trust(engine, listing_id: str, rank_key: int) -> None:
    with Session(engine) as db:
        db.execute(
            update(Listing).where(Listing.id == uuid.UUID(listing_id)).values(rank_key=rank_key)
        )
        db.commit()


# (live_car arguments, safety flags, extra catalog values, trust rank)
CARS: dict[str, tuple[dict[str, Any], dict[str, bool], dict[str, str], int]] = {
    "suv_207hp": (
        dict(merkav=SUV, price=500_000, horsepower=207, commercial_name="RAV4"),
        {"reverse_camera": True},
        {"halon_bagg_ind": "1", "mispar_dlatot": "5", "hanaa_nm": "4X4"},
        1,
    ),
    # At the budget itself, and first by trust: only the horsepower tie-break puts it second.
    "suv_150hp_at_budget": (
        dict(merkav=SUV, price=600_000, horsepower=150, commercial_name="TIGUAN"),
        {"reverse_auto_braking": True},
        {"halon_bagg_ind": "1", "mispar_dlatot": "5", "kosher_grira_im_blamim": "1600"},
        9,
    ),
    "suv_unknown_power": (
        dict(merkav=SUV, price=400_000, commercial_name="KODIAQ"),
        {},
        {"halon_bagg_ind": "1", "mispar_dlatot": "5", "kosher_grira_bli_blamim": "1600"},
        8,
    ),
    # Three doors rule it out for required family searches, even with the most horsepower.
    "coupe_like_sedan": (
        dict(merkav=SEDAN, price=300_000, horsepower=300, commercial_name="ARTEON"),
        {"reverse_camera": False},
        {"halon_bagg_ind": "1", "mispar_dlatot": "3"},
        7,
    ),
    "over_budget": (
        dict(merkav=SUV, price=600_001, horsepower=250, commercial_name="TOUAREG"),
        {},
        {"halon_bagg_ind": "1", "mispar_dlatot": "5"},
        6,
    ),
    "no_roof": (
        dict(merkav=SUV, price=200_000, horsepower=180, commercial_name="KAROQ"),
        {},
        {"halon_bagg_ind": "0", "mispar_dlatot": "5"},
        5,
    ),
    "roof_unknown": (
        dict(merkav=SUV, price=200_000, horsepower=180, commercial_name="ATECA"),
        {},
        {"mispar_dlatot": "5"},
        4,
    ),
    # A sports car with a roof window and only four seats: the family seats rule it out.
    "four_seat_sports": (
        dict(
            make_he="מאזדה",
            make_en="Mazda",
            commercial_name="MX 5",
            trim="S",
            merkav=CABRIO,
            seats="4",
            price=200_000,
            horsepower=184,
        ),
        {},
        {"halon_bagg_ind": "1", "mispar_dlatot": "2"},
        3,
    ),
}


@pytest.fixture
def cars(client, engine, add_vehicle, no_listing_limit) -> dict[str, str]:
    sign_up(client)
    catalog_loaded(engine)
    car = partial(live_car, client, engine, add_vehicle)
    ids = {}
    for number, (name, (arguments, safety, extra, trust)) in enumerate(CARS.items(), start=1):
        ids[name] = car(f"40000{number:02d}", **arguments)
        with_catalog(engine, ids[name], safety, **extra)
        set_trust(engine, ids[name], trust)
    return ids


def find_cars(client, text: str) -> dict[str, Any]:
    resp = client.post("/api/v1/listings/find", json={"text": text})
    assert resp.status_code == 200, resp.text
    return resp.json()


def names_of(body: dict[str, Any], cars: dict[str, str]) -> list[str]:
    names = {listing_id: name for name, listing_id in cars.items()}
    return [names[item["listing"]["id"]] for item in body["results"] + body.get("more", [])]


def interpret(agent: FakeFindAgent, language: str, **parts: Any) -> None:
    agent.language = language
    agent.filters = parts.get("filters", {})
    agent.constraints = parts.get("constraints", {})
    agent.preferences = parts.get("preferences", {})
    agent.unsupported = parts.get("unsupported", [])
    agent.ambiguity = parts.get("ambiguity")


def eligible(db, clock, cars: dict[str, str], **parts: Any) -> set[str]:
    search = Search(
        filters=FindFilters(**parts.get("filters", {})),
        constraints=FindConstraints(**parts.get("constraints", {})),
        preferences=FindPreferences(**parts.get("preferences", {})),
    )
    names = {uuid.UUID(listing_id): name for name, listing_id in cars.items()}
    found = find.eligible_candidates(db, search, clock(), STALE_DAYS).prefix
    return {names[candidate.id] for candidate in found if candidate.id in names}


# ---------- C1: a big family car that's fun, with a sunroof, up to ₪600k ----------

BIG_FAMILY_FUN = {
    "en": "Big family car that's fun, with a sunroof, up to 600k",
    "he": "רכב משפחתי גדול וכיף, עם חלון בגג, עד 600 אלף",
}


@pytest.mark.parametrize("language", ["en", "he"])
def test_c1_big_family_fun_car_with_a_sunroof(client, agent, cars, language):
    """Every hard condition decides eligibility; the three signals only rank; equal points
    are ordered by known horsepower, not by trust; the signals are disclosed."""
    interpret(
        agent,
        language,
        filters={"max_price": 600_000},
        constraints={"catalog": [ROOF_GROUP]},
        preferences={"signals": FAMILY_SIGNALS},
        unsupported=[{"topic": "family", "required": True}],
    )
    body = find_cars(client, BIG_FAMILY_FUN[language])

    assert names_of(body, cars) == [
        "suv_207hp",
        "suv_150hp_at_budget",
        "suv_unknown_power",
    ]
    assert body["family"] and body["total_matches"] == 3
    keys = [criterion["key"] for criterion in body["criteria"]]
    assert ROOF_KEY in keys
    assert {f"prefer.signal.{signal}" for signal in FAMILY_SIGNALS} <= set(keys)
    assert len(body["notices"]) >= 4  # price, catalog and signals
    hebrew = re.compile("[֐-׿]")
    assert all(bool(hebrew.search(notice)) == (language == "he") for notice in body["notices"])


def test_c1_reasons_quote_only_retrieved_values(client, agent, cars):
    interpret(
        agent,
        "en",
        filters={"max_price": 600_000},
        constraints={"catalog": [ROOF_GROUP]},
        preferences={"signals": FAMILY_SIGNALS},
    )
    body = find_cars(client, BIG_FAMILY_FUN["en"])

    names = {listing_id: name for name, listing_id in cars.items()}
    why = {names[item["listing"]["id"]]: item["why"] for item in body["results"]}
    assert "Sunroof (roof window)" in why["suv_207hp"]
    assert "207 hp" in why["suv_207hp"]
    assert "hp" not in why["suv_unknown_power"]  # no power is claimed when none is known
    assert not any(word in text.lower() for text in why.values() for word in ("fun", "safe"))


PERFORMANCE_ROOF = {
    "filters": {"max_price": 600_000, "min_seats": 5},
    "constraints": {"catalog": [ROOF_GROUP]},
    "preferences": {"signals": ["performance"]},
}


def set_catalog_power(engine, listing_id: str, horsepower: int | None) -> None:
    """A catalog refresh of the car's model row; the listing's saved card is left as it was."""
    with Session(engine) as db:
        car = db.get(Listing, uuid.UUID(listing_id)).car
        spec = db.scalars(select(ModelSpec).where(ModelSpec.model_code == car["model_code"])).one()
        spec.horsepower = horsepower
        db.commit()


def test_c1_the_ranking_check_fails_on_a_swapped_pair(client, agent, cars, engine):
    """The tie-break is the catalog's current horsepower, not trust and not the listing's
    saved copy: a refresh of the catalog row alone reorders the cars, and the reason quotes
    the new value."""
    interpret(agent, "en", **PERFORMANCE_ROOF)
    set_trust(engine, cars["suv_150hp_at_budget"], 1_000)
    ranked = names_of(find_cars(client, "fun, with a sunroof, up to 600k"), cars)
    assert ranked.index("suv_207hp") < ranked.index("suv_150hp_at_budget")

    with Session(engine) as db:
        saved = dict(db.get(Listing, uuid.UUID(cars["suv_150hp_at_budget"])).car)
    set_catalog_power(engine, cars["suv_150hp_at_budget"], 400)
    body = find_cars(client, "fun, with a sunroof, up to 600k again")
    ranked = names_of(body, cars)
    assert ranked.index("suv_150hp_at_budget") < ranked.index("suv_207hp")
    why = next(
        r["why"] for r in body["results"] if r["listing"]["id"] == cars["suv_150hp_at_budget"]
    )
    assert "400 hp" in why and "150 hp" not in why
    with Session(engine) as db:
        assert db.get(Listing, uuid.UUID(cars["suv_150hp_at_budget"])).car == saved


def test_c1_a_stale_or_missing_catalog_row_gives_no_power(client, agent, cars, engine):
    """Without current evidence no horsepower ranks or explains a car: a stale load leaves
    the trust order, and a car whose catalog row has no power is never ranked by its old
    listing copy."""
    family = {"max_price": 600_000, "min_seats": 5}  # leaves out the sporty MX-5
    interpret(agent, "en", filters=family, preferences={"signals": ["performance"]})
    set_catalog_power(engine, cars["suv_207hp"], None)
    ranked = names_of(find_cars(client, "fun up to 600k"), cars)
    assert ranked.index("suv_150hp_at_budget") < ranked.index("suv_207hp")

    catalog_loaded(engine, days_ago=STALE_DAYS + 1)
    body = find_cars(client, "fun up to 600k, stale")
    assert names_of(body, cars)[0] == "suv_150hp_at_budget"  # the highest trust rank
    assert not any(" hp" in item["why"] for item in body["results"])


def test_c1_power_and_evidence_cost_no_query_per_car(client, agent, cars, engine, add_vehicle):
    """The catalog power and evidence are read for all candidates at once: more cars do not
    mean more statements."""
    interpret(agent, "en", **PERFORMANCE_ROOF)

    def statements(text: str) -> int:
        count = 0

        def counted(*_args: Any) -> None:
            nonlocal count
            count += 1

        event.listen(engine, "before_cursor_execute", counted)
        try:
            find_cars(client, text)
        finally:
            event.remove(engine, "before_cursor_execute", counted)
        return count

    before = statements("fun, with a sunroof, up to 600k: count")
    for number in range(3):
        extra = live_car(
            client,
            engine,
            add_vehicle,
            f"40001{number:02d}",
            merkav=SUV,
            price=100_000 + number,
            horsepower=200,
            commercial_name="KAROQ",
        )
        with_catalog(engine, extra, {}, halon_bagg_ind="1", mispar_dlatot="5")
    assert statements("fun, with a sunroof, up to 600k: count again") == before


# ---------- C2: hard catalog groups ----------


def test_c2_budget_is_inclusive_and_strict_under_is_one_less(db, clock, cars):
    roof = {"catalog": [ROOF_GROUP]}
    at_most = eligible(db, clock, cars, filters={"max_price": 600_000}, constraints=roof)
    under = eligible(db, clock, cars, filters={"max_price": 599_999}, constraints=roof)
    assert "suv_150hp_at_budget" in at_most and "over_budget" not in at_most
    assert "suv_150hp_at_budget" not in under


def test_c2_unknown_evidence_never_meets_a_group_either_way(db, clock, cars):
    has_roof = eligible(db, clock, cars, constraints={"catalog": [ROOF_GROUP]})
    no_roof = eligible(
        db, clock, cars, constraints={"catalog": [group(condition(ROOF, "eq", False))]}
    )
    assert "roof_unknown" not in has_roof | no_roof
    assert no_roof == {"no_roof"}


def test_c2_alternatives_in_a_group_are_or_and_groups_are_and(db, clock, cars):
    parking = group(condition(CAMERA, "eq", True), condition(REVERSE_BRAKING, "eq", True))
    assert eligible(db, clock, cars, constraints={"catalog": [parking]}) == {
        "suv_207hp",
        "suv_150hp_at_budget",
    }
    either_drive = group(condition(DRIVE, "eq", ["4X2", "4X4"]))
    assert eligible(db, clock, cars, constraints={"catalog": [either_drive]}) == {"suv_207hp"}
    both = [either_drive, group(condition(DRIVE, "eq", "4X4"))]
    assert eligible(db, clock, cars, constraints={"catalog": both}) == {"suv_207hp"}
    four_by_four = group(condition(DRIVE, "eq", ["4X4"]))
    assert eligible(db, clock, cars, constraints={"catalog": [parking, four_by_four]}) == {
        "suv_207hp"
    }


def test_c2_braked_towing_reads_the_braked_column_only(db, clock, cars):
    towing = group(condition(BRAKED_TOWING, "min", 1500))
    assert eligible(db, clock, cars, constraints={"catalog": [towing]}) == {"suv_150hp_at_budget"}


def test_c2_a_stale_catalog_meets_no_group(db, clock, cars, engine):
    catalog_loaded(engine, days_ago=STALE_DAYS + 1)
    assert eligible(db, clock, cars, constraints={"catalog": [ROOF_GROUP]}) == set()
    assert "no_roof" in eligible(db, clock, cars)  # the search itself still works


def test_c2_an_optional_group_only_reorders(db, clock, cars):
    roof_preferred = eligible(db, clock, cars, preferences={"catalog": [ROOF_GROUP]})
    assert roof_preferred == set(CARS)


def test_c2_eligible_cars_past_the_200_cap_are_found(db, clock, cars, engine):
    """The group is in the WHERE clause: 205 better-trusted cars without a roof cannot push
    the one car with a roof out of the 200 candidates."""
    with Session(engine) as session:
        template = session.get(Listing, uuid.UUID(cars["no_roof"]))
        car = dict(template.car)
    for _ in range(205):
        set_trust(engine, str(copy_listing(engine, cars["no_roof"], car, car["year"])), 10_000)
    found = eligible(
        db, clock, cars, filters={"max_price": 300_000}, constraints={"catalog": [ROOF_GROUP]}
    )
    assert found == {"four_seat_sports", "coupe_like_sedan"}


def test_c2_one_piece_of_evidence_earns_one_point(db, clock, cars, engine):
    """A camera meets "prefer a camera" and parking (camera or reverse braking) once; reverse
    braking alone still earns parking its point; the reasons name what earned each."""
    camera = group(condition(CAMERA, "eq", True))
    search = Search(
        filters=FindFilters(max_price=600_000),
        constraints=FindConstraints(catalog=[ROOF_GROUP]),
        preferences=FindPreferences(catalog=[camera], signals=["parking"]),
    )
    found = find.eligible_candidates(db, search, clock(), STALE_DAYS).prefix
    points = {candidate.id: candidate.preference for candidate in found}
    assert points[uuid.UUID(cars["suv_207hp"])] == 1  # camera only
    assert points[uuid.UUID(cars["suv_150hp_at_budget"])] == 1  # reverse braking only
    assert points[uuid.UUID(cars["suv_unknown_power"])] == 0
    with_catalog(engine, cars["suv_207hp"], {"reverse_auto_braking": True})
    found = find.eligible_candidates(db, search, clock(), STALE_DAYS).prefix
    assert {c.id: c.preference for c in found}[uuid.UUID(cars["suv_207hp"])] == 2


def test_c2_reasons_name_each_point_once(client, agent, cars):
    interpret(
        agent,
        "en",
        filters={"max_price": 600_000},
        constraints={"catalog": [ROOF_GROUP]},
        preferences={"catalog": [group(condition(CAMERA, "eq", True))], "signals": ["parking"]},
    )
    body = find_cars(client, "sunroof, prefer a camera, easy parking, up to 600k")
    names = {listing_id: name for name, listing_id in cars.items()}
    why = {names[item["listing"]["id"]]: item["why"] for item in body["results"]}
    assert why["suv_207hp"].count("camera") == 1
    assert "braking" in why["suv_150hp_at_budget"].lower()


# ---------- C3: questions, empty results and watches ----------


def test_c3_a_roof_question_keeps_the_budget_in_every_choice(client, agent, cars):
    interpret(
        agent,
        "en",
        filters={"max_price": 600_000},
        ambiguity={"kind": "roof_kind"},
    )
    body = find_cars(client, "An opening roof, up to 600k")
    choices = body["clarification"]["choices"]
    assert len(choices) == 2 and body["results"] == []
    assert all("600,000" in choice["text"] for choice in choices)


def test_c3_no_match_offers_dropping_the_group_not_the_budget(client, agent, cars):
    towing = group(condition(BRAKED_TOWING, "min", 3000))
    interpret(agent, "en", filters={"max_price": 600_000}, constraints={"catalog": [towing]})
    body = find_cars(client, "Tows 3000 kg braked, up to 600k")
    assert body["results"] == []
    labels = [alternative["label"] for alternative in body["alternatives"]]
    assert labels and all("600,000" not in label for label in labels)


def test_c3_a_catalog_condition_refuses_the_whole_watch(client, agent, cars):
    interpret(agent, "en", filters={"body_type": ["suv"]}, constraints={"catalog": [ROOF_GROUP]})
    resp = client.post(
        "/api/v1/listings/find", json={"text": "SUV with a sunroof", "purpose": "watch"}
    )
    watch = resp.json()["watch"]
    assert watch["reason"] == "unsupported" and watch["unsupported"] == [ROOF_KEY]


# ---------- C5: stable keys and criterion removal ----------


def test_c5_removing_the_roof_keeps_every_other_condition():
    search = Search(
        filters=FindFilters(max_price=600_000),
        constraints=FindConstraints(catalog=[ROOF_GROUP, group(condition(DRIVE, "eq", ["4X4"]))]),
        preferences=FindPreferences(signals=["performance"]),
    )
    without = search.without(ROOF_KEY)
    keys = [criterion.key for criterion in criteria_of(without, "en")]
    assert ROOF_KEY not in keys
    assert "max_price" in keys and "prefer.signal.performance" in keys
    assert any(key.startswith("catalog:") for key in keys)
    labels = [criterion.label for criterion in criteria_of(search, "en")]
    assert "sunroof (roof window)" in labels
