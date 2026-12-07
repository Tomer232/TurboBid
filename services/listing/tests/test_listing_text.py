"""The generated listing text, the listing-service part: spec 021 LS-1 to LS-4, LS-8,
AC-8 to AC-12.

agent-service is mocked at the HTTP boundary (NF-34): `FakeTextAgent` plays
`POST /internal/v1/listing-texts`. Postgres is real.
"""

from __future__ import annotations

import json
from collections.abc import Iterator
from datetime import UTC, date, datetime, timedelta
from typing import Any

import httpx
import pytest
from listing.agent_client import LISTING_TEXT_TIMEOUT_SECONDS, AgentClient
from listing.models import ListingTextRequest, Mileage, Ownership, PlateStatusRow
from listing_testkit import sign_up
from sqlalchemy import func, select
from sqlalchemy.orm import Session

LISTING_TEXTS_PATH = "/internal/v1/listing-texts"
PLATE = "1234567"
# 22:30 UTC is already the next day in Israel (UTC+2 in December).
NOW = datetime(2026, 12, 7, 22, 30, tzinfo=UTC)
REGISTRY_KM = 111_895
GENERATED = {
    "title": {"he": "קיה נירו EX 2018, יד ראשונה", "en": "Kia Niro EX 2018, one private owner"},
    "description": {
        "he": "קרוסאובר היברידי במיטבו, עם בעלות פרטית אחת.",
        "en": "A hybrid crossover in its prime, with one private owner.",
    },
}


class FakeTextAgent:
    """agent-service's listing text route: records each request and answers with the
    chosen status and body, or raises the chosen transport error."""

    def __init__(self) -> None:
        self.requests: list[dict[str, Any]] = []
        self.timeouts: list[dict[str, Any]] = []
        self.status = 200
        self.error: httpx.HTTPError | None = None

    def __call__(self, request: httpx.Request) -> httpx.Response:
        assert request.url.path == LISTING_TEXTS_PATH
        self.requests.append(json.loads(request.content))
        self.timeouts.append(request.extensions["timeout"])
        if self.error is not None:
            raise self.error
        body = GENERATED if self.status == 200 else {"code": "listing_text_invalid"}
        return httpx.Response(self.status, json=body)


@pytest.fixture
def agent(app) -> Iterator[FakeTextAgent]:
    fake = FakeTextAgent()
    original = app.state.agent_client
    app.state.agent_client = AgentClient(
        "http://agent.test", 25, transport=httpx.MockTransport(fake)
    )
    yield fake
    app.state.agent_client = original


@pytest.fixture(autouse=True)
def _fixed_clock(clock):
    clock.set(NOW)
    return clock


@pytest.fixture
def tested_car(add_vehicle, engine) -> None:
    """A made-up car with a registry reading at its last test and one private owner."""
    add_vehicle(PLATE)
    with Session(engine) as session:
        session.add(
            Mileage(
                plate=PLATE,
                last_test_km=REGISTRY_KM,
                never_tested=False,
                first_registered=date(2019, 4, 1),
                structural_change=False,
                lpg_added=False,
                colour_changed=False,
                tyre_changed=False,
            )
        )
        session.add(Ownership(plate=PLATE, start_month="2019-04", owner_type="private"))
        session.commit()


def write_text(client, plate: str = PLATE, mileage: int = 118_000):
    return client.post("/api/v1/listings/text", json={"plate": plate, "mileage": mileage})


def stored_request_count(db) -> int:
    return db.scalar(select(func.count()).select_from(ListingTextRequest))


# ---------- AC-8, AC-9: who may ask and what the model gets ----------


def test_ac8_without_a_session_is_401(client, tested_car, agent):
    resp = write_text(client)
    assert resp.status_code == 401
    assert resp.json()["code"] == "not_authenticated"
    assert agent.requests == []


def test_ac8_a_bad_plate_is_invalid_plate(client, tested_car, agent):
    sign_up(client)
    resp = write_text(client, plate="12-34")
    assert resp.status_code == 422
    assert resp.json()["code"] == "invalid_plate"
    assert agent.requests == []


