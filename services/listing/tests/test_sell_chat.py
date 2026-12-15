"""Sell in chat, the listing-service part: spec 024 SL-4 to SL-9, AC-9 to AC-17.

agent-service is mocked at the HTTP boundary (NF-34): `FakeSellAgent` plays the fields
call and the plate photo call. Postgres and the registry copy are real; S3 is moto.
"""

from __future__ import annotations

import json
import logging
from collections.abc import Iterator
from datetime import date, timedelta
from typing import Any

import httpx
import pytest
from comparison_testkit import add_published_stats
from listing import sell_chat
from listing.agent_client import AgentClient
from listing.freshness import today_utc
from listing.models import Mileage, PlateStatusRow, SellRequest
from listing_testkit import (
    close_now,
    create_listing,
    jpeg_bytes,
    make_live,
    object_keys,
    pdf_bytes,
    png_bytes,
    sign_up,
)
from sell_testkit import FakeSellAgent, ref_of
from sqlalchemy import func, select, text
from sqlalchemy.orm import Session

PLATE = "3000001"
OTHER_PLATE = "3000002"
REGISTRY_KM = 100_000
FULL_DRAFT = {"plate": PLATE, "mileage": 120_000, "starting_price": 50_000, "duration": "7d"}
TITLE_A = {"he": "המכונית הראשונה", "en": "The first car"}
TITLE_B = {"he": "המכונית השנייה", "en": "The second car"}


@pytest.fixture
def agent(app) -> Iterator[FakeSellAgent]:
    fake = FakeSellAgent()
    original = app.state.agent_client
    app.state.agent_client = AgentClient(
        "http://agent.test", 5, transport=httpx.MockTransport(fake)
    )
    yield fake
    app.state.agent_client = original


def turn(
    client,
    text: str = "",
    draft: dict[str, Any] | None = None,
    asked: list[str] | None = None,
    listing_id: str | None = None,
):
    body: dict[str, Any] = {"text": text, "draft": draft or {}, "asked": asked or []}
    if listing_id is not None:
        body["listing_id"] = listing_id
    return client.post("/api/v1/sell/turns", json=body)


def send_photo(client, data: bytes, filename: str = "plate.jpg", content_type: str = "image/jpeg"):
    return client.post("/api/v1/sell/plate-photos", files={"image": (filename, data, content_type)})


def answer(resp) -> dict[str, Any]:
    assert resp.status_code == 200, resp.text
    return resp.json()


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


def add_plate_status(engine, plate: str, status: str) -> None:
    with Session(engine) as session:
        session.add(PlateStatusRow(plate=plate, status=status))
        session.commit()


# ---------- AC-9 (SL-4, SL-7): who may ask, and how often ----------


def test_ac9_signed_out_both_routes_are_401(client, agent):
    for resp in (turn(client, "I want to sell my car"), send_photo(client, jpeg_bytes())):
        assert resp.status_code == 401
        assert resp.json()["code"] == "not_authenticated"
    assert agent.field_requests == [] and agent.photo_requests == []


def test_ac9_the_31st_request_in_an_hour_is_429(client, agent, db):
    """Turns and photos count together; every request counts, whatever its outcome."""
    sign_up(client)
    for _ in range(20):
        assert turn(client).status_code == 200
    for _ in range(10):
        assert send_photo(client, jpeg_bytes()).status_code == 200

    refused = turn(client)

    assert refused.status_code == 429
    assert refused.json()["code"] == "rate_limited"
    assert int(refused.headers["Retry-After"]) > 0
    assert send_photo(client, jpeg_bytes()).status_code == 429
    kinds = db.execute(select(SellRequest.kind, func.count()).group_by(SellRequest.kind)).all()
    assert dict(kinds) == {"turn": 20, "photo": 10}


def test_sl4_text_over_500_characters_is_422(client, agent):
    sign_up(client)
    resp = turn(client, "a" * 501)
    assert resp.status_code == 422
    assert agent.field_requests == []


# ---------- AC-10 (SL-5.1, SL-5.2): the model call and the merge ----------


