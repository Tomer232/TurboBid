"""059F: private seller drafts before a listing exists (PD-1 to PD-4, F1 and F3 to F5).

Postgres is real. Every request goes through the HTTP boundary with real session cookies.
"""

from __future__ import annotations

import json
import logging
import statistics
import time
from collections.abc import Iterator
from dataclasses import replace
from datetime import timedelta
from pathlib import Path

import pytest
from comparison_testkit import add_mileage
from draft_testkit import (
    DRAFTS,
    change,
    changed,
    convert,
    new_id,
    remove,
    start,
    started,
)
from listing.db import make_sessionmaker
from listing.expired_rows import forget_all_expired
from listing.models import Listing, SellerDraft, SellerDraftOperation
from listing.schemas import ListingDestinationOut, SellDraftOut, SellDraftPage
from listing_testkit import create_listing, listing_body, sign_up
from pydantic import TypeAdapter
from sqlalchemy import func, select

PLATE = "1234567"
FIXTURES = Path(__file__).resolve().parent / "fixtures" / "seller_drafts"


@pytest.fixture
def drafts_on(app) -> Iterator[None]:
    original = app.state.settings
    app.state.settings = replace(original, seller_drafts_enabled=True)
    yield
    app.state.settings = original


@pytest.fixture
def car(add_vehicle, engine) -> str:
    add_vehicle(PLATE)
    add_mileage(engine, PLATE, 60_000)
    return PLATE


def count(db, model) -> int:
    db.expire_all()
    return db.scalar(select(func.count()).select_from(model))


def sign_in(client, email: str) -> None:
    resp = client.post(
        "/api/v1/sessions", json={"email": email, "password": "correct horse battery"}
    )
    assert resp.status_code == 200, resp.text


# ---------- F1: start, resume, ownership and privacy ----------


def test_f1_lookup_alone_writes_no_draft(client, drafts_on, car, db):
    """F1 / PD-2: a public plate lookup, even signed in, never starts a draft."""
    assert client.get(f"/api/v1/registry/plates/{car}").status_code == 200
    sign_up(client)
    assert client.get(f"/api/v1/registry/plates/{car}").status_code == 200
    assert count(db, SellerDraft) == 0


def test_f1_a_guest_cannot_start_or_read(client, drafts_on, car, db):
    """F1, PD-3: 401 without a session, and nothing is written."""
    assert start(client, car).status_code == 401
    assert client.get(DRAFTS).status_code == 401
    assert count(db, SellerDraft) == 0


def test_f1_start_with_only_the_plate(client, drafts_on, car, db):
    """F1, PD-1: the draft holds the car and nothing the seller has not given."""
    sign_up(client)
    resp = start(client, "12-345-67")
    assert resp.status_code == 201
    assert resp.headers["cache-control"] == "private, no-store"
    draft = resp.json()
    assert draft["kind"] == "intake"
    assert draft["revision"] == 1
    assert draft["terms"] == {}
    assert draft["description"] is None
    assert draft["missing"] == ["mileage", "starting_price", "duration"]
    assert draft["next_step"] == "photos"
    assert draft["title"] == {"he": "Toyota COROLLA 2019", "en": "Toyota COROLLA 2019"}
    assert draft["title_source"] == {"he": "automatic", "en": "automatic"}
    assert "vin" not in draft["car"]
    stored = db.get(SellerDraft, draft["id"])
    assert (stored.plate, stored.mileage, stored.starting_price, stored.duration) == (
        car,
        None,
        None,
        None,
    )
    assert count(db, Listing) == 0


def test_f1_resume_after_two_devices_logout_and_locale(client, make_client, drafts_on, car):
    """F1, PD-4: the same draft from a second device, after logging out and in again, and
    after the account's language changes. The ID and saved values never move."""
    email = "seller@example.com"
    sign_up(client, email=email)
    draft = changed(client, started(client, car), mileage=80_000)
    phone = make_client()
    sign_in(phone, email)
    again = start(phone, car)
    assert again.status_code == 200
    assert again.json()["id"] == draft["id"]
    assert again.json()["terms"] == {"mileage": 80_000}
    assert client.delete("/api/v1/sessions/current").status_code == 204
    assert client.get(f"{DRAFTS}/{draft['id']}").status_code == 401
    sign_in(client, email)
    assert client.patch("/api/v1/users/me", json={"locale": "en"}).status_code == 200
    reloaded = client.get(f"{DRAFTS}/{draft['id']}").json()
    assert reloaded == draft | {"server_time": reloaded["server_time"]}
    page = phone.get(DRAFTS).json()
    assert [item["id"] for item in page["items"]] == [draft["id"]]


