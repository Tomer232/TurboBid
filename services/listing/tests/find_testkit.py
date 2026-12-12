"""Helpers for the find me a car tests (spec 015b, 050.2). Made-up cars only.

`live_car` makes a live listing whose snapshot comes from a made-up registry row and model
spec row, so body type, gearbox and seats are read the way real listings get them, and
gives it the badge colours a test needs. `FakeFindAgent` stands in for agent-service's two
find calls at the HTTP boundary (NF-34).
"""

from __future__ import annotations

import json
import uuid
from datetime import UTC, datetime
from functools import partial
from typing import Any

import httpx
import pytest
from fastapi.testclient import TestClient
from listing.models import Badge, Listing, ModelSpec
from listing_testkit import make_live, sign_up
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
    mileage: int = 85_000,
    horsepower: int | None = None,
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
                    horsepower=horsepower,
                    body_type_he=merkav,
                    drive_technology_he=drive_technology_he,
                    safety={},
                    extra={} if seats is None else {"mispar_moshavim": seats},
                )
            )
            db.commit()
    listing_id = make_live(
        client, plate, starting_price=price, reserve_price=None, mileage=mileage
    )["id"]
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
        # Spec 050.2: each is left out of the reply while empty, as agent-service does.
        self.constraints: dict[str, Any] = {}
        self.preferences: dict[str, Any] = {}
        self.unsupported: list[dict[str, Any]] = []
        self.ambiguity: dict[str, Any] | None = None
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
            spec_050 = {
                "constraints": self.constraints,
                "preferences": self.preferences,
                "unsupported": self.unsupported,
                "ambiguity": self.ambiguity,
            }
            reply |= {name: value for name, value in spec_050.items() if value}
            return httpx.Response(self.filters_status, json=reply)
        assert request.url.path == LISTING_CARDS_PATH
        self.card_requests.append(body)
        hits = [
            {"listing_id": listing_id, "score": 0.5, "vector_rank": rank, "text_rank": None}
            for rank, listing_id in enumerate(self.card_order, start=1)
        ]
        return httpx.Response(self.cards_status, json={"results": hits})


# ---------- spec 050.2: one inventory in the registry's own spellings ----------

SUV = "פנאי-שטח"
HATCH = "הצ'בק"
SEDAN = "סדאן"
CABRIO = "קבריולט"