def test_ac10_empty_text_makes_no_agent_call(client, agent, add_vehicle):
    add_vehicle(PLATE)
    sign_up(client)
    body = answer(turn(client, "   ", draft={"plate": PLATE}))
    assert agent.field_requests == []
    assert body["draft"] == {"plate": PLATE}


def test_060_ac4_a_new_car_turn_carries_the_comparison(client, agent, add_vehicle, engine):
    """Spec 060 RI-4: a valid new-car turn carries the model comparison beside the card; a
    turn about the seller's own listing does not, and nothing goes into the draft."""
    add_vehicle(PLATE)
    sign_up(client)
    body = answer(turn(client, "", draft={"plate": PLATE}))
    assert body["model_stats"] is None

    add_published_stats(engine, today_utc())
    body = answer(turn(client, "", draft={"plate": PLATE}))
    assert (body["model_stats"]["commercial_name"], body["model_stats"]["car_count"]) == (
        "COROLLA",
        1234,
    )
    assert "model_stats" not in json.dumps(body["draft"])

    listing_id = create_listing(client, PLATE)["id"]
    own = answer(turn(client, "", listing_id=listing_id))
    assert own["listing"]["id"] == listing_id and own["model_stats"] is None


def test_ac10_model_values_replace_the_same_fields_of_the_draft(client, agent, add_vehicle):
    add_vehicle(PLATE)
    sign_up(client)
    agent.fields = {"mileage": 90_000, "starting_price": 45_000}

    body = answer(
        turn(
            client,
            "90 thousand km, start at 45k",
            draft={"plate": PLATE, "mileage": 80_000, "duration": "7d"},
            asked=["mileage", "starting_price"],
        )
    )

    assert body["draft"] == {
        "plate": PLATE,
        "mileage": 90_000,
        "starting_price": 45_000,
        "duration": "7d",
    }
    [request] = agent.field_requests
    assert request["text"] == "90 thousand km, start at 45k"
    assert request["asked"] == ["mileage", "starting_price"]


def test_ac10_my_cars_are_the_open_listings_without_plates(client, agent, add_vehicle, engine):
    for plate in (PLATE, OTHER_PLATE, "3000003"):
        add_vehicle(plate)
    sign_up(client)
    create_listing(client, PLATE, title=TITLE_A)
    make_live(client, OTHER_PLATE, title=TITLE_B)
    closed = make_live(client, "3000003")
    close_now(client, engine, closed["id"])

    answer(turn(client, "my Toyota"))

    [request] = agent.field_requests
    assert [car["title"] for car in request["my_cars"]] == [TITLE_B["he"], TITLE_A["he"]]
    assert set(request["my_cars"][0]) == {"ref", "make", "model", "year", "title"}
    assert request["my_cars"][0]["make"] == "Toyota"
    assert request["my_cars"][0]["year"] == 2019
    sent = json.dumps(request)
    for plate in (PLATE, OTHER_PLATE, "3000003"):
        assert plate not in sent
    assert "TESTVIN" not in sent


@pytest.mark.parametrize("words", ["My Audi has 46,500 km", "האאודי שלי עם 46,500 ק״מ"])
def test_041_ac5_make_only_reference_keeps_the_unlisted_current_car(
    client, agent, add_vehicle, words
):
    """SC-1, Q-19: own Audi A and a chat about unlisted Audi B of the same make."""
    audi = {"make_en": "Audi", "make_he": "אאודי", "commercial_name": "Q3", "year": 2022}
    add_vehicle(PLATE, **audi, colour_he="לבן")
    add_vehicle(OTHER_PLATE, **audi, colour_he="שחור")
    sign_up(client)
    create_listing(client, PLATE, title=TITLE_A)
    agent.fields = {"plate": OTHER_PLATE}
    opened = answer(turn(client, OTHER_PLATE))
    agent.fields = {"mileage": 46_500}

    body = answer(turn(client, words, draft=opened["draft"]))

    request = agent.field_requests[-1]
    assert request["current_car"] == {"make": "Audi", "model": "Q3", "year": 2022, "colour": "שחור"}
    assert request["my_cars"][0]["colour"] == "לבן"
    assert all(plate not in json.dumps(request) for plate in (PLATE, OTHER_PLATE))
    assert body["listing"] is None
    assert body["draft"] == {"plate": OTHER_PLATE, "mileage": 46_500}