def test_f1_another_account_sees_nothing(client, make_client, drafts_on, car):
    """F1, PD-3: a different account cannot find, read, change or delete the draft, and its
    own list is empty."""
    sign_up(client)
    draft = started(client, car)
    other = make_client()
    sign_up(other)
    assert other.get(DRAFTS).json()["items"] == []
    assert other.get(f"{DRAFTS}/{draft['id']}").status_code == 404
    assert change(other, draft, mileage=1).status_code == 404
    assert remove(other, draft["id"], 1).status_code == 404
    assert client.get(f"{DRAFTS}/{draft['id']}").json()["revision"] == 1


def test_f1_account_switch_in_one_browser(client, drafts_on, car):
    """F1: after signing out and in as someone else, the browser sees none of the first
    owner's drafts."""
    sign_up(client, email="first@example.com")
    draft = started(client, car)
    client.delete("/api/v1/sessions/current")
    sign_up(client, email="second@example.com")
    assert client.get(DRAFTS).json()["total"] == 0
    assert client.get(f"{DRAFTS}/{draft['id']}").status_code == 404


def test_f1_no_public_read_path_shows_a_draft(client, make_client, drafts_on, car):
    """F1: the draft ID is not a listing anywhere: detail, browse, the owner's listings, edit
    and submit all miss it."""
    sign_up(client)
    draft = changed(client, started(client, car), mileage=80_000, starting_price=50_000)
    guest = make_client()
    assert guest.get(f"/api/v1/listings/{draft['id']}").status_code == 404
    assert client.get(f"/api/v1/listings/{draft['id']}").status_code == 404
    assert guest.get("/api/v1/listings").json()["total"] == 0
    assert client.get("/api/v1/users/me/listings").json()["total"] == 0
    assert client.patch(f"/api/v1/listings/{draft['id']}", json={"mileage": 1}).status_code == 404
    assert client.post(f"/api/v1/listings/{draft['id']}/submit").status_code == 404


def test_f1_logs_carry_no_plate(client, drafts_on, car, caplog):
    """NF: no raw plate in telemetry from starting or changing a draft."""
    sign_up(client)
    with caplog.at_level(logging.DEBUG):
        draft = started(client, car)
        changed(client, draft, mileage=70_000)
    assert car not in caplog.text


def test_f1_the_list_is_paginated_newest_change_first(client, drafts_on, add_vehicle, clock):
    """PD-4: GET /sell/drafts lists the caller's drafts by their last change."""
    plates = ("3000001", "3000002", "3000003")
    for plate in plates:
        add_vehicle(plate)
    sign_up(client)
    drafts = []
    for plate in plates:
        drafts.append(started(client, plate))
        clock.advance(timedelta(minutes=1))
    changed(client, drafts[0], mileage=1_000)
    page = client.get(DRAFTS, params={"page_size": 2}).json()
    assert page["total"] == 3
    assert [item["id"] for item in page["items"]] == [drafts[0]["id"], drafts[2]["id"]]
    assert page["items"][0]["missing"] == ["starting_price", "duration"]
    second = client.get(DRAFTS, params={"page_size": 2, "page": 2}).json()
    assert [item["id"] for item in second["items"]] == [drafts[1]["id"]]


# ---------- F3: saving values out of order ----------


def test_f3_values_out_of_order_and_deferred_steps(client, drafts_on, car):
    """F3, PD-3, PD-4: values saved in any order, required and optional steps deferred; the
    next step and the missing terms come from what the server holds."""
    sign_up(client)
    draft = changed(client, started(client, car), deferred_steps=["photos"])
    assert draft["next_step"] == "mileage"
    draft = changed(client, draft, duration="7d", reserve_price=90_000)
    assert draft["terms"] == {"duration": "7d", "reserve_price": 90_000}
    assert draft["missing"] == ["mileage", "starting_price"]
    draft = changed(client, draft, deferred_steps=["photos", "mileage", "starting_price"])
    assert draft["next_step"] == "documents"
    later = ["documents", "photos", "mileage", "starting_price"]
    draft = changed(client, draft, deferred_steps=later)
    assert draft["deferred_steps"] == ["photos", "mileage", "starting_price", "documents"]
    assert draft["next_step"] == "review"
    assert draft["missing"] == ["mileage", "starting_price"]
    draft = changed(client, draft, mileage=65_000)
    draft = changed(client, draft, mileage=70_000)
    assert draft["terms"]["mileage"] == 70_000
    assert draft["revision"] == 7


