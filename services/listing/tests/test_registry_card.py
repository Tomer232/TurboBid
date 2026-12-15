"""Lookup outcomes and the car card after a fixture load: spec 014 G-8 to G-10, L-3, L-14,
I-7, I-8, NF-5 (AC-2 to AC-4, AC-12 to AC-14, AC-20)."""

from __future__ import annotations

import logging
from datetime import UTC, date, datetime, timedelta

import pytest
from listing.registry import LookupOutcome, lookup_plate
from listing.registry_sources import SOURCES_BY_NAME
from listing_testkit import create_listing, listing_body, make_live, sign_up
from registry_testkit import (
    PLATE_CANCELLED,
    PLATE_INACTIVE,
    PLATE_INACTIVE_AND_CANCELLED,
    PLATE_INACTIVE_NO_MODEL,
    PLATE_MOTORCYCLE,
    PLATE_NEVER_TESTED,
    PLATE_NO_HISTORY,
    PLATE_NO_SPEC,
    PLATE_NOWHERE,
    PLATE_OK,
    PLATE_PERSONAL_IMPORT,
    PLATE_PUBLIC,
    PLATE_TRUCK,
    load,
)

OUTCOMES = [
    (PLATE_OK, "ok"),  # also on the cancelled list: vehicles wins (G-8.a)
    (PLATE_PERSONAL_IMPORT, "ok_personal_import"),
    (PLATE_MOTORCYCLE, "vehicle_class_not_supported"),
    (PLATE_TRUCK, "vehicle_class_not_supported"),
    (PLATE_PUBLIC, "vehicle_class_not_supported"),
    (PLATE_INACTIVE, "vehicle_inactive"),
    (PLATE_INACTIVE_NO_MODEL, "vehicle_inactive"),
    (PLATE_INACTIVE_AND_CANCELLED, "vehicle_inactive"),  # inactive is checked first
    (PLATE_CANCELLED, "vehicle_cancelled"),
    (PLATE_NOWHERE, "plate_not_found"),
]


def _today() -> date:
    return datetime.now(UTC).date()


# ---------- AC-2 ----------


def test_ac2_six_outcomes_lookup_table(loaded, db, client):
    """AC-2 / G-8.a: one fixture plate per outcome; a plate in both vehicles and
    plate_status (cancelled) returns ok. Checked through the function and the route."""
    for plate, outcome in OUTCOMES:
        assert lookup_plate(db, plate).outcome.value == outcome, plate
        body = client.get(f"/api/v1/registry/plates/{plate}").json()
        assert body["outcome"] == outcome, plate
        assert body["plate"] == plate
    assert {o for _, o in OUTCOMES} == {o.value for o in LookupOutcome}


def test_g9c_personal_import_card_is_plate_and_status(loaded, client):
    """G-9.c: for ok_personal_import the card has the plate and the status only."""
    body = client.get(f"/api/v1/registry/plates/{PLATE_PERSONAL_IMPORT}").json()
    assert body["car"] == {"plate": PLATE_PERSONAL_IMPORT, "status": "personal_import"}


def test_g8a_rejected_outcomes_have_no_card(loaded, client):
    for plate, outcome in OUTCOMES:
        if outcome not in {"ok", "ok_personal_import"}:
            assert client.get(f"/api/v1/registry/plates/{plate}").json()["car"] is None


# ---------- AC-3 ----------


def test_ac3_create_listing_by_outcome(loaded, client):
    """AC-3 / L-3.a: POST /listings succeeds for ok and ok_personal_import, and returns 422
    with the outcome as `code` for the other four."""
    sign_up(client)
    ok = create_listing(client, PLATE_OK)
    assert ok["car"]["make_en"] == "Toyota"
    personal = create_listing(client, PLATE_PERSONAL_IMPORT)
    assert personal["car"] == {"plate": PLATE_PERSONAL_IMPORT, "status": "personal_import"}
    assert personal["needs_odometer_photo"] is False
    for plate, outcome in OUTCOMES:
        if outcome in {"ok", "ok_personal_import"}:
            continue
        resp = client.post("/api/v1/listings", json=listing_body(plate))
        assert resp.status_code == 422, plate
        assert resp.headers["content-type"].startswith("application/problem+json")
        assert resp.json()["code"] == outcome


# ---------- AC-4 ----------