def test_041_ac5_distinguishing_detail_can_switch_to_an_own_listing(
    client, agent, two_cars, add_vehicle
):
    """SC-1, Q-19: a distinguishing detail can still select an own listing."""
    add_vehicle("3000009", make_en="Audi", commercial_name="Q3")
    agent.fields = names_b

    body = answer(turn(client, "my other Audi", draft={"plate": "3000009"}))

    assert body["listing"]["id"] == two_cars["B"]["id"]


@pytest.mark.parametrize("duration", [None, "7d"])
def test_041_ac6_unsupported_duration_is_reported_without_overwriting_a_valid_choice(
    client, agent, add_vehicle, duration
):
    """SC-2, L-4: report the problem and calculate missing from the retained draft."""
    add_vehicle(PLATE)
    sign_up(client)
    agent.fields = {"unsupported_duration": True}

    body = answer(turn(client, "run it for 5 days", draft={**FULL_DRAFT, "duration": duration}))

    assert body["draft"].get("duration") == duration
    assert body["missing"] == ([] if duration else ["duration"])
    assert body["problems"] == [{"field": "duration", "code": "duration_not_offered"}]
    assert body["ready"] is False


# ---------- AC-11 (SL-5.7): a car the seller has not listed ----------


def test_ac11_a_listable_plate_returns_the_car(client, agent, add_vehicle):
    add_vehicle(PLATE)
    sign_up(client)
    agent.fields = {"plate": PLATE}

    body = answer(turn(client, "I want to sell 30-000-01"))

    assert body["car"]["commercial_name"] == "COROLLA"
    assert body["listing"] is None
    assert body["missing"] == ["mileage", "starting_price", "duration"]
    assert body["problems"] == []
    assert body["draft"] == {"plate": PLATE}


@pytest.mark.parametrize(
    ("status", "code"),
    [
        ("motorcycle", "vehicle_class_not_supported"),
        ("inactive", "vehicle_inactive"),
        ("cancelled", "vehicle_cancelled"),
        (None, "plate_not_found"),
    ],
)
def test_ac11_a_plate_that_cannot_be_listed_is_a_problem(client, agent, engine, status, code):
    """055 PF-2, PF-3: the mileage given with it is dropped along with the plate."""
    if status is not None:
        add_plate_status(engine, PLATE, status)
    sign_up(client)

    body = answer(turn(client, draft={"plate": PLATE, "mileage": 50_000}))

    assert body["problems"] == [{"field": "plate", "code": code}]
    assert body["draft"] == {}
    assert body["car"] is None
    assert body["missing"] == ["plate"]
    assert body["ready"] is False


def test_ac11_a_personal_import_is_listable(client, agent, engine):
    add_plate_status(engine, PLATE, "personal_import")
    sign_up(client)
    body = answer(turn(client, draft={"plate": PLATE}))
    assert body["car"] == {"plate": PLATE, "status": "personal_import"}
    assert body["problems"] == []


def test_ac11_another_sellers_live_plate_is_already_listed(client, make_client, agent, add_vehicle):
    """055 PF-2: a plate live under another seller is not a valid plate either."""
    add_vehicle(PLATE)
    other = make_client()
    sign_up(other)
    make_live(other, PLATE)
    sign_up(client)

    body = answer(turn(client, draft=FULL_DRAFT))

    assert body["problems"] == [{"field": "plate", "code": "plate_already_listed"}]
    assert body["car"] is None
    assert body["draft"] == {}
    assert body["missing"] == ["plate"]
    assert body["ready"] is False