def test_f3_reserve_waits_for_the_price_and_conflicts_are_field_errors(client, drafts_on, car):
    """F3, PD-3: a reserve without a price waits; a later price above it is refused on that
    field, and neither value is adjusted."""
    sign_up(client)
    draft = changed(client, started(client, car), reserve_price=40_000)
    resp = change(client, draft, starting_price=50_000)
    assert resp.status_code == 422
    body = resp.json()
    assert body["code"] == "reserve_below_start"
    assert body["errors"] == [{"field": "starting_price", "message": "reserve_below_start"}]
    kept = client.get(f"{DRAFTS}/{draft['id']}").json()
    assert kept["terms"] == {"reserve_price": 40_000}
    assert kept["revision"] == draft["revision"]
    draft = changed(client, draft, starting_price=40_000)
    resp = change(client, draft, reserve_price=39_999)
    assert resp.json()["errors"] == [{"field": "reserve_price", "message": "reserve_below_start"}]


@pytest.mark.parametrize(
    ("fields", "code", "field"),
    [
        ({"mileage": 59_999}, "mileage_below_registry", "mileage"),
        ({"starting_price": 499}, "starting_price_too_low", "starting_price"),
        ({"starting_price": 5_000_001}, "starting_price_too_high", "starting_price"),
        ({"reserve_price": 5_000_001}, "reserve_price_too_high", "reserve_price"),
    ],
)
def test_f3_existing_value_rules_apply_at_once(client, drafts_on, car, fields, code, field):
    """F3, PD-3: L-16 and L-20 as on the sell form, field by field, nothing saved."""
    sign_up(client)
    draft = changed(client, started(client, car), duration="24h")
    resp = change(client, draft, **fields)
    assert resp.status_code == 422
    assert resp.json()["code"] == code
    assert resp.json()["errors"][0]["field"] == field
    assert client.get(f"{DRAFTS}/{draft['id']}").json()["terms"] == {"duration": "24h"}


def test_f3_several_bad_fields_are_all_reported(client, drafts_on, car):
    sign_up(client)
    draft = started(client, car)
    resp = change(client, draft, mileage=10, starting_price=100)
    assert {error["field"] for error in resp.json()["errors"]} == {"mileage", "starting_price"}


@pytest.mark.parametrize(
    "fields",
    [
        {"duration": "3d"},
        {"mileage": -1},
        {"mileage": "80000"},
        {"plate": "7654321"},
        {"owner_id": new_id()},
        {"status": "live"},
        {"current_price": 1},
        {"transcript": "my plate is ..."},
        {"deferred_steps": ["review"]},
        {"deferred_steps": ["photos", "photos"]},
        {"title_overrides": None},
        {"deferred_steps": None},
    ],
)
def test_f3_invalid_and_unknown_fields_are_refused(client, drafts_on, car, db, fields):
    """F3, PD-1: hostile or unknown fields change nothing; plate and owner are immutable."""
    sign_up(client)
    draft = started(client, car)
    resp = change(client, draft, **fields)
    assert resp.status_code == 422
    assert resp.json()["code"] == "validation_error"
    db.expire_all()
    stored = db.get(SellerDraft, draft["id"])
    assert (stored.revision, stored.plate, stored.deferred_steps) == (1, car, [])


def test_f3_custom_end_keeps_its_rules_and_server_time(client, drafts_on, car, clock):
    """F3, PD-3: LS-9 and LS-10 with the server clock. A custom end needs duration custom,
    must lie 10 minutes to 30 days ahead, and leaving custom drops it."""
    sign_up(client)
    draft = started(client, car)
    end = clock() + timedelta(days=2)
    resp = change(client, draft, custom_ends_at=end.isoformat())
    assert resp.json()["errors"] == [
        {"field": "custom_ends_at", "message": "only_with_custom_duration"}
    ]
    draft = changed(client, draft, duration="custom")
    assert draft["missing"] == ["mileage", "starting_price", "custom_ends_at"]
    too_late = clock() + timedelta(days=31)
    resp = change(client, draft, custom_ends_at=too_late.isoformat())
    assert resp.json()["code"] == "custom_end_out_of_range"
    draft = changed(client, draft, custom_ends_at=end.isoformat())
    assert "custom_ends_at" not in draft["missing"]
    draft = changed(client, draft, duration="1h")
    assert "custom_ends_at" not in draft["terms"]


