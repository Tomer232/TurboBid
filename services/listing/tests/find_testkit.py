"""Helpers for the find me a car tests (spec 015b). Made-up cars only.

`live_car` makes a live listing whose snapshot comes from a made-up registry row and model
spec row, so body type, gearbox and seats are read the way real listings get them, and
gives it the badge colours a test needs. `FakeFindAgent` stands in for agent-service's two
find calls at the HTTP boundary (NF-34).
"""

from __future__ import annotations

import json
from datetime import UTC, datetime
from typing import Any

import httpx
from fastapi.testclient import TestClient
from listing.models import Badge, ModelSpec
from listing_testkit import make_live
from sqlalchemy import Engine
from sqlalchemy.orm import Session

FIND_FILTERS_PATH = "/internal/v1/find/filters"
LISTING_CARDS_PATH = "/internal/v1/retrieval/listing-cards"

# One green reason per badge, as the badge catalogue words them.
GREEN_REASONS = {
    "seller": "seller.complete",
    "car": "car.clean",
}


def live_car(
    client: TestClient,
    engine: Engine,
    add_vehicle,
    plate: str,
    *,
    price: int = 50_000,
    year: int = 2019,
    fuel: str = "petrol",
    make_he: str = "טויוטה יפן",
    make_en: str | None = "Toyota",
    commercial_name: str = "COROLLA",
    trim: str = "SUN",
    merkav: str | None = "סדאן",
    gearbox: str | None = "automatic",
    drive_technology_he: str | None = None,
    seats: str | None = "5",
    with_spec: bool = True,
    badges: dict[str, str] | None = None,
) -> str:
    """A live listing of a made-up car; returns its id. Without `with_spec` the car has no
    model spec row, so no body type, gearbox or seat count."""
    model_code = f"M{plate}"
    add_vehicle(
        plate,
        model_code=model_code,
        year=year,
        fuel=fuel,
        make_he=make_he,
        make_en=make_en,
        commercial_name=commercial_name,
        trim=trim,
    )
    if with_spec:
        with Session(engine) as db:
            db.add(
                ModelSpec(
                    make_code="413",
                    model_code=model_code,
                    year=year,
                    model_type="P",
                    gearbox=gearbox,
                    body_type_he=merkav,
                    drive_technology_he=drive_technology_he,
                    safety={},
                    extra={} if seats is None else {"mispar_moshavim": seats},
                )
            )
            db.commit()
    listing_id = make_live(client, plate, starting_price=price, reserve_price=None)["id"]
    set_badges(engine, listing_id, badges or {})
    return listing_id


def set_badges(engine: Engine, listing_id: str, colours: dict[str, str]) -> None:
    with Session(engine) as db:
        for badge, colour in colours.items():
            db.add(
                Badge(
                    listing_id=listing_id,
                    badge=badge,
                    colour=colour,
                    reasons=[
                        {
                            "rule_id": GREEN_REASONS[badge],
                            "level": "colour",
                            "params": {},
                            "fact_ids": [],
                        }
                    ],
                    coverage={"present": 1, "possible": 1, "missing": []},
                    nudges=[],
                    evaluated_at=datetime.now(UTC),
                )
            )
        db.commit()


class FakeFindAgent:
    """agent-service's find filters and card ranking: records each request body and answers
    with the chosen status and body."""

    def __init__(self) -> None:
        self.filter_requests: list[dict[str, Any]] = []
        self.card_requests: list[dict[str, Any]] = []
        self.filters_status = 200
        self.filters: dict[str, Any] = {}
        self.query = ""
        self.language = "en"
        self.intent: str | None = None  # spec 024 SA-1; left out of the reply when None
        self.cards_status = 200
        self.card_order: list[str] = []

    def __call__(self, request: httpx.Request) -> httpx.Response:
        body = json.loads(request.content)
        if request.url.path == FIND_FILTERS_PATH:
            self.filter_requests.append(body)
            reply = {
                "filters": self.filters,
                "query": self.query,
                "language": self.language,
                "dropped": [],
            }
            if self.intent is not None:
                reply["intent"] = self.intent
            return httpx.Response(self.filters_status, json=reply)
        assert request.url.path == LISTING_CARDS_PATH
        self.card_requests.append(body)
        hits = [
            {"listing_id": listing_id, "score": 0.5, "vector_rank": rank, "text_rank": None}
            for rank, listing_id in enumerate(self.card_order, start=1)
        ]
        return httpx.Response(self.cards_status, json={"results": hits})