def test_ac11_a_seller_at_the_limit_is_told_so(client, agent, add_vehicle):
    for plate in (PLATE, "3000011", "3000012", "3000013"):
        add_vehicle(plate)
    sign_up(client)
    for plate in ("3000011", "3000012", "3000013"):
        make_live(client, plate)

    body = answer(turn(client, draft=FULL_DRAFT))

    assert body["problems"] == [{"field": None, "code": "listing_limit_reached"}]
    assert body["ready"] is False


# ---------- AC-12 (SL-5.8): the form's value rules ----------


def test_ac12_a_mileage_under_the_registry_reading_is_removed(client, agent, add_vehicle, engine):
    add_vehicle(PLATE)
    add_registry_reading(engine)
    sign_up(client)
    agent.fields = {"mileage": REGISTRY_KM - 1}

    body = answer(turn(client, "99,999 km", draft={**FULL_DRAFT, "mileage": REGISTRY_KM + 1}))

    assert body["problems"] == [{"field": "mileage", "code": "mileage_below_registry"}]
    assert "mileage" not in body["draft"]
    assert body["missing"] == ["mileage"]
    assert body["ready"] is False


def test_ac12_a_reserve_under_the_start_is_removed(client, agent, add_vehicle):
    add_vehicle(PLATE)
    sign_up(client)

    body = answer(turn(client, draft={**FULL_DRAFT, "reserve_price": 40_000}))

    assert body["problems"] == [{"field": "reserve_price", "code": "reserve_below_start"}]
    assert "reserve_price" not in body["draft"]
    assert body["missing"] == []
    assert body["ready"] is False


@pytest.mark.parametrize(
    ("price", "code"), [(300, "starting_price_too_low"), (6_000_000, "starting_price_too_high")]
)
def test_044_ac18_a_starting_price_out_of_bounds_is_removed(
    client, agent, add_vehicle, price, code
):
    """044 AC-18 / SP-4: a proposed starting price outside 500 to 5,000,000 leaves the draft."""
    add_vehicle(PLATE)
    sign_up(client)
    agent.fields = {"starting_price": price}

    body = answer(turn(client, f"start at {price}", draft=FULL_DRAFT))

    assert body["problems"] == [{"field": "starting_price", "code": code}]
    assert "starting_price" not in body["draft"]
    assert body["missing"] == ["starting_price"]
    assert body["ready"] is False


def test_044_sp4_a_reserve_above_the_cap_is_removed(client, agent, add_vehicle):
    add_vehicle(PLATE)
    sign_up(client)

    body = answer(turn(client, draft={**FULL_DRAFT, "reserve_price": 5_000_001}))

    assert body["problems"] == [{"field": "reserve_price", "code": "reserve_price_too_high"}]
    assert "reserve_price" not in body["draft"]
    assert body["ready"] is False


# ---------- AC-13 (SL-5.9): what is missing, and ready ----------


def test_ac13_missing_keeps_its_order(client, agent, add_vehicle):
    """055 PF-2, PF-6: the plate alone until it is valid, then the rest in order."""
    add_vehicle(PLATE)
    sign_up(client)
    empty = answer(turn(client))
    assert empty["missing"] == ["plate"]
    plate_only = answer(turn(client, draft={"plate": PLATE}))
    assert plate_only["missing"] == ["mileage", "starting_price", "duration"]
    partial = answer(turn(client, draft={"plate": PLATE, "duration": "1h", "starting_price": 1000}))
    assert partial["missing"] == ["mileage"]
    assert not any(body["ready"] for body in (empty, plate_only, partial))


def test_ac13_ready_once_nothing_is_missing_and_no_problem(client, agent, add_vehicle):
    """The reserve is optional."""
    add_vehicle(PLATE)
    sign_up(client)
    body = answer(turn(client, draft=FULL_DRAFT))
    assert body["missing"] == [] and body["problems"] == []
    assert body["ready"] is True


# ---------- AC-14 (SL-5.3 to SL-5.6, Q-19): a car the seller already has ----------