# name: (live_car arguments, registry owner count)
INVENTORY: dict[str, tuple[dict[str, Any], int]] = {
    "corolla": (
        dict(
            commercial_name="COROLLA",
            trim="SUN",
            year=2020,
            price=80_000,
            mileage=99_999,
            horsepower=122,
        ),
        1,
    ),
    "corolla_hybrid": (
        dict(
            commercial_name="COROLLA",
            trim="HYBRID",
            merkav=HATCH,
            fuel="hybrid_petrol",
            drive_technology_he="היברידי רגיל",
            price=80_001,
            mileage=100_000,
        ),
        2,
    ),
    "yaris": (
        dict(
            commercial_name="YARIS",
            trim="CITY",
            merkav=HATCH,
            gearbox="manual",
            year=2018,
            price=45_499,
            mileage=482,
        ),
        3,
    ),
    "mazda3": (
        dict(
            make_he="מאזדה",
            make_en="Mazda",
            commercial_name="3",
            trim="COMFORT",
            year=2021,
            price=45_500,
            mileage=483,
            horsepower=150,
        ),
        0,
    ),
    "mazda2": (
        dict(
            make_he="מאזדה",
            make_en="Mazda",
            commercial_name="2",
            trim="ACTIVE",
            merkav=HATCH,
            gearbox="manual",
            year=2017,
            price=30_000,
            mileage=120_001,
            horsepower=149,
        ),
        1,
    ),
    "peugeot_2008": (
        dict(
            make_he="פיג'ו",
            make_en="Peugeot",
            commercial_name="2008",
            trim="ALLURE",
            merkav=SUV,
            year=2021,
            price=42_500,
            mileage=120_000,
        ),
        2,
    ),
    "peugeot_208": (
        dict(
            make_he="פיג'ו",
            make_en="Peugeot",
            commercial_name="208",
            trim="ACTIVE",
            merkav=HATCH,
            year=2020,
            price=42_501,
        ),
        0,
    ),
    "niro_ev": (
        dict(
            make_he="קיה",
            make_en="Kia",
            commercial_name="NIRO EV",
            trim="EX",
            merkav=SUV,
            fuel="electric",
            year=2022,
            price=50_000,
        ),
        1,
    ),
    # A conflicting record: the fuel says electric, the drive says plug-in hybrid.
    "niro_phev": (
        dict(
            make_he="קיה",
            make_en="Kia",
            commercial_name="NIRO PHEV",
            trim="LX",
            merkav=SUV,
            fuel="electric",
            drive_technology_he="PLUG IN",
            year=2021,
            price=49_000,
        ),
        0,
    ),
    "sportage": (
        dict(
            make_he="קיה",
            make_en="Kia",
            commercial_name="SPORTAGE",
            trim="EX",
            merkav=SUV,
            fuel="diesel",
            seats="7",
            price=64_999,
            mileage=150_000,
        ),
        1,
    ),
    "xc60": (
        dict(
            make_he="וולוו",
            make_en="Volvo",
            commercial_name="XC60",
            trim="MOMENTUM",
            merkav=SUV,
            fuel="hybrid_diesel",
            drive_technology_he="היברידי רגיל",
            year=2020,
            price=60_000,
        ),
        0,
    ),
    "mx5": (
        dict(
            make_he="מאזדה",
            make_en="Mazda",
            commercial_name="MX 5",
            trim="S",
            merkav=CABRIO,
            gearbox="manual",
            seats="2",
            year=2022,
            price=120_000,
        ),
        0,
    ),
    "polo_gti": (
        dict(
            make_he="פולקסווגן",
            make_en="Volkswagen",
            commercial_name="POLO",
            trim="GTI",
            merkav=HATCH,
            gearbox="manual",
            year=2022,
            price=95_000,
        ),
        0,
    ),
    "polo": (
        dict(
            make_he="פולקסווגן",
            make_en="Volkswagen",
            commercial_name="POLO",
            trim="COMFORTLINE",
            merkav=HATCH,
            year=2020,
            price=60_000,
        ),
        0,
    ),
    "i20n": (
        dict(
            make_he="יונדאי",
            make_en="Hyundai",
            commercial_name="I20N",
            trim="PERFORMANCE",
            merkav=HATCH,
            gearbox="manual",
            year=2022,
            price=110_000,
        ),
        0,
    ),
    "q3_s_line": (
        dict(
            make_he="אאודי",
            make_en="Audi",
            commercial_name="Q3",
            trim="S LINE",
            merkav=SUV,
            year=2021,
            price=130_000,
        ),
        0,
    ),
    "xv": (
        dict(
            make_he="סובארו",
            make_en="Subaru",
            commercial_name="XV",
            trim="PREMIUM",
            merkav=SUV,
            price=70_000,
        ),
        0,
    ),
    # No model spec row: body type, gearbox, seats and horsepower are all unknown.
    "civic_no_spec": (
        dict(
            make_he="הונדה",
            make_en="Honda",
            commercial_name="CIVIC",
            trim="EX",
            with_spec=False,
            price=55_000,
        ),
        0,
    ),
}


@pytest.fixture
def inventory(client, engine, add_vehicle, clock, no_listing_limit) -> dict[str, str]:
    sign_up(client)
    car = partial(live_car, client, engine, add_vehicle)
    ids = {}
    for number, (name, (arguments, owner_count)) in enumerate(INVENTORY.items(), start=1):
        ids[name] = car(f"30000{number:02d}", **arguments)
        set_owner_count(engine, ids[name], owner_count)
    return ids


def set_owner_count(engine, listing_id: str, owner_count: int) -> None:
    with Session(engine) as db:
        listing = db.get(Listing, uuid.UUID(listing_id))
        listing.car = {**listing.car, "owner_count": owner_count}
        db.commit()