def test_ac4_never_tested_card_and_listing(loaded, client):
    """AC-4 / G-7.d, L-14.a: the never-tested car's card has needs_odometer_photo true and
    no 0 km anywhere; the listing response carries the flag too, and is not blocked."""
    card = client.get(f"/api/v1/registry/plates/{PLATE_NEVER_TESTED}").json()["car"]
    assert card["never_tested"] is True
    assert card["last_test_km"] is None
    assert card["needs_odometer_photo"] is True
    assert 0 not in [v for v in card.values() if isinstance(v, int) and not isinstance(v, bool)]
    sign_up(client)
    listing = create_listing(client, PLATE_NEVER_TESTED)
    assert listing["needs_odometer_photo"] is True
    assert listing["car"]["needs_odometer_photo"] is True
    assert client.post(f"/api/v1/listings/{listing['id']}/submit").status_code == 202
    tested = client.get(f"/api/v1/registry/plates/{PLATE_OK}").json()["car"]
    assert tested["needs_odometer_photo"] is False
    assert tested["last_test_km"] == 40000


# ---------- AC-12 ----------


def test_ac12_full_card(loaded, client):
    """AC-12 / G-9.a, I-7.a: owner periods oldest first and their count, open recalls with
    the campaign's fix, list price and spec highlights; enum codes beside Hebrew values."""
    body = client.get(f"/api/v1/registry/plates/{PLATE_OK}").json()
    assert body["outcome"] == "ok"
    car = body["car"]
    assert car["owners"] == [
        {"owner_type": "private", "owner_type_he": "פרטי", "start_month": "2019-04"},
        {"owner_type": "leasing", "owner_type_he": "החכר", "start_month": "2021-04"},
    ]
    assert car["owner_count"] == 2
    assert car["last_test_km"] == 40000 and car["never_tested"] is False
    assert car["original_use"] == "leasing" and car["original_use_he"] == "החכר"
    assert car["change_flags"] == {
        "structural_change": False,
        "lpg_added": False,
        "colour_changed": True,
        "tyre_changed": False,
    }
    assert [r["recall_id"] for r in car["recalls"]] == [9002, 9001]  # oldest opening first
    brake = car["recalls"][1]
    assert brake == {
        "recall_id": 9001,
        "recall_type": "safety_defect",
        "recall_type_he": "תקלה סידרתית בטיחותית",
        "category": "brakes",
        "category_he": "בלמים",
        "description_he": "תיאור בדוי של תקלה בבלמים",
        "opened_on": "2024-01-15",
        "fix_he": "החלפת רפידות בלם",
    }
    assert car["recalls"][0]["recall_type"] == "service_campaign"
    assert car["list_price"] == {"price_nis": 120000, "importer": 'יבואן בדוי בע"מ'}
    assert car["specs"] == {
        "horsepower": 132,
        "engine_cc": 1798,
        "gearbox": "automatic",
        "body_type_he": "סדאן",
        "airbags": 7,
        "safety_systems": ["abs", "stability_control"],
        "weight_kg": 1760,
        "drive_technology_he": "הנעה רגילה",
        "drive_technology": "conventional",
        # 065E: the fixture's spec sheet has no roof window or drive column.
        "sunroof": None,
        "drivetrain": None,
    }
    assert car["missing_joins"] == []
    assert car["has_registry_history"] is True
    assert car["make_en"] == "Toyota" and car["make_he"] == "טויוטה יפן"
    assert car["tyre_front"] == "205/55R16" and car["engine_model"] == "2ZR"
    assert car["data_date"] == _today().isoformat()
    assert car["stale"] is False