@pytest.fixture
def two_cars(client, add_vehicle) -> dict[str, dict[str, Any]]:
    """A draft of PLATE (A) and a live listing of OTHER_PLATE (B), from one seller."""
    add_vehicle(PLATE)
    add_vehicle(OTHER_PLATE, make_en="Audi", commercial_name="A4")
    sign_up(client)
    draft = create_listing(client, PLATE, title=TITLE_A)
    live = make_live(client, OTHER_PLATE, title=TITLE_B)
    return {"A": draft, "B": live}


A_VALUES = {
    "plate": PLATE,
    "mileage": 85_000,
    "starting_price": 50_000,
    "reserve_price": 60_000,
    "duration": "24h",
}


def names_b(request: dict[str, Any]) -> dict[str, Any]:
    return {"my_car": ref_of(request["my_cars"], TITLE_B["he"])}


def test_ac14_typing_an_own_draft_plate_returns_that_draft(client, agent, two_cars):
    agent.fields = {"plate": PLATE}

    body = answer(turn(client, "I want to sell 3000001"))

    assert body["listing"]["id"] == two_cars["A"]["id"]
    assert body["listing"]["status"] == "draft"
    assert body["draft"] == A_VALUES
    assert body["missing"] == [] and body["problems"] == []
    assert body["ready"] is False  # nothing changed yet


def test_ac14_naming_an_own_live_car_returns_it_with_an_empty_draft(client, agent, two_cars):
    agent.fields = names_b

    body = answer(turn(client, "my Audi", draft={"mileage": 1_000}))

    assert body["listing"]["id"] == two_cars["B"]["id"]
    assert body["listing"]["status"] == "live"
    assert body["car"]["commercial_name"] == "A4"
    assert body["draft"] == {}
    assert body["missing"] == [] and body["problems"] == []
    assert body["ready"] is False


def test_ac14_a_new_mileage_for_the_draft_is_ready(client, agent, two_cars):
    agent.fields = {"mileage": 90_000}

    body = answer(turn(client, "it has 90k now", draft=A_VALUES, listing_id=two_cars["A"]["id"]))

    assert body["listing"]["id"] == two_cars["A"]["id"]
    assert body["draft"] == {**A_VALUES, "mileage": 90_000}
    assert body["ready"] is True


def test_ac14_a_typed_plate_beats_my_car_which_beats_listing_id(client, agent, two_cars):
    agent.fields = lambda request: {"plate": PLATE, **names_b(request)}
    assert answer(turn(client, "3000001, my Audi"))["listing"]["id"] == two_cars["A"]["id"]

    agent.fields = names_b
    named = answer(turn(client, "my Audi", listing_id=two_cars["A"]["id"]))
    assert named["listing"]["id"] == two_cars["B"]["id"]

    by_id = answer(turn(client, draft={"plate": OTHER_PLATE}, listing_id=two_cars["A"]["id"]))
    assert by_id["listing"]["id"] == two_cars["A"]["id"]


def test_ac14_the_plate_of_an_own_listing_cannot_change(client, agent, two_cars):
    body = answer(
        turn(client, draft={**A_VALUES, "plate": "3000009"}, listing_id=two_cars["A"]["id"])
    )
    assert body["draft"]["plate"] == PLATE


def test_ac14_another_users_listing_id_is_403(client, make_client, agent, add_vehicle):
    add_vehicle(PLATE)
    other = make_client()
    sign_up(other)
    theirs = create_listing(other, PLATE)
    sign_up(client)

    resp = turn(client, listing_id=theirs["id"])

    assert resp.status_code == 403
    assert resp.json()["code"] == "not_owner"


def test_ac14_a_closed_or_unknown_listing_id_is_404(client, agent, add_vehicle, engine):
    add_vehicle(PLATE)
    sign_up(client)
    closed = make_live(client, PLATE)
    close_now(client, engine, closed["id"])

    for listing_id in (closed["id"], "00000000-0000-0000-0000-000000000000"):
        resp = turn(client, listing_id=listing_id)
        assert resp.status_code == 404
        assert resp.json()["code"] == "listing_not_found"


