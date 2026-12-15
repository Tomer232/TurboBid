"""065E: the evidence the seller's draft card and its listing text use.

The registry card's spec sheet gains the model catalog's roof window and drive, read under
ADR 016 (exact model key, fresh load, normalized, unknown stays null). The listing text
route passes a seller's bounded rewrite request to agent-service with this plate's own facts.
Made-up cars only.
"""

from __future__ import annotations

import json
from datetime import date, timedelta
from typing import Any

import httpx
import pytest
from listing.agent_client import AgentClient
from listing.freshness import today_utc
from listing.models import Dataset, ModelSpec
from listing_testkit import sign_up
from sqlalchemy.orm import Session

PLATE = "1234567"
GENERATED = {
    "title": {"he": "טויוטה קורולה 2019, יד ראשונה", "en": "Toyota Corolla 2019, one owner"},
    "description": {
        "he": "קורולה בשיא שלה עם תיבה אוטומטית.",
        "en": "A Corolla in its prime with an automatic gearbox.",
    },
}


def add_spec(engine, catalog_date: date | None = None, model_type: str = "P", **extra: str) -> None:
    """The spec row of vehicle_row's model, and the catalog load's date."""
    with Session(engine) as session:
        session.merge(
            Dataset(
                name="model_specs", resource_id="made-up", data_date=catalog_date or today_utc()
            )
        )
        session.add(
            ModelSpec(
                make_code="413",
                model_code="1092",
                year=2019,
                model_type=model_type,
                horsepower=190,
                gearbox="automatic",
                safety={"adaptive_cruise_control": True, "blind_spot_detection": True},
                extra=extra,
            )
        )
        session.commit()


def looked_up_specs(client) -> dict[str, Any]:
    resp = client.get(f"/api/v1/registry/plates/{PLATE}")
    assert resp.status_code == 200, resp.text
    return resp.json()["car"]["specs"]


def test_065e_the_card_shows_the_catalog_roof_window_and_four_wheel_drive(
    client, add_vehicle, engine
):
    add_vehicle(PLATE)
    add_spec(engine, halon_bagg_ind="1", hanaa_nm=" 4x4 ")

    specs = looked_up_specs(client)

    assert specs["horsepower"] == 190
    assert specs["sunroof"] is True
    assert specs["drivetrain"] == "four_wheel"
    assert specs["safety_systems"] == ["adaptive_cruise_control", "blind_spot_detection"]


@pytest.mark.parametrize(
    ("extra", "sunroof", "drivetrain"),
    [
        ({"halon_bagg_ind": "0", "hanaa_nm": "4X2"}, False, "two_wheel"),
        ({}, None, None),
        ({"halon_bagg_ind": "yes", "hanaa_nm": "AWD-PLUS"}, None, None),
        ({"halon_bagg_ind": "לא ידוע", "hanaa_nm": ""}, None, None),
    ],
)
def test_065e_an_unknown_or_unreadable_catalog_value_stays_null(
    client, add_vehicle, engine, extra, sunroof, drivetrain
):
    add_vehicle(PLATE)
    add_spec(engine, **extra)

    specs = looked_up_specs(client)

    assert (specs["sunroof"], specs["drivetrain"]) == (sunroof, drivetrain)


def test_065e_a_stale_catalog_load_says_nothing_about_the_model(client, add_vehicle, engine):
    add_vehicle(PLATE)
    add_spec(engine, today_utc() - timedelta(days=30), halon_bagg_ind="1", hanaa_nm="4X4")

    specs = looked_up_specs(client)

    assert (specs["sunroof"], specs["drivetrain"]) == (None, None)
    assert specs["horsepower"] == 190


def test_065e_a_card_without_a_full_model_key_gets_no_catalog_value(client, add_vehicle, engine):
    add_vehicle(PLATE, model_type=None)
    add_spec(engine, model_type="", halon_bagg_ind="1", hanaa_nm="4X4")

    specs = looked_up_specs(client)

    assert (specs["sunroof"], specs["drivetrain"]) == (None, None)


class RecordingAgent:
    def __init__(self) -> None:
        self.requests: list[dict[str, Any]] = []

    def __call__(self, request: httpx.Request) -> httpx.Response:
        self.requests.append(json.loads(request.content))
        return httpx.Response(200, json=GENERATED)


@pytest.fixture
def agent(app):
    fake = RecordingAgent()
    original = app.state.agent_client
    app.state.agent_client = AgentClient(
        "http://agent.test", 25, transport=httpx.MockTransport(fake)
    )
    yield fake
    app.state.agent_client = original


def edit(instruction: str = "תדגיש את מערכות הבטיחות") -> dict[str, Any]:
    return {"instruction": instruction, "current": GENERATED}


def test_e1_a_rewrite_request_reaches_agent_service_with_this_plates_facts(
    client, add_vehicle, engine, agent
):
    add_vehicle(PLATE)
    add_spec(engine, halon_bagg_ind="1", hanaa_nm="4X4")
    sign_up(client)

    resp = client.post(
        "/api/v1/listings/text", json={"plate": PLATE, "mileage": 81_000, "edit": edit()}
    )

    assert resp.status_code == 200, resp.text
    [sent] = agent.requests
    assert sent["edit"] == edit()
    assert sent["car"]["commercial_name"] == "COROLLA"
    assert sent["car"]["specs"]["drivetrain"] == "four_wheel"
    assert sent["mileage"] == 81_000


def test_e1_without_an_edit_agent_service_gets_the_same_request_as_before(
    client, add_vehicle, agent
):
    add_vehicle(PLATE)
    sign_up(client)

    client.post("/api/v1/listings/text", json={"plate": PLATE, "mileage": 81_000})

    [sent] = agent.requests
    assert set(sent) == {"car", "mileage", "today"}


@pytest.mark.parametrize(
    "bad_edit",
    [
        {"instruction": "", "current": GENERATED},
        {"instruction": "x" * 301, "current": GENERATED},
        {"instruction": "ok"},
        {"instruction": "ok", "current": GENERATED, "starting_price": 42_000},
        {
            "instruction": "ok",
            "current": {"title": {"he": "x" * 121, "en": "x"}, "description": GENERATED["title"]},
        },
    ],
)
def test_e1_an_edit_outside_its_bounds_is_refused_before_the_model(
    client, add_vehicle, agent, bad_edit
):
    add_vehicle(PLATE)
    sign_up(client)

    resp = client.post(
        "/api/v1/listings/text", json={"plate": PLATE, "mileage": 81_000, "edit": bad_edit}
    )

    assert resp.status_code == 422
    assert agent.requests == []
