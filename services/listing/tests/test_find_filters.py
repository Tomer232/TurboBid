"""The F-1 filters on the public list route and the body type map: spec 015 F-1 to F-3,
AC-1 and AC-2."""

from __future__ import annotations

import logging

import pytest
from find_testkit import live_car
from listing.models import BodyType
from listing.registry_body_types import BODY_TYPE_FROM_HE, body_type_of
from listing_testkit import sign_up
from registry_testkit import load


@pytest.fixture
def cars(client, engine, add_vehicle, no_listing_limit) -> dict[str, str]:
    """Eight live listings, each different on the filters, by a name for each."""
    sign_up(client)

    def car(plate: str, **details) -> str:
        return live_car(client, engine, add_vehicle, plate, **details)

    return {
        "sedan": car(
            "1000001",
            price=70_000,
            year=2019,
            badges={"seller": "green", "car": "green"},
        ),
        "hatchback": car(
            "1000002",
            price=40_000,
            year=2015,
            fuel="diesel",
            make_he="יונדאי קוריאה",
            make_en="Hyundai",
            merkav="הצ'בק",
            gearbox="manual",
            badges={"car": "red"},
        ),
        "suv": car(
            "1000003",
            price=120_000,
            year=2021,
            fuel="hybrid_petrol",
            make_he="קיה קוריאה",
            make_en="Kia",
            merkav="פנאי-שטח",
            seats="7",
            badges={"seller": "green", "car": "yellow"},
        ),
        "minivan_no_seats": car("1000004", price=90_000, year=2020, merkav="MPV", seats=None),
        "unknown_body": car(
            "1000005",
            price=150_000,
            year=2023,
            fuel="electric",
            make_he="טסלה ארהב",
            make_en="Tesla",
            merkav="צורה חדשה",
        ),
        "pickup": car(
            "1000006",
            price=110_000,
            year=2018,
            fuel="diesel",
            make_he="איסוזו יפן",
            make_en="Isuzu",
            merkav="תא כפול",
            gearbox="manual",
            badges={"car": "red"},
        ),
        "station": car(
            "1000007",
            price=30_000,
            year=2012,
            fuel="lpg",
            make_he="סקודה צ'כיה",
            make_en="Skoda",
            merkav="סטיישן",
            gearbox="manual",
        ),
        "no_spec": car(
            "1000008",
            price=45_000,
            year=2017,
            make_he="פיאט איטליה",
            make_en="Fiat",
            with_spec=False,
        ),
    }


def test_ac1_each_filter_keeps_exactly_the_matching_listings(client, cars):
    """AC-1 / F-1, F-3: every F-1 filter as a query parameter; lists repeat the parameter
    and mean "any of"; `min_seats` drops a car with no seat count; `no_red` and `green` read
    the stored badges."""

    def names(*params: tuple[str, str]) -> set[str]:
        resp = client.get("/api/v1/listings", params=[*params, ("page_size", "100")])
        assert resp.status_code == 200, resp.text
        found = {item["id"] for item in resp.json()["items"]}
        return {name for name, listing_id in cars.items() if listing_id in found}

    assert names() == set(cars)  # no filter: the list as before
    assert names(("max_price", "70000")) == {"sedan", "hatchback", "station", "no_spec"}
    assert names(("min_year", "2020")) == {"suv", "minivan_no_seats", "unknown_body"}
    assert names(("body_type", "sedan"), ("body_type", "suv")) == {"sedan", "suv"}
    assert names(("body_type", "other")) == {"unknown_body"}
    assert names(("body_type", "pickup")) == {"pickup"}
    assert names(("fuel", "diesel"), ("fuel", "electric")) == {
        "hatchback",
        "unknown_body",
        "pickup",
    }
    assert names(("gearbox", "manual")) == {"hatchback", "pickup", "station"}
    assert names(("min_seats", "7")) == {"suv"}
    assert names(("min_seats", "5")) == set(cars) - {"minivan_no_seats", "no_spec"}
    assert names(("make", "toyota")) == {"sedan", "minivan_no_seats"}
    assert names(("make", "קיה")) == {"suv"}
    assert names(("no_red", "true")) == set(cars) - {"hatchback", "pickup"}
    assert names(("no_red", "false")) == set(cars)
    assert names(("green", "car")) == {"sedan"}
    assert names(("green", "seller")) == {"sedan", "suv"}
    assert names(("fuel", "petrol"), ("gearbox", "automatic"), ("max_price", "100000")) == {
        "sedan",
        "minivan_no_seats",
    }


def test_f3_list_filters_reject_unknown_values(client):
    """F-3: a value outside F-1 is a validation error, as every other parameter."""
    for params in (
        {"body_type": "tank"},
        {"fuel": "coal"},
        {"gearbox": "cvt"},
        {"min_seats": "1"},
        {"min_seats": "10"},
        {"green": "price"},
        {"green": "identity"},
    ):
        resp = client.get("/api/v1/listings", params=params)
        assert resp.status_code == 422, params
        assert resp.json()["code"] == "validation_error"


@pytest.mark.parametrize("value", [0, 10])
def test_spec038_ac2_list_rejects_out_of_range_owner_limits(client, value: int) -> None:
    """OC-4: the REST query enforces the same bounds as the typed filter."""
    resp = client.get("/api/v1/listings", params={"max_owners": value})
    assert resp.status_code == 422
    assert resp.json()["code"] == "validation_error"


def test_ac2_merkav_values_map_to_body_types():
    """AC-2 / F-2: a value in the map gets its body type; an unknown one is `other`; a
    blank one is no body type."""
    assert body_type_of("סדאן") == BodyType.sedan
    assert body_type_of("פנאי-שטח") == BodyType.suv
    assert body_type_of("תא כפול") == BodyType.pickup
    assert body_type_of(" MPV ") == BodyType.mpv
    assert body_type_of("צורה חדשה") == BodyType.other
    assert body_type_of("") is None
    assert body_type_of(None) is None
    assert BodyType.other not in set(BODY_TYPE_FROM_HE.values())


def test_ac2_unknown_merkav_is_logged_once_per_load_with_its_count(engine, registry_files, caplog):
    """AC-2 / F-2: unknown values are logged once per load, with their counts, like G-7."""
    caplog.set_level(logging.WARNING, logger="listing.registry_load")

    def two_unknown(rows: list[dict[str, str]]) -> list[dict[str, str]]:
        sedan, other = rows[0], rows[1]
        return [
            sedan,
            {**other, "merkav": "צורה חדשה"},
            {**other, "degem_cd": "13", "merkav": "צורה חדשה"},
        ]

    registry_files.edit("model_specs", two_unknown)
    _run_id, status = load(engine, registry_files, ["model_specs"])

    assert status.value == "ok"
    lines = [
        record
        for record in caplog.records
        if record.getMessage() == "registry unmapped values"
        and getattr(record, "field", None) == "body_type"
    ]
    assert len(lines) == 1
    assert lines[0].values == {"צורה חדשה": 2}
    assert lines[0].dataset == "model_specs"