def test_sl5_a_custom_end_is_left_to_the_form(client, agent, add_vehicle, clock):
    add_vehicle(PLATE)
    sign_up(client)
    ends_at = (clock() + timedelta(days=2)).isoformat()
    draft = create_listing(client, PLATE, duration="custom", custom_ends_at=ends_at)

    body = answer(turn(client, draft={"plate": PLATE, "duration": "7d"}, listing_id=draft["id"]))

    assert "duration" not in body["draft"]
    assert body["missing"] == []
    assert body["ready"] is False


# ---------- AC-15 (SL-6): nothing is written ----------


def test_ac15_turns_never_change_the_listings_table(client, agent, two_cars, engine):
    def listings_table() -> list[Any]:
        with engine.connect() as connection:
            return list(connection.execute(text("SELECT * FROM listing.listings ORDER BY id")))

    before = listings_table()
    agent.fields = {"mileage": 90_000, "starting_price": 1_000, "duration": "1h"}
    for listing_id in (two_cars["A"]["id"], two_cars["B"]["id"], None):
        answer(turn(client, "90k, start 1000, an hour", draft=A_VALUES, listing_id=listing_id))
    agent.fields = {"plate": "3000099", "mileage": 5}
    answer(turn(client, "sell 3000099"))

    assert listings_table() == before


# ---------- AC-16 (SL-9): the plate photo ----------


def test_ac16_a_jpeg_is_passed_on_byte_for_byte(client, agent, aws, caplog):
    sign_up(client)
    image = jpeg_bytes(seed=7)
    agent.photo = {"plate": PLATE, "seen": "licence"}

    with caplog.at_level(logging.DEBUG):
        body = answer(send_photo(client, image))

    assert body == {"plate": PLATE}
    assert agent.photo_requests == [("image/jpeg", image)]
    assert object_keys(aws.s3) == []
    assert all(PLATE not in str(vars(record)) for record in caplog.records)


def test_ac16_a_png_keeps_its_type_and_no_plate_is_null(client, agent):
    sign_up(client)
    image = png_bytes(seed=3)
    assert answer(send_photo(client, image, "car.png", "image/png")) == {"plate": None}
    assert agent.photo_requests == [("image/png", image)]


def test_ac16_a_pdf_is_415(client, agent):
    sign_up(client)
    resp = send_photo(client, pdf_bytes(), "licence.pdf", "image/jpeg")
    assert resp.status_code == 415
    assert resp.json()["code"] == "unsupported_image"
    assert agent.photo_requests == []


def test_sl9_a_photo_over_the_limit_is_413(client, agent, monkeypatch):
    monkeypatch.setattr(sell_chat, "MAX_PLATE_PHOTO_BYTES", 100)
    sign_up(client)
    resp = send_photo(client, jpeg_bytes() + b"\x00" * 200)
    assert resp.status_code == 413
    assert resp.json()["code"] == "payload_too_large"
    assert agent.photo_requests == []


def test_sl9_an_image_agent_service_cannot_read_is_422(client, agent):
    sign_up(client)
    agent.photo_status = 422
    agent.photo = {"code": "unreadable_image"}
    resp = send_photo(client, jpeg_bytes())
    assert resp.status_code == 422
    assert resp.json()["code"] == "unreadable_image"


# ---------- AC-17 (SL-8): agent-service down ----------


@pytest.mark.parametrize("status", [502, 503])
def test_ac17_agent_failure_is_sell_unavailable_on_both_routes(client, agent, status):
    sign_up(client)
    agent.fields_status = status
    agent.fields = {"code": "sell_unavailable"}
    agent.photo_status = status
    agent.photo = {"code": "sell_unavailable"}

    for resp in (turn(client, "sell my car"), send_photo(client, jpeg_bytes())):
        assert resp.status_code == 503
        assert resp.json()["code"] == "sell_unavailable"
        assert int(resp.headers["Retry-After"]) > 0


# ---------- spec 055: the plate first (PF-1 to PF-7) ----------

EIGHT_DIGIT_PLATE = "30000101"


