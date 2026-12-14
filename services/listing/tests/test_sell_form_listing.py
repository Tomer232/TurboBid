"""Spec 021b on create, edit, submit and going live: the two-language text (LS-5 to LS-7),
the registry mileage floor (LS-8) and the longer and custom durations (LS-9 to LS-12).
AC-12 to AC-15, AC-17 to AC-20."""

from __future__ import annotations

import uuid
from datetime import UTC, date, datetime, timedelta

import pytest
from listing.models import Listing, Mileage
from listing_testkit import create_listing, listing_body, make_live, sign_up, transition
from sqlalchemy.orm import Session

PLATE = "1234567"
OTHER_PLATE = "1234568"
NOW = datetime(2026, 12, 7, 10, 0, tzinfo=UTC)
REGISTRY_KM = 111_895


@pytest.fixture(autouse=True)
def _fixed_clock(clock):
    clock.set(NOW)
    return clock


def iso(moment: datetime) -> str:
    return moment.isoformat().replace("+00:00", "Z")


def add_registry_reading(engine, plate: str = PLATE) -> None:
    with Session(engine) as session:
        session.add(
            Mileage(
                plate=plate,
                last_test_km=REGISTRY_KM,
                never_tested=False,
                first_registered=date(2019, 4, 1),
                structural_change=False,
                lpg_added=False,
                colour_changed=False,
                tyre_changed=False,
            )
        )
        session.commit()


def custom_draft(client, ends_in: timedelta, plate: str = PLATE) -> dict:
    return create_listing(client, plate, duration="custom", custom_ends_at=iso(NOW + ends_in))


# ---------- AC-12: mileage against the registry ----------


def test_ac12_create_below_the_registry_reading_is_refused(client, add_vehicle, engine):
    add_vehicle(PLATE)
    add_registry_reading(engine)
    sign_up(client)
    resp = client.post("/api/v1/listings", json=listing_body(mileage=REGISTRY_KM - 1))
    assert resp.status_code == 422
    body = resp.json()
    assert body["code"] == "mileage_below_registry"
    assert (body["last_test_km"], body["last_test_date"]) == (REGISTRY_KM, "2025-05-10")
    assert create_listing(client, mileage=REGISTRY_KM)["mileage"] == REGISTRY_KM


def test_ac12_patch_reads_the_snapshot_on_the_listing(client, add_vehicle, engine):
    """LS-8: patch checks the snapshot taken at create, not today's registry."""
    add_vehicle(PLATE)
    add_registry_reading(engine)
    sign_up(client)
    listing = create_listing(client, mileage=REGISTRY_KM + 5000)
    with Session(engine) as session:  # the registry row is gone; the snapshot still holds it
        session.query(Mileage).delete()
        session.commit()
    url = f"/api/v1/listings/{listing['id']}"
    refused = client.patch(url, json={"mileage": REGISTRY_KM - 1})
    assert refused.status_code == 422
    assert refused.json()["code"] == "mileage_below_registry"
    assert refused.json()["last_test_km"] == REGISTRY_KM
    assert client.patch(url, json={"mileage": REGISTRY_KM}).status_code == 200


def test_ac12_without_a_registry_reading_any_mileage_is_accepted(client, add_vehicle):
    add_vehicle(PLATE)
    sign_up(client)
    listing = create_listing(client, mileage=0)
    resp = client.patch(f"/api/v1/listings/{listing['id']}", json={"mileage": 999_999})
    assert resp.status_code == 200


# ---------- AC-13: one language fills the other ----------


def test_ac13_one_language_is_copied_into_the_other(client, add_vehicle, db):
    add_vehicle(PLATE)
    sign_up(client)
    hebrew_only = create_listing(
        client, title={"he": "קיה נירו 2018"}, description={"he": "", "en": "Hybrid."}
    )
    stored = db.get(Listing, hebrew_only["id"])
    assert (stored.title_he, stored.title_en) == ("קיה נירו 2018", "קיה נירו 2018")
    assert (stored.description_he, stored.description_en) == ("Hybrid.", "Hybrid.")
    assert hebrew_only["title"] == {"he": "קיה נירו 2018", "en": "קיה נירו 2018"}

    add_vehicle(OTHER_PLATE)  # spec 024 SL-2: one open listing per car
    both = create_listing(client, OTHER_PLATE, title={"he": "קיה נירו 2018", "en": "Kia Niro 2018"})
    assert both["title"] == {"he": "קיה נירו 2018", "en": "Kia Niro 2018"}