def test_f3_explicit_null_clears_and_omitted_is_unchanged(client, drafts_on, car):
    """PD-3: null removes a permitted value; a field left out keeps its value."""
    sign_up(client)
    draft = changed(
        client,
        started(client, car),
        mileage=70_000,
        starting_price=50_000,
        reserve_price=60_000,
        title_overrides={"en": "My family Corolla"},
        description={"he": "שמור", "en": "Kept well"},
    )
    assert draft["title"]["en"] == "My family Corolla"
    assert draft["title_source"] == {"he": "automatic", "en": "manual"}
    draft = changed(client, draft, reserve_price=None, title_overrides={"en": None})
    assert draft["terms"] == {"mileage": 70_000, "starting_price": 50_000}
    assert draft["title_source"]["en"] == "automatic"
    assert draft["description"] == {"he": "שמור", "en": "Kept well"}
    draft = changed(client, draft, description=None)
    assert draft["description"] is None


def test_f3_a_one_language_description_edit_keeps_the_other(client, drafts_on, car):
    """F3: a first description in one language fills both, as on the sell form. After that
    only the languages sent change; an empty object changes nothing; null clears both."""
    sign_up(client)
    draft = changed(client, started(client, car), description={"en": "Kept in a garage"})
    assert draft["description"] == {"he": "Kept in a garage", "en": "Kept in a garage"}
    draft = changed(client, draft, description={"he": "שמור במוסך"})
    assert draft["description"] == {"he": "שמור במוסך", "en": "Kept in a garage"}
    english = changed(client, draft, description={"en": "One owner, garage kept"})
    assert english["description"] == {"he": "שמור במוסך", "en": "One owner, garage kept"}
    assert english["revision"] == draft["revision"] + 1
    hebrew = changed(client, english, description={"he": "בעלים אחד"})
    assert hebrew["description"] == {"he": "בעלים אחד", "en": "One owner, garage kept"}
    assert hebrew["revision"] == english["revision"] + 1
    same = changed(client, hebrew, description={})
    assert (same["revision"], same["description"]) == (hebrew["revision"], hebrew["description"])
    cleared = changed(client, same, description=None)
    assert (cleared["revision"], cleared["description"]) == (same["revision"] + 1, None)


def test_f3_a_replayed_one_language_edit_does_not_undo_a_later_one(client, drafts_on, car):
    """F3, F4: a retried English edit replays without overwriting the Hebrew saved since;
    the same operation sending both languages is a different request."""
    sign_up(client)
    draft = changed(client, started(client, car), description={"he": "שמור", "en": "Kept"})
    operation = new_id()
    first = change(client, draft, operation_id=operation, description={"en": "Kept well"})
    assert first.status_code == 200
    hebrew = changed(client, first.json(), description={"he": "שמור היטב"})
    replay = change(client, draft, operation_id=operation, description={"en": "Kept well"})
    assert replay.status_code == 200
    assert replay.json()["description"] == {"he": "שמור היטב", "en": "Kept well"}
    assert replay.json()["revision"] == hebrew["revision"]
    both = {"he": "Kept well", "en": "Kept well"}
    resent = change(client, draft, operation_id=operation, description=both)
    assert resent.json()["code"] == "operation_conflict"


def test_f3_an_unchanged_save_is_not_a_new_revision(client, drafts_on, car):
    """PD-3: one accepted revision per logical edit, none for a save that changes nothing."""
    sign_up(client)
    draft = changed(client, started(client, car), mileage=70_000)
    assert changed(client, draft, mileage=70_000)["revision"] == draft["revision"]


def test_f3_no_placeholder_values(client, drafts_on, car, db):
    """F3, ADR 013 §3: nothing is filled in for the seller."""
    sign_up(client)
    draft = changed(client, started(client, car), deferred_steps=["photos", "mileage"])
    stored = db.get(SellerDraft, draft["id"])
    assert (stored.mileage, stored.starting_price, stored.reserve_price, stored.duration) == (
        None,
        None,
        None,
        None,
    )


# ---------- F4: retries, stale tabs, competing changes and deletion ----------