@pytest.mark.parametrize(
    ("raw", "expected", "unmapped"),
    [
        ("הנעה רגילה", "conventional", False),
        ("היברידי רגיל", "hybrid", False),
        ("PLUG IN", "plug_in_hybrid", False),
        ("רכב חשמלי", None, False),
        ("ערך לא מוכר", None, True),
    ],
)
def test_spec036_ac1_drive_mapping_and_load_log(
    engine, registry_files, client, tmp_path, caplog, raw: str, expected: str | None, unmapped: bool
) -> None:
    """HD-1, I-7: two rows with the same unrecognized value still log only once."""
    (resource_id,) = SOURCES_BY_NAME["model_specs"].resource_ids
    fixture = registry_files.files[resource_id].read_text(encoding="utf-8")
    specs_file = tmp_path / "drive-technology.csv"
    specs_file.write_text(fixture.replace("הנעה רגילה", raw), encoding="utf-8")
    registry_files.files[resource_id] = specs_file

    with caplog.at_level(logging.WARNING, logger="listing.registry_load"):
        _, status = load(engine, registry_files)
    assert status.value == "ok"
    specs = client.get(f"/api/v1/registry/plates/{PLATE_OK}").json()["car"]["specs"]
    assert specs["drive_technology_he"] == raw
    assert specs["drive_technology"] == expected
    warnings = [r for r in caplog.records if getattr(r, "field", None) == "drive_technology"]
    if unmapped:
        [warning] = warnings
        assert warning.values == {raw: 2}
    else:
        assert warnings == []


def test_ac12_missing_spec_join_is_named(loaded, client):
    """AC-12 / G-9.b: no matching spec or price row: those parts null, the joins named,
    the lookup still ok. An open recall whose campaign is missing has a null fix."""
    body = client.get(f"/api/v1/registry/plates/{PLATE_NO_SPEC}").json()
    assert body["outcome"] == "ok"
    car = body["car"]
    assert car["specs"] is None
    assert car["list_price"] is None
    assert car["missing_joins"] == ["model_specs", "list_prices"]
    assert car["recalls"][0]["recall_id"] == 9003 and car["recalls"][0]["fix_he"] is None


def test_g1a_unmapped_spec_columns_kept_as_json(loaded, engine):
    """G-1.a: spec-sheet columns not mapped to a column are kept in one JSON column."""
    from sqlalchemy import text

    with engine.connect() as conn:
        extra = conn.execute(
            text("SELECT extra FROM registry.model_specs WHERE make_code = '413'")
        ).scalar_one()
    assert extra["mispar_dlatot"] == "4"
    assert extra["kinuy_mishari"] == "COROLLA"
    assert "koah_sus" not in extra


# ---------- AC-13 ----------


def test_ac13_no_history_car(loaded, client):
    """AC-13 / G-10.a: no mileage and no ownership rows -> has_registry_history false,
    outcome ok, and not an error."""
    body = client.get(f"/api/v1/registry/plates/{PLATE_NO_HISTORY}").json()
    assert body["outcome"] == "ok"
    car = body["car"]
    assert car["has_registry_history"] is False
    assert car["owners"] == [] and car["owner_count"] == 0
    assert car["last_test_km"] is None and car["never_tested"] is False
    assert car["change_flags"] is None
    assert car["specs"]["gearbox"] == "manual"  # the Fiat's spec row joins on the four keys
    assert car["list_price"]["price_nis"] == 65000


# ---------- AC-14 ----------


def test_ac14_card_stale_after_three_days(engine, registry_files, client):
    """AC-14 / NF-5.a, G-5.a: with data_date four days back, the card shows stale: true and
    the oldest data_date of the datasets it used."""
    four_days = _today() - timedelta(days=4)
    load(engine, registry_files, today=four_days)
    car = client.get(f"/api/v1/registry/plates/{PLATE_OK}").json()["car"]
    assert car["stale"] is True
    assert car["data_date"] == four_days.isoformat()
    load(engine, registry_files, ["vehicles", "mileage"])  # the others stay four days old
    car = client.get(f"/api/v1/registry/plates/{PLATE_OK}").json()["car"]
    assert car["data_date"] == four_days.isoformat()  # oldest of the datasets it used
    assert car["stale"] is True


# ---------- AC-20 (filter side) ----------


def test_ac20_listing_filter_by_english_make(loaded, client):
    """AC-20 / I-8.a, L-10.a: filtering listings by the English make name finds the car;
    an English model (commercial) name no longer matches on `make`; `model` still does."""
    sign_up(client)
    live = make_live(client, PLATE_OK)
    found = client.get("/api/v1/listings", params={"make": "toyota"}).json()
    assert [i["id"] for i in found["items"]] == [live["id"]]
    assert client.get("/api/v1/listings", params={"make": "טויוטה"}).json()["total"] == 1
    assert client.get("/api/v1/listings", params={"make": "COROLLA"}).json()["total"] == 0
    assert client.get("/api/v1/listings", params={"model": "COROLLA"}).json()["total"] == 1