def test_ac13_a_typed_legacy_title_is_still_validated(client, add_vehicle):
    # 059E E4: a blank title now means "use the automatic one"; text that is typed must still fit.
    add_vehicle(PLATE)
    sign_up(client)
    for title in ({"he": "abcd"}, {"en": "x" * 121}, "A plain string"):
        resp = client.post("/api/v1/listings", json=listing_body(title=title))
        assert resp.status_code == 422, title
        assert resp.json()["code"] == "validation_error"
        assert any(e["field"].startswith("title") for e in resp.json()["errors"])


def test_ls6_description_may_be_empty_in_both_and_patch_sets_both(client, add_vehicle):
    add_vehicle(PLATE)
    sign_up(client)
    body = listing_body()
    del body["description"]
    created = client.post("/api/v1/listings", json=body).json()
    assert created["description"] == {"he": "", "en": ""}
    resp = client.patch(
        f"/api/v1/listings/{created['id']}", json={"title": {"en": "Kia Niro 2018"}}
    )
    assert resp.json()["title"] == {"he": "Kia Niro 2018", "en": "Kia Niro 2018"}


# ---------- AC-14: every listing response carries both languages ----------


def test_ac14_listing_responses_carry_title_in_both_languages(client, make_client, add_vehicle):
    add_vehicle(PLATE)
    sign_up(client)
    title = {"he": "רכב משפחתי, יד ראשונה", "en": "Family car, one owner"}
    live = make_live(client)
    assert live["title"] == title

    visitor = make_client()
    assert visitor.get(f"/api/v1/listings/{live['id']}").json()["title"] == title
    assert visitor.get("/api/v1/listings").json()["items"][0]["title"] == title
    mine = client.get("/api/v1/users/me/listings").json()["items"][0]
    assert mine["title"] == title
    assert mine["description"] == {"he": "טופל אצל היבואן.", "en": "Serviced at the dealer."}
    assert client.get(f"/api/v1/listings/{live['id']}").json()["title"] == title


# ---------- AC-15: notifications in the recipient's language ----------


@pytest.mark.parametrize(("locale", "title"), [("en", "Kia Niro 2018"), ("he", "קיה נירו 2018")])
def test_ac15_a_notification_carries_the_recipients_title(client, add_vehicle, locale, title):
    add_vehicle(PLATE)
    seller = sign_up(client, locale=locale)
    listing = create_listing(client, title={"he": "קיה נירו 2018", "en": "Kia Niro 2018"})
    assert client.post(f"/api/v1/listings/{listing['id']}/submit").status_code == 202
    assert transition(client, listing["id"], "check_failed").status_code == 200
    resp = client.post(
        "/internal/v1/notifications",
        json={
            "event_id": str(uuid.uuid4()),
            "user_id": seller["id"],
            "kind": "check_failed",
            "listing_id": listing["id"],
        },
    )
    assert resp.status_code == 201, resp.text
    other = "Kia Niro 2018" if locale == "he" else "קיה נירו 2018"
    assert title in resp.json()["body"]
    assert other not in resp.json()["body"]


# ---------- AC-17 to AC-20: longer and custom auctions ----------


def go_live(client, listing_id: str) -> dict:
    assert client.post(f"/api/v1/listings/{listing_id}/submit").status_code == 202
    resp = transition(client, listing_id, "live")
    assert resp.status_code == 200, resp.text
    return resp.json()


def test_ac17_thirty_days_runs_thirty_days_from_going_live(client, add_vehicle, clock):
    add_vehicle(PLATE)
    sign_up(client)
    listing = create_listing(client, duration="30d")
    assert listing["custom_ends_at"] is None
    clock.advance(timedelta(hours=3))
    live = go_live(client, listing["id"])
    assert datetime.fromisoformat(live["ends_at"]) == NOW + timedelta(hours=3, days=30)


@pytest.mark.parametrize(
    "fields",
    [{"duration": "custom"}, {"duration": "7d", "custom_ends_at": iso(NOW + timedelta(days=2))}],
    ids=["custom_without_end", "7d_with_end"],
)
def test_ac18_custom_end_goes_with_custom_duration_only(client, add_vehicle, fields):
    add_vehicle(PLATE)
    sign_up(client)
    resp = client.post("/api/v1/listings", json=listing_body(**fields))
    assert resp.status_code == 422
    assert resp.json()["code"] == "validation_error"
    assert resp.json()["errors"][0]["field"] == "custom_ends_at"


@pytest.mark.parametrize(
    "ends_in", [timedelta(minutes=9), timedelta(days=31)], ids=["9_minutes", "31_days"]
)
def test_ac18_custom_end_out_of_range_on_create_and_patch(client, add_vehicle, ends_in):
    add_vehicle(PLATE)
    sign_up(client)
    body = listing_body(duration="custom", custom_ends_at=iso(NOW + ends_in))
    resp = client.post("/api/v1/listings", json=body)
    assert resp.status_code == 422
    assert resp.json()["code"] == "custom_end_out_of_range"

    draft = custom_draft(client, timedelta(days=2))
    patched = client.patch(
        f"/api/v1/listings/{draft['id']}", json={"custom_ends_at": iso(NOW + ends_in)}
    )
    assert patched.status_code == 422
    assert patched.json()["code"] == "custom_end_out_of_range"


