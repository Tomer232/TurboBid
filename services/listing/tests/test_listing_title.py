"""059E: a title is always supplied for the seller (AT-1 to AT-6, E1 to E4).

The automatic title comes from the registry snapshot without a model call. Each language can
carry a manual override saved by Edit title, and rows from before 059E (or from a client that
still sends its own title) stay legacy. Made-up cars only.
"""

from __future__ import annotations

import time
import uuid
from typing import Any

import pytest
from listing.listing_title import automatic_title
from listing.models import Listing, PlateStatusRow, PublicEvent
from listing_testkit import add_photo, create_listing, listing_body, sign_up, transition
from live_testkit import PUBLICATIONS_PATH
from sqlalchemy import select
from sqlalchemy.orm import Session

PLATE = "1234567"
TOYOTA = {"he": "Toyota COROLLA 2019", "en": "Toyota COROLLA 2019"}
AUTOMATIC = {"he": "automatic", "en": "automatic"}
LEGACY = {"he": "legacy", "en": "legacy"}


def new_client_body(plate: str = PLATE, **overrides: Any) -> dict[str, Any]:
    """What a 059E client sends: no title of its own."""
    body = listing_body(plate, **overrides)
    body.pop("title")
    return body


def create_new(client, plate: str = PLATE, **overrides: Any) -> dict[str, Any]:
    resp = client.post("/api/v1/listings", json=new_client_body(plate, **overrides))
    assert resp.status_code == 201, resp.text
    return resp.json()


def patch(client, listing_id: str, body: dict[str, Any]):
    return client.patch(f"/api/v1/listings/{listing_id}", json=body)


# ---------- AT-1, AT-2: the automatic title (no database) ----------


def car(**fields: Any) -> dict[str, Any]:
    card = {"make_en": "Audi", "commercial_name": "Q3", "year": 2024, "trim": "S-LINE"}
    card.update(fields)
    return card


@pytest.mark.parametrize(
    ("fields", "expected"),
    [
        ({}, "Audi Q3 2024"),
        ({"make_en": "BMW", "commercial_name": "X5 M50I"}, "BMW X5 M50I 2024"),
        ({"make_en": "Mazda", "commercial_name": "MAZDA 3", "year": 2019}, "Mazda 3 2019"),
        (
            {"make_en": "Land Rover", "commercial_name": "RANGE land rover SPORT"},
            "Land Rover RANGE SPORT 2024",
        ),
        ({"commercial_name": "Q3 2024"}, "Audi Q3 2024"),
        ({"make_en": "  Audi ", "commercial_name": "Q3   Sportback\t"}, "Audi Q3 Sportback 2024"),
        ({"make_en": None, "make_he": "טויוטה יפן", "commercial_name": "COROLLA"}, "COROLLA 2024"),
        ({"commercial_name": None, "model_he": "F3U", "model_code": "0999"}, "Audi 2024"),
        ({"year": None}, "Audi Q3"),
        ({"commercial_name": "", "year": None, "make_en": "BYD"}, "Vehicle listing"),
        ({"make_en": None, "commercial_name": None}, "Vehicle listing"),
    ],
)
def test_e1_at1_automatic_title_from_registry_identity(fields, expected):
    """E1: make and commercial model with digits and acronyms kept, a make or year already
    in the model dropped, whitespace normalized, no Hebrew make (it carries the country), no
    model code and no trim. Too little identity gives the neutral phrase."""
    title = automatic_title(car(**fields), "en")
    assert title == expected
    assert "S-LINE" not in title


def test_e1_at2_neutral_titles_are_localized_and_never_carry_private_values():
    personal_import = {"plate": "12345678", "status": "personal_import"}
    assert automatic_title(personal_import, "en") == "Imported vehicle"
    assert automatic_title(personal_import, "he") == "רכב ביבוא אישי"
    assert automatic_title({"year": 2020, "vin": "TESTVIN0000000001"}, "he") == "מודעת רכב"
    assert automatic_title(car(), "he") == "Audi Q3 2024"  # Latin names in both languages (026)


def test_at2_a_long_model_drops_whole_components_to_fit():
    model = "X" * 112  # "Audi", the model and " 2024" would be 122 characters
    assert automatic_title(car(commercial_name=model), "en") == f"Audi {model}"
    too_long = "Y" * 121
    assert automatic_title(car(make_en=None, commercial_name=too_long, year=None), "en") == (
        "Vehicle listing"
    )