@pytest.mark.parametrize(
    ("status", "code"),
    [("motorcycle", "vehicle_class_not_supported"), ("cancelled", "vehicle_cancelled")],
)
def test_ac8_a_plate_that_cannot_be_listed_gets_its_outcome(client, engine, agent, status, code):
    with Session(engine) as session:
        session.add(PlateStatusRow(plate="7654321", status=status))
        session.commit()
    sign_up(client)
    resp = write_text(client, plate="7654321")
    assert resp.status_code == 422
    assert resp.json()["code"] == code
    unknown = write_text(client, plate="7654320")
    assert unknown.json()["code"] == "plate_not_found"
    assert agent.requests == []


def test_ac9_the_model_gets_the_card_without_plate_vin_and_owners(client, tested_car, agent):
    """AC-9 / LS-1: the lookup's car card minus plate, VIN and owners, the mileage, and
    today's date in Israel time. The generated text is returned as agent-service wrote it."""
    sign_up(client)
    lookup = client.get(f"/api/v1/registry/plates/{PLATE}").json()["car"]

    resp = write_text(client, mileage=118_000)

    assert resp.status_code == 200, resp.text
    assert resp.json() == GENERATED
    [sent] = agent.requests
    assert set(sent) == {"car", "mileage", "today"}
    assert {"plate", "vin", "owners"}.isdisjoint(sent["car"])
    expected_car = {k: v for k, v in lookup.items() if k not in {"plate", "vin", "owners"}}
    assert sent["car"] == expected_car
    assert sent["car"]["make_en"] == "Toyota"
    assert sent["mileage"] == 118_000
    assert sent["today"] == "2026-12-08"
    assert "TESTVIN" not in json.dumps(sent)


# ---------- AC-10: the hourly limit ----------


def test_ac10_the_21st_request_in_an_hour_is_429(client, make_client, tested_car, agent, clock, db):
    sign_up(client)
    for _ in range(20):
        assert write_text(client).status_code == 200
    clock.advance(timedelta(minutes=10))

    refused = write_text(client)

    assert refused.status_code == 429
    assert refused.json()["code"] == "rate_limited"
    assert 0 < int(refused.headers["Retry-After"]) <= 50 * 60
    other = make_client()
    sign_up(other)
    assert write_text(other).status_code == 200  # counted per user
    clock.advance(timedelta(minutes=51))
    assert write_text(client).status_code == 200
    assert len(agent.requests) == 22
    assert stored_request_count(db) == 22  # a refused request is not stored


# ---------- AC-11: agent-service fails ----------


@pytest.mark.parametrize(
    "failure",
    [
        {"status": 502},
        {"status": 503},
        {"error": httpx.ReadTimeout("no answer")},
        {"error": httpx.ConnectError("refused")},
    ],
    ids=["502", "503", "timeout", "no_connection"],
)
def test_ac11_agent_failure_is_text_unavailable(client, tested_car, agent, failure):
    sign_up(client)
    agent.status = failure.get("status", 200)
    agent.error = failure.get("error")
    resp = write_text(client)
    assert resp.status_code == 503
    assert resp.json()["code"] == "text_unavailable"


def test_ls4_agent_service_is_given_20_seconds(client, tested_car, agent):
    sign_up(client)
    assert write_text(client).status_code == 200
    assert LISTING_TEXT_TIMEOUT_SECONDS == 20
    assert agent.timeouts[0]["read"] == 20


def test_ls4_the_route_saves_no_listing(client, tested_car, agent, db):
    sign_up(client)
    assert write_text(client).status_code == 200
    assert client.get("/api/v1/users/me/listings").json()["total"] == 0


# ---------- AC-12: the mileage on the text route ----------


def test_ac12_mileage_below_the_registry_is_refused_before_the_model(client, tested_car, agent):
    sign_up(client)
    resp = write_text(client, mileage=REGISTRY_KM - 1)
    assert resp.status_code == 422
    body = resp.json()
    assert body["code"] == "mileage_below_registry"
    assert body["last_test_km"] == REGISTRY_KM
    assert body["last_test_date"] == "2025-05-10"
    assert agent.requests == []
    assert write_text(client, mileage=REGISTRY_KM).status_code == 200


def test_ac12_without_a_registry_reading_any_mileage_is_accepted(client, add_vehicle, agent):
    add_vehicle(PLATE)
    sign_up(client)
    assert write_text(client, mileage=0).status_code == 200
    assert agent.requests[0]["mileage"] == 0