def test_ac18_the_range_includes_its_ends(client, add_vehicle):
    add_vehicle(PLATE)
    add_vehicle(OTHER_PLATE)  # spec 024 SL-2: one open listing per car
    sign_up(client)
    for plate, ends_in in ((PLATE, timedelta(minutes=10)), (OTHER_PLATE, timedelta(days=30))):
        draft = custom_draft(client, ends_in, plate)
        assert draft["duration"] == "custom"
        assert datetime.fromisoformat(draft["custom_ends_at"]) == NOW + ends_in


def test_ac18_a_custom_end_must_carry_a_time_zone(client, add_vehicle):
    add_vehicle(PLATE)
    sign_up(client)
    naive = (NOW + timedelta(days=2)).replace(tzinfo=None).isoformat()
    resp = client.post(
        "/api/v1/listings", json=listing_body(duration="custom", custom_ends_at=naive)
    )
    assert resp.status_code == 422
    assert resp.json()["code"] == "validation_error"


def test_ls9_patch_moves_between_fixed_and_custom(client, add_vehicle):
    add_vehicle(PLATE)
    sign_up(client)
    url = f"/api/v1/listings/{create_listing(client)['id']}"
    end = iso(NOW + timedelta(days=3))

    only_end = client.patch(url, json={"custom_ends_at": end})
    assert only_end.status_code == 422
    assert only_end.json()["code"] == "validation_error"
    no_end = client.patch(url, json={"duration": "custom"})
    assert no_end.status_code == 422

    to_custom = client.patch(url, json={"duration": "custom", "custom_ends_at": end})
    assert to_custom.status_code == 200
    assert to_custom.json()["custom_ends_at"] == end
    price_only = client.patch(url, json={"starting_price": 40000, "reserve_price": None})
    assert price_only.json()["custom_ends_at"] == end  # the stored end stays

    back_to_fixed = client.patch(url, json={"duration": "7d"})
    assert back_to_fixed.status_code == 200
    assert back_to_fixed.json()["custom_ends_at"] is None


def test_ac19_a_custom_end_too_close_at_submit_is_409_and_stays_a_draft(client, add_vehicle, clock):
    add_vehicle(PLATE)
    sign_up(client)
    draft = custom_draft(client, timedelta(hours=1))
    clock.advance(timedelta(minutes=51))
    resp = client.post(f"/api/v1/listings/{draft['id']}/submit")
    assert resp.status_code == 409
    assert resp.json()["code"] == "custom_end_out_of_range"
    assert client.get(f"/api/v1/listings/{draft['id']}").json()["status"] == "draft"


def test_ac20_custom_listing_ends_at_its_custom_end(client, add_vehicle, clock):
    add_vehicle(PLATE)
    sign_up(client)
    draft = custom_draft(client, timedelta(hours=3))
    assert client.post(f"/api/v1/listings/{draft['id']}/submit").status_code == 202
    clock.advance(timedelta(hours=1))  # goes live 2 hours before its end
    live = transition(client, draft["id"], "live").json()
    assert datetime.fromisoformat(live["ends_at"]) == NOW + timedelta(hours=3)


def test_ac20_a_late_go_live_still_runs_ten_minutes(client, add_vehicle, clock):
    add_vehicle(PLATE)
    sign_up(client)
    draft = custom_draft(client, timedelta(minutes=20))
    assert client.post(f"/api/v1/listings/{draft['id']}/submit").status_code == 202
    clock.advance(timedelta(minutes=17))  # goes live 3 minutes before its end
    live = transition(client, draft["id"], "live").json()
    assert datetime.fromisoformat(live["ends_at"]) == NOW + timedelta(minutes=27)


def test_ls12_only_the_seller_sees_the_custom_end(client, make_client, add_vehicle):
    add_vehicle(PLATE)
    sign_up(client)
    draft = custom_draft(client, timedelta(days=2))
    live = go_live(client, draft["id"])
    assert live["custom_ends_at"] == iso(NOW + timedelta(days=2))
    public = make_client().get(f"/api/v1/listings/{draft['id']}").json()
    assert "custom_ends_at" not in public
    edit = client.patch(
        f"/api/v1/listings/{draft['id']}", json={"custom_ends_at": iso(NOW + timedelta(days=3))}
    )
    assert edit.status_code == 409  # L-8: nothing about the end changes once live
