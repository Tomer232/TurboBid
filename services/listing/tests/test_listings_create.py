"""Creating and editing listings: L-1, L-2, L-3, L-8 (AC-6 to AC-9, AC-14, AC-27)."""

from __future__ import annotations

from listing.models import Listing, Vehicle
from listing.registry import car_card
from listing_testkit import create_listing, listing_body, make_live, sign_up, transition
from sqlalchemy import select, update


def test_ac6_create_requires_session(client, add_vehicle):
    """AC-6: POST /listings without a session returns 401."""
    add_vehicle()
    resp = client.post("/api/v1/listings", json=listing_body())
    assert resp.status_code == 401
    assert resp.json()["code"] == "not_authenticated"


def test_ac6_create_draft_with_registry_snapshot(client, add_vehicle, db):
    """AC-6 / L-1.a: 201 draft, car snapshot equal to the registry row."""
    add_vehicle("1234567")
    sign_up(client)
    resp = client.post("/api/v1/listings", json=listing_body("1234567"))
    assert resp.status_code == 201
    body = resp.json()
    assert body["status"] == "draft"
    assert body["ends_at"] is None
    expected = car_card(db, db.get(Vehicle, "1234567"))
    assert body["car"] == expected
    stored = db.get(Listing, body["id"])
    assert stored.car == expected
    assert (stored.car_make, stored.car_model, stored.car_year) == ("טויוטה יפן", "ZRE211L", 2019)
    assert stored.rank_key == 0


def test_ac6_client_cannot_set_car_fields(client, add_vehicle):
    """AC-6: a body that tries to set make, model or year is rejected as unknown field."""
    add_vehicle()
    sign_up(client)
    for field, value in (("make", "BMW"), ("model", "X5"), ("year", 2024), ("car", {})):
        resp = client.post("/api/v1/listings", json={**listing_body(), field: value})
        assert resp.status_code == 422
        body = resp.json()
        assert body["code"] == "validation_error"
        assert any(e["field"] == field for e in body["errors"])


def test_ac7_plate_formats_on_create(client, add_vehicle, db):
    """AC-7: dashed and spaced plates are accepted and stored as digits; bad ones 422."""
    add_vehicle("1234567")
    add_vehicle("12345678")
    sign_up(client)
    a = create_listing(client, "12-345-67")
    b = create_listing(client, "123 45 678")
    assert a["plate"] == "1234567"
    assert b["plate"] == "12345678"
    assert db.get(Listing, a["id"]).plate == "1234567"
    for bad in ("123456", "123456789", "12345A7", "12_345_67"):
        resp = client.post("/api/v1/listings", json=listing_body(bad))
        assert resp.status_code == 422, bad
        assert resp.json()["code"] == "invalid_plate"


def test_ac7_unknown_plate_returns_plate_not_found(client):
    """AC-7 / L-3.a: a valid plate not in registry.vehicles -> 422 plate_not_found."""
    sign_up(client)
    resp = client.post("/api/v1/listings", json=listing_body("7654321"))
    assert resp.status_code == 422
    assert resp.json()["code"] == "plate_not_found"


def test_ac8_reserve_below_start(client, add_vehicle):
    """AC-8: reserve_price below starting_price -> 422 reserve_below_start. Two cars, since
    a seller has one open listing per car (spec 024 SL-2)."""
    add_vehicle()
    add_vehicle("7654321")
    sign_up(client)
    resp = client.post(
        "/api/v1/listings", json=listing_body(starting_price=50000, reserve_price=49999)
    )
    assert resp.status_code == 422
    assert resp.json()["code"] == "reserve_below_start"
    ok = client.post(
        "/api/v1/listings", json=listing_body(starting_price=50000, reserve_price=50000)
    )
    assert ok.status_code == 201
    no_reserve = listing_body("7654321")
    del no_reserve["reserve_price"]
    assert client.post("/api/v1/listings", json=no_reserve).status_code == 201