def test_f4_lost_response_replay_changes_once(client, drafts_on, car):
    """F4: the same operation sent again, even after another change made its revision
    stale, is answered without a second effect."""
    sign_up(client)
    draft = started(client, car)
    operation = new_id()
    first = change(client, draft, operation_id=operation, mileage=70_000)
    assert first.status_code == 200
    replay = change(client, draft, operation_id=operation, mileage=70_000)
    assert replay.status_code == 200
    assert replay.json()["revision"] == 2
    changed(client, first.json(), starting_price=50_000)
    late = change(client, draft, operation_id=operation, mileage=70_000)
    assert late.status_code == 200
    assert late.json()["revision"] == 3
    assert late.json()["terms"] == {"mileage": 70_000, "starting_price": 50_000}


def test_f4_same_operation_different_request_conflicts(client, drafts_on, car):
    sign_up(client)
    draft = started(client, car)
    operation = new_id()
    assert change(client, draft, operation_id=operation, mileage=70_000).status_code == 200
    resp = change(client, draft, operation_id=operation, mileage=71_000)
    assert resp.status_code == 409
    assert resp.json()["code"] == "operation_conflict"


def test_f4_start_replay_returns_the_same_draft(client, drafts_on, car, db):
    sign_up(client)
    operation = new_id()
    first = start(client, car, operation)
    again = start(client, car, operation)
    assert (first.status_code, again.status_code) == (201, 201)
    assert first.json()["id"] == again.json()["id"]
    assert count(db, SellerDraft) == 1
    other = start(client, "7654321", operation)
    assert other.json()["code"] == "operation_conflict"


def test_f4_stale_tab_gets_draft_changed_and_can_recover(client, drafts_on, car):
    """F4: a second tab with an old revision is refused, told the current revision, and the
    newer server state wins."""
    sign_up(client)
    draft = started(client, car)
    changed(client, draft, mileage=70_000)
    resp = change(client, draft, mileage=90_000)
    assert resp.status_code == 409
    assert resp.json()["code"] == "draft_changed"
    assert resp.json()["revision"] == 2
    current = client.get(f"{DRAFTS}/{draft['id']}").json()
    assert current["terms"] == {"mileage": 70_000}
    assert changed(client, current, mileage=90_000)["revision"] == 3


def test_f4_replay_records_expire_after_a_day(client, drafts_on, car, clock, db, engine):
    """24-hour replay window. Afterwards the revision check still stops the late duplicate,
    and the expired row cleaner, not the owner's next request, prunes the record."""
    sign_up(client)
    draft = started(client, car)
    operation = new_id()
    assert change(client, draft, operation_id=operation, mileage=70_000).status_code == 200
    clock.advance(timedelta(hours=24, seconds=1))
    late = change(client, draft, operation_id=operation, mileage=70_000)
    assert late.status_code == 409
    assert late.json()["code"] == "draft_changed"
    changed(client, client.get(f"{DRAFTS}/{draft['id']}").json(), starting_price=50_000)
    forget_all_expired(make_sessionmaker(engine), clock)
    db.expire_all()
    stored_ids = set(db.scalars(select(SellerDraftOperation.operation_id)))
    assert operation not in {str(stored) for stored in stored_ids}


def test_f4_repeated_deletion_and_stale_deletion(client, drafts_on, car, db):
    """F4, PD-4: delete needs the current revision; a replay is answered 204 once more; a
    new delete of a deleted draft finds nothing, and sign-in never brings it back."""
    sign_up(client)
    draft = changed(client, started(client, car), mileage=70_000)
    assert remove(client, draft["id"], 1).json()["code"] == "draft_changed"
    operation = new_id()
    assert remove(client, draft["id"], 2, operation).status_code == 204
    assert remove(client, draft["id"], 2, operation).status_code == 204
    assert remove(client, draft["id"], 2).status_code == 404
    assert client.get(f"{DRAFTS}/{draft['id']}").status_code == 404
    assert change(client, draft | {"revision": 2}, mileage=1).status_code == 404
    assert count(db, SellerDraft) == 0


