"""Plate lookup, first slice: G-8, G-9, L-2, I-7 (AC-7)."""

from __future__ import annotations

import pytest
from listing.models import Fuel, OwnerType
from listing.registry import (
    LookupOutcome,
    fuel_from_he,
    lookup_plate,
    normalize_plate,
    owner_type_from_he,
)


def test_g8b_outcome_enum_lists_all_six_codes():
    """G-8.b: the outcome enum already lists all six G-8 codes."""
    assert {o.value for o in LookupOutcome} == {
        "ok",
        "ok_personal_import",
        "vehicle_class_not_supported",
        "vehicle_inactive",
        "vehicle_cancelled",
        "plate_not_found",
    }


@pytest.mark.nodb
@pytest.mark.parametrize(
    ("raw", "expected"),
    [
        ("1234567", "1234567"),
        ("12345678", "12345678"),
        ("12-345-67", "1234567"),
        ("123 45 678", "12345678"),
        ("123456", None),
        ("123456789", None),
        ("12345A7", None),
        ("", None),
        ("١٢٣٤٥٦٧", None),  # non-ASCII digits are not plate digits
    ],
)
def test_ac7_normalize_plate_table(raw, expected):
    """AC-7 / L-2.a: 7 or 8 digits after removing dashes and spaces."""
    assert normalize_plate(raw) == expected


def test_ac7_lookup_found_and_not_found(add_vehicle, db):
    """G-8.b: two outcomes in this spec, ok with the car or plate_not_found."""
    add_vehicle("1234567")
    found = lookup_plate(db, "1234567")
    assert found.outcome is LookupOutcome.ok
    assert found.car["make_he"] == "טויוטה יפן"
    missing = lookup_plate(db, "7654321")
    assert missing.outcome is LookupOutcome.plate_not_found
    assert missing.car is None


def test_g9a_plate_route_returns_car_card(client, add_vehicle):
    """G-9.a / I-7: card fields as stored (Hebrew) with enum codes beside them."""
    row = add_vehicle("12345678")
    resp = client.get("/api/v1/registry/plates/123-45-678")
    assert resp.status_code == 200
    body = resp.json()
    assert body["outcome"] == "ok"
    assert body["plate"] == "12345678"
    car = body["car"]
    for field in ("make_he", "model_he", "trim", "year", "colour_he", "vin", "first_registration"):
        assert car[field] == row[field]
    assert car["fuel"] == "petrol" and car["fuel_he"] == "בנזין"
    assert car["owner_type"] == "private" and car["owner_type_he"] == "פרטי"
    assert car["last_test_date"] == "2025-05-10"
    assert car["test_valid_until"] == "2026-05-09"
    assert car["data_date"] == "2026-12-01"


def test_ac7_plate_route_not_found_and_invalid(client):
    """AC-7: unknown valid plate -> outcome plate_not_found; malformed -> 422 invalid_plate."""
    resp = client.get("/api/v1/registry/plates/7654321")
    assert resp.status_code == 200
    assert resp.json() == {
        "outcome": "plate_not_found",
        "plate": "7654321",
        "car": None,
        "model_stats": None,  # spec 060 RI-4: a lookup with no car has no comparison
    }
    for bad in ("123456", "123456789", "12345X7"):
        r = client.get(f"/api/v1/registry/plates/{bad}")
        assert r.status_code == 422
        assert r.json()["code"] == "invalid_plate"


@pytest.mark.nodb
def test_i7_enum_mappings_from_data_notes():
    """I-7: Hebrew values map to the enums in docs/data/israel-vehicle-data.md."""
    assert fuel_from_he("בנזין") is Fuel.petrol
    assert fuel_from_he("דיזל") is Fuel.diesel
    assert fuel_from_he("חשמל") is Fuel.electric
    assert fuel_from_he("חשמל/בנזין") is Fuel.hybrid_petrol
    assert fuel_from_he("חשמל/דיזל") is Fuel.hybrid_diesel
    assert fuel_from_he("unknown") is None
    assert owner_type_from_he("פרטי") is OwnerType.private
    assert owner_type_from_he("ליסינג") is OwnerType.leasing
    assert owner_type_from_he("החכר") is OwnerType.leasing
    assert owner_type_from_he("חברה") is OwnerType.company
    assert owner_type_from_he("סוחר") is OwnerType.dealer
    assert owner_type_from_he("השכרה") is OwnerType.rental