@pytest.mark.parametrize("text", ["30000101", "3000-0101", "30 000 101"])
def test_055_ac1_a_plate_typed_alone_is_read_without_the_model(client, agent, add_vehicle, text):
    """PF-1."""
    add_vehicle(EIGHT_DIGIT_PLATE)
    sign_up(client)

    body = answer(turn(client, text))

    assert agent.field_requests == []
    assert body["draft"] == {"plate": EIGHT_DIGIT_PLATE}
    assert body["car"]["commercial_name"] == "COROLLA"
    assert body["missing"] == ["mileage", "starting_price", "duration"]


def test_055_ac1_with_a_plate_in_the_draft_the_model_reads_the_text(client, agent, add_vehicle):
    """PF-1: only a new car's first plate is read by code."""
    add_vehicle(PLATE)
    add_vehicle(EIGHT_DIGIT_PLATE)
    sign_up(client)
    agent.fields = {"plate": EIGHT_DIGIT_PLATE}

    body = answer(turn(client, EIGHT_DIGIT_PLATE, draft={"plate": PLATE}))

    assert len(agent.field_requests) == 1
    assert body["draft"] == {"plate": EIGHT_DIGIT_PLATE}


def test_055_ac1_with_a_listing_id_the_model_reads_the_text(client, agent, two_cars):
    """PF-1: a turn about an own listing is unchanged."""
    answer(turn(client, EIGHT_DIGIT_PLATE, listing_id=two_cars["A"]["id"]))
    assert len(agent.field_requests) == 1


def test_055_ac1_a_plate_with_other_words_goes_to_the_model(client, agent, add_vehicle):
    add_vehicle(EIGHT_DIGIT_PLATE)
    sign_up(client)
    agent.fields = {"plate": EIGHT_DIGIT_PLATE, "mileage": 120_000}

    body = answer(turn(client, "30000101 120000 km"))

    assert len(agent.field_requests) == 1
    assert body["draft"] == {"plate": EIGHT_DIGIT_PLATE, "mileage": 120_000}


def test_055_pf1_a_plate_typed_alone_finds_an_own_listing(client, agent, two_cars):
    """PF-1: every later rule runs as if the model had returned the plate."""
    body = answer(turn(client, PLATE))
    assert agent.field_requests == []
    assert body["listing"]["id"] == two_cars["A"]["id"]


def test_055_ac2_a_plate_typed_alone_works_with_agent_service_down(client, agent, add_vehicle):
    """PF-1, NFR: no 503 sell_unavailable for a turn that needs no model."""
    add_vehicle(EIGHT_DIGIT_PLATE)
    sign_up(client)
    agent.fields_status = 503
    agent.fields = {"code": "sell_unavailable"}

    body = answer(turn(client, EIGHT_DIGIT_PLATE))

    assert body["draft"] == {"plate": EIGHT_DIGIT_PLATE}


def test_055_nfr_a_plate_typed_alone_logs_no_model_call_and_no_plate(
    client, agent, add_vehicle, caplog
):
    add_vehicle(EIGHT_DIGIT_PLATE)
    sign_up(client)

    with caplog.at_level(logging.INFO, logger="listing.sell_chat"):
        answer(turn(client, EIGHT_DIGIT_PLATE))

    [record] = [record for record in caplog.records if record.getMessage() == "sell turn"]
    assert record.model_called is False
    assert all(EIGHT_DIGIT_PLATE not in str(vars(record)) for record in caplog.records)


@pytest.mark.parametrize(
    ("status", "code"),
    [
        ("motorcycle", "vehicle_class_not_supported"),
        ("inactive", "vehicle_inactive"),
        ("cancelled", "vehicle_cancelled"),
        (None, "plate_not_found"),
    ],
)
def test_055_ac3_a_plate_that_cannot_be_listed_asks_for_the_plate_only(
    client, agent, engine, status, code
):
    """PF-2."""
    if status is not None:
        add_plate_status(engine, EIGHT_DIGIT_PLATE, status)
    sign_up(client)

    body = answer(turn(client, EIGHT_DIGIT_PLATE))

    assert body["problems"] == [{"field": "plate", "code": code}]
    assert body["draft"] == {}
    assert body["car"] is None
    assert body["missing"] == ["plate"]
    assert body["ready"] is False


