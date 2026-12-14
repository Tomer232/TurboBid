"""056 Demo F: public match facts v1 agree with find on the same registry rows (ADR 015
"Vocabulary", for Demo I's watch). The parity fixture is the contract I's matcher is tested
against: it holds the registry input, the exact `match` object of `listing.live`, and the
cars find's own SQL returns for each watch.
"""

from __future__ import annotations

import json
import re
from pathlib import Path
from typing import Any

import pytest
from listing.listing_filters import constraint_conditions, filter_conditions
from listing.live_feed import LiveHub
from listing.live_match import MAKE_KEYS, make_key
from listing.models import BodyType, Listing, PublicEvent
from listing.schemas import FindConstraints, FindFilters, MatchFactsV1
from listing.sports_cars import compact
from listing_testkit import make_live, sign_up
from live_testkit import PUBLICATIONS_PATH, add_registry_car
from sqlalchemy import Engine, and_, func, select
from sqlalchemy.orm import Session
from test_live_replay import Tab, run_hub

PARITY = json.loads(
    (Path(__file__).parent / "fixtures" / "live" / "match_v1_parity.json").read_text("utf-8")
)


HYBRID_OF = {"petrol": "hybrid_petrol", "diesel": "hybrid_diesel"}
UNKNOWN_FUEL = {car["id"] for car in PARITY["cars"] if car["facts"]["fuel"] is None}


def browser_match(facts: dict[str, Any], watch: dict[str, Any]) -> bool:
    """The fixture's `matching_rule`, as Demo I will implement it over `facts` alone."""
    checks = []
    if "make" in watch:
        checks.append(facts["make_code"] == make_key(watch["make"]))
    if "model" in watch:
        code = facts["model_family_code"]
        rule = rf"^{re.escape(compact(watch['model']))}([^0-9]|$)"
        checks.append(code is not None and re.match(rule, code) is not None)
    if "body_type" in watch:
        checks.append(facts["body_type"] in watch["body_type"])
    fuels = {facts["fuel"], facts["also_matches_fuel"]} - {None}
    if "fuel" in watch:
        checks.append(facts["fuel"] is not None and bool(fuels & set(watch["fuel"])))
    if "exclude_fuel" in watch:
        excluded = set(watch["exclude_fuel"])
        excluded |= {HYBRID_OF[fuel] for fuel in excluded if fuel in HYBRID_OF}
        checks.append(facts["fuel"] is not None and not fuels & excluded)
    if "gearbox" in watch:
        checks.append(facts["gearbox"] == watch["gearbox"])
    if "min_seats" in watch:
        checks.append(facts["seats"] is not None and facts["seats"] >= watch["min_seats"])
    if "min_year" in watch:
        checks.append(facts["year"] is not None and facts["year"] >= watch["min_year"])
    if "max_year" in watch:
        checks.append(facts["year"] is not None and facts["year"] <= watch["max_year"])
    return all(checks)


def find_conditions(watch: dict[str, Any]) -> list:
    """The same watch as find's filters and hard constraints."""
    filters = FindFilters(
        make=None,
        body_type=watch.get("body_type"),
        fuel=watch.get("fuel"),
        gearbox=watch.get("gearbox"),
        min_seats=watch.get("min_seats"),
        min_year=watch.get("min_year"),
    )
    constraints = FindConstraints(
        makes=[watch["make"]] if "make" in watch else None,
        models=[watch["model"]] if "model" in watch else None,
        max_year=watch.get("max_year"),
        exclude_fuel=watch.get("exclude_fuel"),
    )
    return filter_conditions(filters) + constraint_conditions(constraints)


@pytest.fixture
def parity_cars(client, engine: Engine, no_listing_limit) -> dict[str, str]:
    """Every fixture car, live; car id -> listing id."""
    sign_up(client)
    listing_ids = {}
    for car in PARITY["cars"]:
        registry = dict(car["registry"])
        add_registry_car(engine, car["plate"], **registry)
        listing_ids[car["id"]] = make_live(client, car["plate"])["id"]
    return listing_ids


def test_match_facts_equal_the_fixture_and_the_schema(parity_cars, db: Session):
    for car in PARITY["cars"]:
        event = db.scalars(
            select(PublicEvent).where(PublicEvent.listing_id == parity_cars[car["id"]])
        ).one()
        assert event.payload["match"] == car["facts"], car["id"]
        MatchFactsV1.model_validate(event.payload["match"])