def test_044_ac16_starting_price_bounds_on_create(client, add_vehicle):
    """044 AC-16 / SP-1, SP-2: a starting price from 500 to 5,000,000 on create."""
    add_vehicle()
    add_vehicle("7654321")
    sign_up(client)
    low = client.post("/api/v1/listings", json=listing_body(starting_price=499, reserve_price=None))
    assert low.status_code == 422
    assert low.json()["code"] == "starting_price_too_low"
    assert low.json()["minimum_starting_price"] == 500
    high = client.post(
        "/api/v1/listings", json=listing_body(starting_price=5_000_001, reserve_price=None)
    )
    assert high.status_code == 422
    assert high.json()["code"] == "starting_price_too_high"
    assert high.json()["maximum_starting_price"] == 5_000_000
    create_listing(client, starting_price=500, reserve_price=None)
    create_listing(client, "7654321", starting_price=5_000_000, reserve_price=None)


def test_044_ac16_starting_price_bounds_on_patch(client, add_vehicle):
    """044 AC-16 / SP-2: the same four cases on PATCH of a draft."""
    add_vehicle()
    sign_up(client)
    url = f"/api/v1/listings/{create_listing(client, reserve_price=None)['id']}"
    low = client.patch(url, json={"starting_price": 499})
    assert (low.status_code, low.json()["code"]) == (422, "starting_price_too_low")
    assert low.json()["minimum_starting_price"] == 500
    assert client.patch(url, json={"starting_price": 500}).status_code == 200
    high = client.patch(url, json={"starting_price": 5_000_001})
    assert (high.status_code, high.json()["code"]) == (422, "starting_price_too_high")
    assert high.json()["maximum_starting_price"] == 5_000_000
    assert client.patch(url, json={"starting_price": 5_000_000}).status_code == 200


def test_044_ac17_reserve_above_the_cap(client, add_vehicle):
    """044 AC-17 / SP-3: a reserve of 5,000,001 -> 422 reserve_price_too_high, on create
    and on PATCH."""
    add_vehicle()
    sign_up(client)
    created = client.post("/api/v1/listings", json=listing_body(reserve_price=5_000_001))
    assert created.status_code == 422
    assert created.json()["code"] == "reserve_price_too_high"
    assert created.json()["maximum_reserve_price"] == 5_000_000
    url = f"/api/v1/listings/{create_listing(client)['id']}"
    patched = client.patch(url, json={"reserve_price": 5_000_001})
    assert (patched.status_code, patched.json()["code"]) == (422, "reserve_price_too_high")
    assert client.patch(url, json={"reserve_price": 5_000_000}).status_code == 200


def test_044_sp6_stored_starting_price_is_not_rejudged(client, add_vehicle, engine):
    """044 SP-6: an edit that leaves an out-of-bounds stored starting price alone succeeds."""
    add_vehicle()
    sign_up(client)
    listing = create_listing(client, reserve_price=None)
    with engine.begin() as conn:
        conn.execute(update(Listing).where(Listing.id == listing["id"]).values(starting_price=100))
    resp = client.patch(f"/api/v1/listings/{listing['id']}", json={"mileage": 90000})
    assert resp.status_code == 200, resp.text


def test_l1a_field_rules(client, add_vehicle):
    """L-1.a, spec 021 LS-6: mileage 0-999,999, title 5-120 and description up to 5,000 in
    each language, price >= 1, durations. One car per duration, since a seller has one open
    listing per car (spec 024 SL-2)."""
    add_vehicle()
    sign_up(client)
    bad = [
        {"mileage": -1},
        {"mileage": 1_000_000},
        {"mileage": "100"},
        {"title": {"he": "abcd"}},
        {"title": {"he": "x" * 120, "en": "x" * 121}},
        {"description": {"en": "x" * 5001}},
        {"starting_price": 0, "reserve_price": None},
        {"starting_price": 1.5},
        {"duration": "2h"},
    ]
    for override in bad:
        resp = client.post("/api/v1/listings", json=listing_body(**override))
        assert resp.status_code == 422, override
        assert resp.json()["code"] == "validation_error"
    for number, duration in enumerate(("10m", "1h", "24h", "7d", "30d")):
        plate = f"765432{number}"
        add_vehicle(plate)
        created = create_listing(client, plate, duration=duration, mileage=0)
        assert created["duration"] == duration