def test_f4_a_converted_draft_points_to_its_listing(client, drafts_on, car, engine, db):
    """F4 conversion fixture: after 059G converts the draft under the same ID, reads return
    the listing; writes and deletion are 409 draft_converted with that reference, and the
    listing is untouched."""
    sign_up(client)
    draft = changed(
        client, started(client, car), mileage=70_000, starting_price=50_000, duration="7d"
    )
    convert(engine, draft["id"])
    expected = {"kind": "listing", "id": draft["id"], "status": "draft"}
    assert client.get(f"{DRAFTS}/{draft['id']}").json() == expected
    stale = change(client, draft, mileage=80_000)
    assert stale.status_code == 409
    assert stale.json()["code"] == "draft_converted"
    assert stale.json()["destination"] == expected
    gone = remove(client, draft["id"], draft["revision"])
    assert gone.json()["code"] == "draft_converted"
    assert start(client, car).json() == expected
    assert client.get(DRAFTS).json()["total"] == 0
    listing = client.get(f"/api/v1/listings/{draft['id']}").json()
    assert (listing["mileage"], listing["status"]) == (70_000, "draft")
    client.delete(f"/api/v1/listings/{draft['id']}")
    assert client.get(f"{DRAFTS}/{draft['id']}").status_code == 404


# ---------- the off switch and the legacy create route ----------


def test_off_switch_keeps_old_behaviour_and_recovery_reads(client, app, car, add_vehicle, db):
    """Rollout, F5: with SELLER_DRAFTS_ENABLED off nobody can start or change a draft, the
    old sell form works as before, and saved drafts stay readable and deletable."""
    assert app.state.settings.seller_drafts_enabled is False
    sign_up(client)
    resp = start(client, car)
    assert resp.status_code == 409
    assert resp.json()["code"] == "draft_writes_disabled"
    assert count(db, SellerDraft) == 0
    add_vehicle("7654321")
    assert create_listing(client, "7654321")["status"] == "draft"
    original = app.state.settings
    app.state.settings = replace(original, seller_drafts_enabled=True)
    try:
        draft = started(client, car)
    finally:
        app.state.settings = original
    assert client.get(DRAFTS).json()["total"] == 1
    assert client.get(f"{DRAFTS}/{draft['id']}").json()["id"] == draft["id"]
    assert change(client, draft, mileage=1).json()["code"] == "draft_writes_disabled"
    assert remove(client, draft["id"], 1).status_code == 204


def test_legacy_create_is_refused_while_a_draft_exists(client, drafts_on, car, db):
    """PD-2: the sell form cannot start a second destination for the car; the answer names
    the owner's draft so it can be resumed."""
    sign_up(client)
    draft = started(client, car)
    resp = client.post("/api/v1/listings", json=listing_body(car))
    assert resp.status_code == 409
    assert resp.json()["code"] == "draft_exists"
    assert resp.json()["destination"] == {"kind": "intake", "id": draft["id"]}
    assert count(db, Listing) == 0


def test_legacy_create_still_works_without_a_draft(client, drafts_on, car):
    sign_up(client)
    assert create_listing(client, car)["status"] == "draft"


# ---------- contract fixtures for 059G, 059H and 059I ----------


@pytest.mark.nodb
@pytest.mark.parametrize("name", ["intake.json", "listing.json"])
def test_contract_fixture_destinations_validate(name):
    """The shared discriminated reference that F, G, H and I use."""
    data = json.loads((FIXTURES / name).read_text(encoding="utf-8"))
    parsed = TypeAdapter(SellDraftOut | ListingDestinationOut).validate_python(data)
    assert parsed.kind == data["kind"]


@pytest.mark.nodb
def test_contract_fixture_page_validates():
    data = json.loads((FIXTURES / "page.json").read_text(encoding="utf-8"))
    SellDraftPage.model_validate(data)


@pytest.mark.nodb
def test_contract_fixture_errors_name_their_codes():
    data = json.loads((FIXTURES / "errors.json").read_text(encoding="utf-8"))
    assert {problem["code"] for problem in data} >= {
        "draft_changed",
        "draft_converted",
        "draft_exists",
        "operation_conflict",
        "draft_writes_disabled",
    }


def test_contract_fixture_errors_match_live_responses(client, drafts_on, car, engine):
    """The committed problem bodies carry the same fields as the real ones."""
    fixtures = {
        problem["code"]: problem
        for problem in json.loads((FIXTURES / "errors.json").read_text(encoding="utf-8"))
    }
    sign_up(client)
    draft = started(client, car)
    changed(client, draft, mileage=70_000, starting_price=50_000, duration="7d")
    stale = change(client, draft, mileage=80_000).json()
    assert set(stale) == set(fixtures["draft_changed"])
    exists = client.post("/api/v1/listings", json=listing_body(car)).json()
    assert set(exists) == set(fixtures["draft_exists"])
    convert(engine, draft["id"])
    converted = change(client, draft, mileage=80_000).json()
    assert set(converted) == set(fixtures["draft_converted"])