def test_bounds_local_derivation_takes_at_most_20_ms_per_title():
    cards = [car(commercial_name=f"MODEL {n} 2024", year=2024) for n in range(500)]
    started = time.perf_counter()
    for card in cards:
        automatic_title(card, "he")
        automatic_title(card, "en")
    per_title_ms = (time.perf_counter() - started) * 1000 / (2 * len(cards))
    assert per_title_ms <= 20


# ---------- E1: create without title controls ----------


@pytest.mark.parametrize("title", [None, {"he": "", "en": ""}, {}])
def test_e1_create_without_a_title_gets_the_automatic_one(client, add_vehicle, db, title):
    add_vehicle()
    sign_up(client)
    body = new_client_body()
    if title is not None:
        body["title"] = title
    resp = client.post("/api/v1/listings", json=body)
    assert resp.status_code == 201, resp.text
    created = resp.json()
    assert created["title"] == TOYOTA
    assert created["title_source"] == AUTOMATIC
    assert created["title_automatic"] == TOYOTA
    stored = db.get(Listing, uuid.UUID(created["id"]))
    assert (stored.title_he, stored.title_en) == ("Toyota COROLLA 2019", "Toyota COROLLA 2019")
    assert (stored.title_source_he, stored.title_source_en) == ("automatic", "automatic")


def test_e1_a_personal_import_gets_the_localized_neutral_title(client, engine):
    plate = "12345678"
    with Session(engine) as session:
        session.add(PlateStatusRow(plate=plate, status="personal_import"))
        session.commit()
    sign_up(client)
    created = create_new(client, plate)
    assert created["title"] == {"he": "רכב ביבוא אישי", "en": "Imported vehicle"}
    assert created["title_source"] == AUTOMATIC
    assert plate not in str(created["title"])


def test_e1_sparse_registry_identity_never_leaves_a_blank_title(client, add_vehicle):
    add_vehicle(make_en=None, commercial_name=None)
    sign_up(client)
    created = create_new(client)
    assert created["title"] == {"he": "מודעת רכב", "en": "Vehicle listing"}


def test_e3_create_with_a_one_language_override(client, add_vehicle):
    add_vehicle()
    sign_up(client)
    created = create_new(client, title_overrides={"he": "  קורולה   שמורה  "})
    assert created["title"] == {"he": "קורולה שמורה", "en": "Toyota COROLLA 2019"}
    assert created["title_source"] == {"he": "manual", "en": "automatic"}


def test_e3_old_client_title_keeps_legacy_display_and_storage(client, add_vehicle, db):
    """AT-4: a client from before 059E still writes its own title; it stays legacy."""
    add_vehicle()
    sign_up(client)
    created = create_listing(client, title={"he": "קיה נירו 2018"}, with_photo=False)
    assert created["title"] == {"he": "קיה נירו 2018", "en": "קיה נירו 2018"}
    assert created["title_source"] == LEGACY
    stored = db.get(Listing, uuid.UUID(created["id"]))
    assert (stored.title_source_he, stored.title_source_en) == ("legacy", "legacy")


def test_e3_conflicting_legacy_title_and_overrides_are_refused(client, add_vehicle):
    add_vehicle()
    sign_up(client)
    body = listing_body(title_overrides={"en": "My own title"})
    resp = client.post("/api/v1/listings", json=body)
    assert resp.status_code == 422
    assert resp.json()["code"] == "validation_error"
    blank_legacy = new_client_body(title={"he": ""}, title_overrides={"en": "My own title"})
    assert client.post("/api/v1/listings", json=blank_legacy).status_code == 201


@pytest.mark.parametrize("override", ["abcd", "   ab   ", "x" * 121, "", 12345])
def test_e3_invalid_overrides_are_refused_on_create(client, add_vehicle, override):
    add_vehicle()
    sign_up(client)
    resp = client.post("/api/v1/listings", json=new_client_body(title_overrides={"he": override}))
    assert resp.status_code == 422, override
    assert resp.json()["code"] == "validation_error"
    assert any(e["field"].startswith("title_overrides") for e in resp.json()["errors"])


# ---------- E3: Edit title, Cancel, clear one, reset ----------