def test_ac27_hebrew_text_round_trips_exactly(client, add_vehicle, db):
    """AC-27: Hebrew title and description are stored and returned character for character."""
    add_vehicle()
    sign_up(client)
    title = {"he": "טויוטה קורולה 2019 — יד ראשונה, שמורה!", "en": "Toyota Corolla 2019"}
    hebrew = "רכב שמור מאוד.\nטיפולים במוסך מורשה בלבד 🚗\n  רווחים בסוף  "
    created = create_listing(client, title=title, description={"he": hebrew})
    description = {"he": hebrew, "en": hebrew}  # spec 021 LS-6: copied into English
    assert created["title"] == title
    assert created["description"] == description
    stored = db.get(Listing, created["id"])
    assert (stored.title_he, stored.title_en) == (title["he"], title["en"])
    assert (stored.description_he, stored.description_en) == (hebrew, hebrew)
    fetched = client.get(f"/api/v1/listings/{created['id']}").json()
    assert fetched["title"] == title
    assert fetched["description"] == description


def test_ac9_non_seller_gets_403_on_patch(client, make_client, add_vehicle):
    """AC-9: a user who is not the seller gets 403 not_owner on PATCH."""
    add_vehicle()
    sign_up(client)
    listing = create_listing(client)
    other = make_client()
    sign_up(other)
    resp = other.patch(
        f"/api/v1/listings/{listing['id']}", json={"title": {"en": "Hijacked title"}}
    )
    assert resp.status_code == 403
    assert resp.json()["code"] == "not_owner"


def test_l8a_patch_draft_and_check_failed(client, add_vehicle):
    """L-8.a: PATCH works in draft and check_failed; plate cannot be patched."""
    add_vehicle()
    sign_up(client)
    listing = create_listing(client)
    resp = client.patch(
        f"/api/v1/listings/{listing['id']}",
        json={"title": {"he": "כותרת חדשה", "en": "New title here"}, "mileage": 90000},
    )
    assert resp.status_code == 200
    assert resp.json()["title"] == {"he": "כותרת חדשה", "en": "New title here"}
    assert resp.json()["mileage"] == 90000
    plate = client.patch(f"/api/v1/listings/{listing['id']}", json={"plate": "7654321"})
    assert plate.status_code == 422
    assert plate.json()["code"] == "validation_error"
    client.post(f"/api/v1/listings/{listing['id']}/submit")
    transition(client, listing["id"], "check_failed")
    again = client.patch(f"/api/v1/listings/{listing['id']}", json={"mileage": 91000})
    assert again.status_code == 200


def test_l8a_patch_reserve_rules(client, add_vehicle):
    """L-8.a / AC-8: PATCH keeps reserve >= start, and reserve can be removed with null."""
    add_vehicle()
    sign_up(client)
    listing = create_listing(client, starting_price=50000, reserve_price=60000)
    url = f"/api/v1/listings/{listing['id']}"
    resp = client.patch(url, json={"starting_price": 70000})
    assert resp.status_code == 422
    assert resp.json()["code"] == "reserve_below_start"
    removed = client.patch(url, json={"reserve_price": None})
    assert removed.status_code == 200
    assert removed.json()["reserve_price"] is None
    assert removed.json()["has_reserve"] is False
    null_title = client.patch(url, json={"title": None})
    assert null_title.status_code == 422


def test_ac14_patch_live_listing_returns_409(client, add_vehicle):
    """AC-14: PATCH on a live listing returns 409 listing_not_editable."""
    add_vehicle()
    sign_up(client)
    live = make_live(client)
    resp = client.patch(f"/api/v1/listings/{live['id']}", json={"title": {"en": "Changed title"}})
    assert resp.status_code == 409
    assert resp.json()["code"] == "listing_not_editable"


def test_patch_and_submit_unknown_listing_404(client):
    """404 listing_not_found for an id that does not exist."""
    sign_up(client)
    missing = "00000000-0000-0000-0000-000000000000"
    assert client.patch(f"/api/v1/listings/{missing}", json={}).json()["code"] == (
        "listing_not_found"
    )
    assert client.post(f"/api/v1/listings/{missing}/submit").status_code == 404


def test_l3a_draft_creation_records_status_event(client, add_vehicle, db):
    """L-5.a: creation is the [*] -> draft transition and is recorded."""
    from listing.models import ListingStatusEvent

    add_vehicle()
    sign_up(client)
    listing = create_listing(client)
    events = db.scalars(
        select(ListingStatusEvent).where(ListingStatusEvent.listing_id == listing["id"])
    ).all()
    assert [(e.from_status, e.to_status) for e in events] == [(None, "draft")]