def test_contract_fixture_intake_matches_a_live_response(client, drafts_on, car):
    """The committed intake fixture has the same shape as a real response."""
    sign_up(client)
    real = changed(client, started(client, car), mileage=70_000, deferred_steps=["photos"])
    fixture = json.loads((FIXTURES / "intake.json").read_text(encoding="utf-8"))
    assert set(fixture) == set(real)
    assert set(fixture["car"]) == set(real["car"])


def test_f1_post_200_and_its_replay_404_are_in_the_contract(app):
    """Both start answers carry the intake or listing reference; a replayed start whose
    destination is gone is a documented 404."""
    paths = app.openapi()["paths"]
    post = paths["/api/v1/sell/drafts"]["post"]["responses"]
    created = post["201"]["content"]["application/json"]["schema"]
    found = post["200"]["content"]["application/json"]["schema"]
    for key in ("oneOf", "discriminator"):
        assert found[key] == created[key]
    assert {"$ref": "#/components/schemas/SellDraftOut"} in created["oneOf"]
    assert {"$ref": "#/components/schemas/ListingDestinationOut"} in created["oneOf"]
    assert "draft_not_found" in post["404"]["description"]
    delete = paths["/api/v1/sell/drafts/{draft_id}"]["delete"]["responses"]
    assert "204" in delete


def test_f1_private_answers_are_never_stored(client, drafts_on, car, engine):
    """Draft answers, successes and the problems that carry draft state, and the sell
    form's draft_exists conflict tell caches not to keep them."""
    sign_up(client)
    draft = started(client, car)
    private = "private, no-store"
    answers = [
        change(client, draft | {"revision": 9}, mileage=70_000),  # draft_changed
        change(client, draft, mileage=1),  # mileage_below_registry
        client.get(f"{DRAFTS}/{new_id()}"),  # draft_not_found
        client.post("/api/v1/listings", json=listing_body(car)),  # draft_exists
    ]
    assert [resp.status_code for resp in answers] == [409, 422, 404, 409]
    assert answers[3].json()["destination"] == {"kind": "intake", "id": draft["id"]}
    operation = new_id()
    deleted = remove(client, draft["id"], 1, operation)
    assert deleted.status_code == 204
    answers.append(deleted)
    gone = start(client, car, new_id())
    converted = changed(client, gone.json(), mileage=70_000, starting_price=50_000, duration="7d")
    convert(engine, converted["id"])
    answers.append(change(client, converted, mileage=80_000))  # draft_converted
    assert answers[-1].json()["code"] == "draft_converted"
    for resp in answers:
        assert resp.headers.get("cache-control") == private, (resp.status_code, resp.text)


def test_f1_public_listing_reads_keep_their_own_caching(client, drafts_on, car):
    """The no-store rule stays on the draft routes."""
    resp = client.get("/api/v1/listings")
    assert resp.headers.get("cache-control") != "private, no-store"


def test_contract_fixture_listing_matches_a_live_200(client, drafts_on, car):
    """The committed listing reference has the shape of a real 200 from Sell this car."""
    sign_up(client)
    create_listing(client, car)
    real = start(client, car)
    assert real.status_code == 200
    fixture = json.loads((FIXTURES / "listing.json").read_text(encoding="utf-8"))
    assert set(fixture) == set(real.json())
    assert real.json()["kind"] == fixture["kind"] == "listing"


# ---------- NF: local timing ----------


def test_nf_owner_reads_and_writes_p95_under_500_ms(client, drafts_on, car):
    """059F bounds: p95 ≤ 500 ms for owner reads and writes (local, file transfers apart)."""
    sign_up(client)
    draft = started(client, car)
    durations = []
    for index in range(40):
        began = time.perf_counter()
        draft = changed(client, draft, mileage=70_000 + index)
        durations.append(time.perf_counter() - began)
        began = time.perf_counter()
        assert client.get(f"{DRAFTS}/{draft['id']}").status_code == 200
        durations.append(time.perf_counter() - began)
    p95 = statistics.quantiles(durations, n=20)[-1]
    print(f"059F owner read/write p95 {p95 * 1000:.1f} ms over {len(durations)} requests")
    assert p95 < 0.5