def test_e3_per_language_override_clear_and_reset(client, add_vehicle):
    add_vehicle()
    sign_up(client)
    listing = create_new(client)
    url = listing["id"]

    english = patch(client, url, {"title_overrides": {"en": "Corolla, one careful owner"}})
    assert english.status_code == 200, english.text
    assert english.json()["title"] == {"he": TOYOTA["he"], "en": "Corolla, one careful owner"}
    assert english.json()["title_source"] == {"he": "automatic", "en": "manual"}

    hebrew = patch(client, url, {"title_overrides": {"he": "קורולה שמורה"}}).json()
    assert hebrew["title"] == {"he": "קורולה שמורה", "en": "Corolla, one careful owner"}
    assert hebrew["title_source"] == {"he": "manual", "en": "manual"}

    # Cancel sends nothing; an unrelated save leaves both overrides alone.
    unchanged = patch(client, url, {"mileage": 90000}).json()
    assert unchanged["title"] == hebrew["title"]
    assert patch(client, url, {"title_overrides": {}}).json()["title"] == hebrew["title"]

    cleared = patch(client, url, {"title_overrides": {"he": None}}).json()
    assert cleared["title"] == {"he": TOYOTA["he"], "en": "Corolla, one careful owner"}
    assert cleared["title_source"] == {"he": "automatic", "en": "manual"}

    reset = patch(client, url, {"title_overrides": {"he": None, "en": None}}).json()
    assert reset["title"] == TOYOTA
    assert reset["title_source"] == AUTOMATIC
    # A refresh reads what was saved.
    assert client.get(f"/api/v1/listings/{url}").json()["title"] == TOYOTA


@pytest.mark.parametrize("override", ["abcd", "  \t ", "x" * 121])
def test_e3_invalid_edit_is_refused_and_leaves_the_title(client, add_vehicle, override):
    add_vehicle()
    sign_up(client)
    listing = create_new(client)
    resp = patch(client, listing["id"], {"title_overrides": {"en": override}})
    assert resp.status_code == 422
    assert resp.json()["code"] == "validation_error"
    assert client.get(f"/api/v1/listings/{listing['id']}").json()["title"] == TOYOTA


def test_e3_title_override_null_object_is_refused(client, add_vehicle):
    add_vehicle()
    sign_up(client)
    listing = create_new(client)
    resp = patch(client, listing["id"], {"title_overrides": None})
    assert resp.status_code == 422


def test_e3_only_the_owner_edits_and_only_while_editable(client, make_client, add_vehicle):
    add_vehicle()
    sign_up(client)
    listing = create_new(client)
    edit = {"title_overrides": {"en": "Hijacked title"}}
    other = make_client()
    sign_up(other)
    assert patch(other, listing["id"], edit).status_code == 403
    assert patch(make_client(), listing["id"], edit).status_code == 401
    publish(client, listing)
    resp = patch(client, listing["id"], edit)
    assert resp.status_code == 409
    assert resp.json()["code"] == "listing_not_editable"


def test_e3_old_client_patch_changes_only_the_languages_it_changes(client, add_vehicle):
    """An older form resends the whole title: an unchanged language keeps its source."""
    add_vehicle()
    sign_up(client)
    listing = create_new(client)
    resp = patch(client, listing["id"], {"title": {"he": TOYOTA["he"], "en": "Older form edit"}})
    assert resp.status_code == 200, resp.text
    assert resp.json()["title"] == {"he": TOYOTA["he"], "en": "Older form edit"}
    assert resp.json()["title_source"] == {"he": "automatic", "en": "legacy"}
    conflict = patch(client, listing["id"], {"title": {"en": "Another"}, "title_overrides": {}})
    assert conflict.status_code == 422


def test_e3_a_legacy_row_restores_the_automatic_title_per_language(client, add_vehicle):
    add_vehicle()
    sign_up(client)
    listing = create_listing(client, with_photo=False)
    assert listing["title_source"] == LEGACY
    restored = patch(client, listing["id"], {"title_overrides": {"en": None}}).json()
    assert restored["title"] == {"he": "רכב משפחתי, יד ראשונה", "en": TOYOTA["en"]}
    assert restored["title_source"] == {"he": "legacy", "en": "automatic"}


# ---------- AT-6, 056F: one title in the detail, notification and event ----------


def publish(client, listing: dict[str, Any]) -> dict[str, Any]:
    assert add_photo(client, listing["id"]).status_code == 201
    assert client.post(f"/api/v1/listings/{listing['id']}/submit").status_code == 202
    resp = transition(client, listing["id"], "live")
    assert resp.status_code == 200, resp.text
    return resp.json()


def live_event(db: Session, listing_id: str) -> PublicEvent:
    db.expire_all()
    return db.scalars(
        select(PublicEvent).where(
            PublicEvent.listing_id == listing_id, PublicEvent.event_type == "listing.live"
        )
    ).one()


def notification_body(client, user_id: str, listing_id: str) -> str:
    resp = client.post(
        "/internal/v1/notifications",
        json={
            "event_id": str(uuid.uuid4()),
            "user_id": user_id,
            "kind": "check_failed",
            "listing_id": listing_id,
        },
    )
    assert resp.status_code == 201, resp.text
    return resp.json()["body"]