def test_055_ac3_another_sellers_live_plate_asks_for_the_plate_only(
    client, make_client, agent, add_vehicle
):
    """PF-2."""
    add_vehicle(EIGHT_DIGIT_PLATE)
    other = make_client()
    sign_up(other)
    make_live(other, EIGHT_DIGIT_PLATE)
    sign_up(client)

    body = answer(turn(client, EIGHT_DIGIT_PLATE))

    assert body["problems"] == [{"field": "plate", "code": "plate_already_listed"}]
    assert body["draft"] == {}
    assert body["car"] is None
    assert body["missing"] == ["plate"]
    assert body["ready"] is False


@pytest.mark.parametrize("starting_price", [50_000, 300])
def test_055_ac4_values_before_a_plate_are_dropped_and_explained(client, agent, starting_price):
    """PF-3, PF-4: a too-low starting price is dropped unchecked, so it adds no problem."""
    sign_up(client)
    agent.fields = {"mileage": 120_000, "starting_price": starting_price}

    body = answer(turn(client, f"120000 km, start at {starting_price}"))

    assert body["draft"] == {}
    assert body["missing"] == ["plate"]
    assert body["problems"] == [{"field": "plate", "code": "plate_required_first"}]
    assert body["ready"] is False


def test_055_ac4_an_unsupported_duration_before_a_plate_is_not_reported(client, agent):
    """PF-4: plate_required_first instead of duration_not_offered."""
    sign_up(client)
    agent.fields = {"unsupported_duration": True}

    body = answer(turn(client, "run it for 5 days"))

    assert body["problems"] == [{"field": "plate", "code": "plate_required_first"}]
    assert body["missing"] == ["plate"]


def test_055_ac5_values_with_a_plate_not_found_report_only_the_plate(client, agent):
    """PF-3, PF-4: the plate's own problem says enough."""
    sign_up(client)
    agent.fields = {"plate": EIGHT_DIGIT_PLATE, "mileage": 50_000}

    body = answer(turn(client, "30000101 with 50000 km"))

    assert body["draft"] == {}
    assert body["problems"] == [{"field": "plate", "code": "plate_not_found"}]


def test_055_ac5_a_draft_without_a_plate_loses_its_values(client, agent):
    """PF-3: values from the request's draft are dropped too."""
    sign_up(client)

    body = answer(turn(client, draft={"mileage": 50_000}))

    assert body["draft"] == {}
    assert body["missing"] == ["plate"]


def test_055_ac6_values_with_a_valid_plate_are_kept(client, agent, add_vehicle):
    """PF-6."""
    add_vehicle(EIGHT_DIGIT_PLATE)
    sign_up(client)
    agent.fields = {"plate": EIGHT_DIGIT_PLATE, "mileage": 120_000}

    body = answer(turn(client, "30000101, 120000 km"))

    assert body["draft"] == {"plate": EIGHT_DIGIT_PLATE, "mileage": 120_000}
    assert body["missing"] == ["starting_price", "duration"]
    assert body["problems"] == []


def test_055_ac8_without_a_plate_the_model_is_asked_for_the_plate(client, agent, add_vehicle):
    """PF-7."""
    add_vehicle(EIGHT_DIGIT_PLATE)
    sign_up(client)
    agent.fields = {"plate": EIGHT_DIGIT_PLATE}

    answer(turn(client, "the plate is 30000101", asked=[]))

    [request] = agent.field_requests
    assert request["asked"] == ["plate"]


def test_055_ac8_with_a_plate_in_the_draft_asked_is_passed_on(client, agent, add_vehicle):
    """PF-7."""
    add_vehicle(PLATE)
    sign_up(client)

    answer(turn(client, "120000", draft={"plate": PLATE}, asked=["mileage", "starting_price"]))

    [request] = agent.field_requests
    assert request["asked"] == ["mileage", "starting_price"]