def test_watches_agree_with_find_on_identical_facts(parity_cars, db: Session):
    by_listing = {listing_id: car_id for car_id, listing_id in parity_cars.items()}
    facts = {car["id"]: car["facts"] for car in PARITY["cars"]}
    for case in PARITY["watches"]:
        watch = case["watch"]
        conditions = find_conditions(watch)
        found = db.scalars(select(Listing.id).where(and_(*conditions))).all()
        found_cars = sorted(by_listing[str(listing_id)] for listing_id in found)
        assert found_cars == sorted(case["find"]), watch

        matched = sorted(car_id for car_id, f in facts.items() if browser_match(f, watch))
        expected = set(case["find"])
        if "exclude_fuel" in watch:
            # A watch never admits an unknown fuel; find's exclusion lets an electric record
            # with a conflicting hybrid drive through (ADR 015, 13 December amendment).
            expected -= UNKNOWN_FUEL
        assert matched == sorted(expected), watch


def test_both_hybrid_sources_differ_only_in_the_base_fuel_they_also_match():
    facts = {car["id"]: car["facts"] for car in PARITY["cars"]}
    for drive, registered, base in (
        ("toyota_petrol_hybrid_drive", "toyota_registry_hybrid_fuel", "petrol"),
        ("diesel_hybrid_drive", "registry_hybrid_diesel_fuel", "diesel"),
    ):
        assert facts[drive]["fuel"] == facts[registered]["fuel"] == HYBRID_OF[base]
        assert facts[drive]["also_matches_fuel"] == base
        assert facts[registered]["also_matches_fuel"] is None
    assert facts["electric_naming_plug_in"]["fuel"] is None
    assert facts["unknown_fuel"]["fuel"] is None
    assert all(f["also_matches_fuel"] is None for f in facts.values() if f["fuel"] is None)


def test_recent_list_and_stream_carry_the_same_facts(parity_cars, client, engine, clock, db):
    expected = {parity_cars[car["id"]]: car["facts"] for car in PARITY["cars"]}
    first = db.scalar(select(func.min(PublicEvent.position)))
    recent = client.get(PUBLICATIONS_PATH, params={"limit": 50}).json()["items"]
    assert {item["listing_id"]: item["match"] for item in recent} == expected

    async def scenario(hub: LiveHub) -> None:
        tab = Tab(hub, engine, clock, str(first - 1))
        try:
            await tab.until(lambda f: any(x.event == "ready" for x in f))
            streamed = {
                f.data["listing_id"]: f.data["match"]
                for f in tab.frames
                if f.event == "listing.live"
            }
            assert streamed == expected
        finally:
            await tab.close()

    run_hub(engine, clock, scenario)


@pytest.mark.nodb
def test_several_factory_codes_share_one_make_key_and_keys_are_canonical():
    from listing.registry_makes import MAKE_EN

    assert {make_key(MAKE_EN[code]) for code in ("19", "21", "268", "283", "551", "990")} == {
        "audi"
    }
    assert make_key("Mercedes-Benz") == "mercedes_benz"
    assert make_key("Lynk & Co") == "lynk_co"
    assert all(re.fullmatch(r"[0-9a-z_]+", key) for key in MAKE_KEYS)
    assert len(MAKE_KEYS) == len(set(MAKE_EN.values()))  # no two makes share a key


@pytest.mark.nodb
def test_an_old_stored_event_without_the_added_field_reads_as_null():
    facts = dict(PARITY["cars"][0]["facts"])
    del facts["also_matches_fuel"]
    assert MatchFactsV1.model_validate(facts).also_matches_fuel is None


@pytest.mark.nodb
def test_vocabulary_is_the_frozen_adr_015_list():
    schema = MatchFactsV1.model_json_schema()
    assert [b.value for b in BodyType] == [
        "sedan",
        "hatchback",
        "station",
        "suv",
        "mpv",
        "coupe",
        "convertible",
        "pickup",
        "van",
        "other",
    ]
    defs = schema["$defs"]
    assert defs["Fuel"]["enum"] == [
        "petrol",
        "diesel",
        "electric",
        "hybrid_petrol",
        "hybrid_diesel",
        "lpg",
    ]
    assert defs["Gearbox"]["enum"] == ["automatic", "manual"]
    also = schema["properties"]["also_matches_fuel"]
    assert {"enum": ["petrol", "diesel"], "type": "string"} in also["anyOf"]
    assert also["default"] is None