def assert_one_title_everywhere(client, make_client, db, listing_id: str, title: dict) -> None:
    guest = make_client()
    assert guest.get(f"/api/v1/listings/{listing_id}").json()["title"] == title
    assert guest.get("/api/v1/listings").json()["items"][0]["title"] == title
    event = live_event(db, listing_id)
    assert event.payload["title"] == title
    recent = guest.get(PUBLICATIONS_PATH).json()["items"]
    assert [item["title"] for item in recent if item["listing_id"] == listing_id] == [title]
    since = str(event.position - 1)
    replay = guest.get(PUBLICATIONS_PATH, params={"since": since}).json()["items"]
    assert [item["title"] for item in replay if item["listing_id"] == listing_id] == [title]


@pytest.mark.parametrize(
    ("kind", "expected_title", "expected_source"),
    [
        ("automatic", TOYOTA, AUTOMATIC),
        ("single_override", {**TOYOTA, "en": "Ferrari F40 1990"}, {**AUTOMATIC, "en": "manual"}),
        ("restored", TOYOTA, AUTOMATIC),
        ("legacy", {"he": "רכב משפחתי, יד ראשונה", "en": "Family car, one owner"}, LEGACY),
    ],
)
def test_e3_e4_056f_publication_title_matches_detail_and_feed(
    client, make_client, add_vehicle, db, kind, expected_title, expected_source
):
    add_vehicle()
    sign_up(client)
    listing = create_listing(client, with_photo=False) if kind == "legacy" else create_new(client)
    if kind in ("single_override", "restored"):
        patch(client, listing["id"], {"title_overrides": {"en": "Ferrari F40 1990"}})
    if kind == "restored":
        patch(client, listing["id"], {"title_overrides": {"en": None}})
    live = publish(client, listing)
    assert live["title"] == expected_title
    assert live["title_source"] == expected_source
    assert_one_title_everywhere(client, make_client, db, listing["id"], expected_title)
    # Match facts come from the registry snapshot, never from the title.
    match = live_event(db, listing["id"]).payload["match"]
    assert match["year"] == 2019
    assert match["make_code"] is not None
    assert "ferrari" not in str(match).casefold()


def test_056f_the_event_snapshot_is_stable_on_replay(client, make_client, add_vehicle, db):
    add_vehicle()
    sign_up(client)
    listing = create_new(client, title_overrides={"he": "קורולה שמורה"})
    publish(client, listing)
    before = live_event(db, listing["id"]).payload
    # A re-delivered live transition writes nothing new; the stored payload stays as it was.
    transition(client, listing["id"], "live")
    assert live_event(db, listing["id"]).payload == before
    assert before["title"] == {"he": "קורולה שמורה", "en": TOYOTA["en"]}


@pytest.mark.parametrize(
    ("locale", "title"), [("en", "Corolla, one careful owner"), ("he", "קורולה שמורה")]
)
def test_at6_a_notification_carries_the_selected_title(client, add_vehicle, locale, title):
    add_vehicle()
    seller = sign_up(client, locale=locale)
    listing = create_new(
        client, title_overrides={"he": "קורולה שמורה", "en": "Corolla, one careful owner"}
    )
    check_failed(client, listing["id"])
    assert title in notification_body(client, seller["id"], listing["id"])


def check_failed(client, listing_id: str) -> None:
    assert add_photo(client, listing_id).status_code == 201
    assert client.post(f"/api/v1/listings/{listing_id}/submit").status_code == 202
    assert transition(client, listing_id, "check_failed").status_code == 200


def test_056f_legacy_listing_keeps_stored_titles_in_detail_notification_and_event(
    client, make_client, add_vehicle, db
):
    """A legacy listing whose stored title differs from 026's heading: every server reader
    keeps the stored value, and nothing is rewritten."""
    add_vehicle()
    add_vehicle("7654321")
    seller = sign_up(client, locale="en")
    title = {"he": "רכב משפחתי, יד ראשונה", "en": "Family car, one owner"}
    listing = create_listing(client, title=title, with_photo=False)
    publish(client, listing)
    assert_one_title_everywhere(client, make_client, db, listing["id"], title)
    stored = db.get(Listing, uuid.UUID(listing["id"]))
    assert (stored.title_source_he, stored.title_source_en) == ("legacy", "legacy")
    assert stored.title_en != automatic_title(stored.car, "en")  # two deliberately different values
    failed = create_listing(client, "7654321", title=title, with_photo=False)
    check_failed(client, failed["id"])
    assert title["en"] in notification_body(client, seller["id"], failed["id"])
