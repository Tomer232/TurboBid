"""Spec 051c through the API and Postgres: the seller's private actions, their choices and
their isolation from buyers. All values are synthetic; external services are mocked."""

from __future__ import annotations

import uuid
from dataclasses import replace
from datetime import UTC, date, datetime, timedelta

import pytest
from listing.badge_action_store import seller_answers
from listing.models import Badge, BadgeAction, Document, Listing, Mileage, Outbox, Ownership
from listing_testkit import (
    add_document,
    bid,
    create_listing,
    dashboard_photo,
    pdf_bytes,
    sign_up,
    transition,
)
from sqlalchemy import func, select
from sqlalchemy.orm import Session

NOW = datetime(2026, 12, 3, 9, 0, tzinfo=UTC)
PLATE = "1234567"
VIN = "TESTVIN0000000001"
CHANGED = "listing.badge_actions_changed"


@pytest.fixture(autouse=True)
def _fixed_clock(clock):
    clock.set(NOW)
    return clock


@pytest.fixture
def review_before_publish(app):
    original = app.state.settings
    app.state.settings = replace(original, seller_review_before_publish=True)
    yield
    app.state.settings = original


# ---------- helpers ----------


def registry_rows(engine, owner_since: str = "2024-03", last_test_km: int = 30000) -> None:
    with Session(engine) as session:
        session.add(
            Mileage(
                plate=PLATE,
                last_test_km=last_test_km,
                never_tested=False,
                first_registered=date(2019, 3, 1),
                structural_change=False,
                lpg_added=False,
                colour_changed=False,
                tyre_changed=False,
            )
        )
        session.add(Ownership(plate=PLATE, start_month=owner_since, owner_type="private"))
        session.commit()


def submitted(
    client, add_vehicle, engine, *, documents: int = 0, mileage: int = 31000, dated: bool = False
):
    """A `checking` listing and the ids of its uploaded documents."""
    sign_up(client)
    add_vehicle(PLATE)
    registry_rows(engine)
    listing_id = create_listing(client, PLATE, mileage=mileage)["id"]
    document_ids = []
    for seed in range(documents):
        resp = add_document(
            client, listing_id, dashboard_photo(NOW) if dated else pdf_bytes(seed=seed + 1)
        )
        assert resp.status_code == 201, resp.text
        document_ids.append(resp.json()["id"])
    submit(client, listing_id)
    return listing_id, document_ids


def submit(client, listing_id: str) -> None:
    resp = client.post(f"/api/v1/listings/{listing_id}/submit")
    assert resp.status_code == 202, resp.text


def field(name: str, value) -> dict:
    return {
        "name": name,
        "value": value,
        "quote": f"{name}: {value}",
        "page": 1,
        "status": "verified",
    }


def put_reading(client, document_id: str, document_type: str, fields: list[dict]) -> None:
    photo = document_type == "odometer_photo"
    body = {
        "document_id": document_id,
        "outcome": "read",
        "document_type": document_type,
        "read_method": "image" if photo else "text",
        "issue_date": None if photo else "2026-11-30",
        "issuer": "Issuer",
        "fields": fields,
    }
    resp = client.put(f"/internal/v1/documents/{document_id}/reading", json=body)
    assert resp.status_code == 200, resp.text


def evaluate(client, listing_id: str, **params) -> dict:
    resp = client.post(f"/internal/v1/listings/{listing_id}/evaluate", params=params)
    assert resp.status_code == 200, resp.text
    return resp.json()


def owner_view(client, listing_id: str) -> dict:
    resp = client.get(f"/api/v1/listings/{listing_id}")
    assert resp.status_code == 200, resp.text
    return resp.json()


def action(view: dict, item: str) -> dict:
    matching = [a for a in view["badge_actions"] if a["item"] == item]
    assert len(matching) == 1, [a["item"] for a in view["badge_actions"]]
    return matching[0]


def choose(client, listing_id: str, action_id: str, revision: int, choice: str, **extra):
    return client.put(
        f"/api/v1/listings/{listing_id}/badge-actions/{action_id}",
        json={"evaluation_revision": revision, "choice": choice, **extra},
    )


def outbox_count(engine, event_type: str) -> int:
    with Session(engine) as session:
        return session.scalar(
            select(func.count()).select_from(Outbox).where(Outbox.event_type == event_type)
        )


def badge_colours(engine, listing_id: str) -> dict[str, str]:
    with Session(engine) as session:
        rows = session.scalars(select(Badge).where(Badge.listing_id == uuid.UUID(listing_id)))
        return {row.badge: row.colour for row in rows}


def live(client, add_vehicle, engine, **options) -> str:
    listing_id, _ = submitted(client, add_vehicle, engine, **options)
    assert transition(client, listing_id, "live").status_code == 200
    evaluate(client, listing_id)
    return listing_id


# ---------- the owner's list (wire contract, 051c test 1) ----------


def test_the_owner_sees_one_action_per_gap_and_the_revision(client, add_vehicle, engine):
    listing_id = live(client, add_vehicle, engine)
    view = owner_view(client, listing_id)
    assert view["evaluation_revision"] >= 1
    items = [a["item"] for a in view["badge_actions"]]
    assert len(items) == len(set(items))
    claims = action(view, "claims_history")
    assert set(claims["affected_groups"]) == {"seller.claims", "car"}
    assert claims["document_types"] == ["claims_report"]
    assert claims["allowed_choices"] == ["dismiss"]
    assert claims["missing"][0]["start"] == {"date": "2024-03-01", "precision": "month"}
    # Badge-level nudges remain for older clients.
    assert any(badge.get("nudges") for badge in view["badges"])


def test_dismiss_survives_tomorrow_reopen_and_a_verified_upload_removes_it(
    client, add_vehicle, engine, clock
):
    listing_id, [report] = submitted(client, add_vehicle, engine, documents=1)
    assert transition(client, listing_id, "live").status_code == 200
    evaluate(client, listing_id)
    view = owner_view(client, listing_id)
    claims = action(view, "claims_history")
    colours = badge_colours(engine, listing_id)

    resp = choose(client, listing_id, claims["id"], view["evaluation_revision"], "dismiss")
    assert resp.status_code == 200, resp.text
    assert action(resp.json(), "claims_history")["dismissed"] is True

    clock.advance(timedelta(days=1))
    evaluate(client, listing_id)
    tomorrow = owner_view(client, listing_id)
    assert action(tomorrow, "claims_history")["id"] == claims["id"]
    assert action(tomorrow, "claims_history")["dismissed"] is True
    assert badge_colours(engine, listing_id) == colours  # no points for a dismissal

    resp = choose(client, listing_id, claims["id"], tomorrow["evaluation_revision"], "reopen")
    assert action(resp.json(), "claims_history")["dismissed"] is False

    period = [
        field("claims_period.1.from", "2024-01-01"),
        field("claims_period.1.to", "2026-11-30"),
        field("claims_period.1.claims_count", 0),
        field("claims_period.1.basis", "official_report"),
    ]
    put_reading(client, report, "claims_report", period)
    evaluate(client, listing_id)
    after = owner_view(client, listing_id)
    assert "claims_history" not in [a["item"] for a in after["badge_actions"]]


# ---------- choices, replays and stale tabs (051c test 2) ----------


def test_a_service_gap_answer_needs_confirmation_and_re_evaluates_once(client, add_vehicle, engine):
    listing_id = live(client, add_vehicle, engine)
    view = owner_view(client, listing_id)
    gap = action(view, "routine_service")
    assert gap["kind"] == "service_gap"
    revision = view["evaluation_revision"]

    unconfirmed = choose(client, listing_id, gap["id"], revision, "missed_service")
    assert (unconfirmed.status_code, unconfirmed.json()["code"]) == (422, "confirmation_required")

    first = choose(client, listing_id, gap["id"], revision, "missed_service", confirmed=True)
    assert first.status_code == 200, first.text
    assert action(first.json(), "routine_service")["response"] == "missed_service"
    replay = choose(client, listing_id, gap["id"], revision, "missed_service", confirmed=True)
    assert replay.json() == first.json()
    assert outbox_count(engine, CHANGED) == 1


@pytest.mark.parametrize("choice", ["serviced_without_records", "stored_unused"])
def test_a_service_answer_leaves_the_gap_and_writes_no_event(client, add_vehicle, engine, choice):
    listing_id = live(client, add_vehicle, engine)
    view = owner_view(client, listing_id)
    gap = action(view, "routine_service")
    resp = choose(client, listing_id, gap["id"], view["evaluation_revision"], choice)
    assert resp.status_code == 200, resp.text
    evaluate(client, listing_id)
    assert action(owner_view(client, listing_id), "routine_service")["response"] == choice
    assert outbox_count(engine, CHANGED) == 0


def test_a_stale_tab_gets_409_and_a_double_click_one_effect(client, add_vehicle, engine):
    listing_id = live(client, add_vehicle, engine)
    view = owner_view(client, listing_id)
    gap, claims = action(view, "routine_service"), action(view, "claims_history")
    revision = view["evaluation_revision"]
    assert choose(client, listing_id, claims["id"], revision, "dismiss").status_code == 200
    again = choose(client, listing_id, claims["id"], revision, "dismiss")
    assert again.status_code == 200
    stale = choose(client, listing_id, gap["id"], revision, "stored_unused")
    assert (stale.status_code, stale.json()["code"]) == (409, "stale_badge_action")
    evaluate(client, listing_id)  # a re-evaluation also makes the old revision stale
    newer = owner_view(client, listing_id)["evaluation_revision"]
    assert newer > revision + 1


def test_errors_for_unsupported_unknown_foreign_and_signed_out(client, add_vehicle, engine):
    listing_id = live(client, add_vehicle, engine)
    view = owner_view(client, listing_id)
    claims, revision = action(view, "claims_history"), view["evaluation_revision"]

    unsupported = choose(client, listing_id, claims["id"], revision, "missed_service")
    assert (unsupported.status_code, unsupported.json()["code"]) == (422, "unsupported_choice")
    unknown = choose(client, listing_id, str(uuid.uuid4()), revision, "dismiss")
    assert (unknown.status_code, unknown.json()["code"]) == (404, "badge_action_not_found")

    sign_up(client)  # another user
    foreign = choose(client, listing_id, claims["id"], revision, "dismiss")
    assert (foreign.status_code, foreign.json()["code"]) == (404, "listing_not_found")
    client.cookies.clear()
    signed_out = choose(client, listing_id, claims["id"], revision, "dismiss")
    assert signed_out.status_code == 401


def test_a_closed_listings_actions_cannot_change(client, add_vehicle, engine):
    listing_id = live(client, add_vehicle, engine)
    view = owner_view(client, listing_id)
    claims = action(view, "claims_history")
    with Session(engine) as session:
        session.get(Listing, uuid.UUID(listing_id)).status = "closed"
        session.commit()
    closed = choose(client, listing_id, claims["id"], view["evaluation_revision"], "dismiss")
    assert (closed.status_code, closed.json()["code"]) == (409, "listing_closed")


# ---------- contradictions before publication (051c test 3) ----------


def conflicted(client, add_vehicle, engine) -> tuple[str, str]:
    """60,000 km entered, a dashboard reading 85,000, a registry floor of 30,000."""
    listing_id, [photo] = submitted(
        client, add_vehicle, engine, documents=1, mileage=60000, dated=True
    )
    put_reading(client, photo, "odometer_photo", [field("odometer", 85000)])
    return listing_id, photo


def test_current_photo_requires_review_even_without_the_setting(client, add_vehicle, engine):
    listing_id, _ = conflicted(client, add_vehicle, engine)
    assert evaluate(client, listing_id)["blocked"]["code"] == "seller_review_required"
    conflict = action(owner_view(client, listing_id), "mileage")
    assert conflict["kind"] == "seller_conflict"


def test_a_contradiction_stops_for_review_with_both_sources(
    client, add_vehicle, engine, review_before_publish
):
    listing_id, _ = conflicted(client, add_vehicle, engine)
    result = evaluate(client, listing_id)
    assert result["blocked"] == {"code": "seller_review_required", "fields": []}
    assert badge_colours(engine, listing_id) == {}  # no badge before the review
    view = owner_view(client, listing_id)
    conflict = action(view, "mileage")
    assert conflict["source_values"] == [
        {"source": "seller", "field": "mileage", "value": 60000, "document_type": None},
        {
            "source": "document",
            "field": "mileage",
            "value": 85000,
            "document_type": "odometer_photo",
        },
    ]
    assert conflict["consequence"] == "seller_red"
    assert conflict["allowed_choices"] == []


def test_a_corrected_typo_retries_cleanly(client, add_vehicle, engine, review_before_publish):
    listing_id, _ = conflicted(client, add_vehicle, engine)
    evaluate(client, listing_id)
    assert (
        transition(client, listing_id, "check_failed", "seller_review_required").status_code == 200
    )
    resp = client.patch(f"/api/v1/listings/{listing_id}", json={"mileage": 85000})
    assert resp.status_code == 200, resp.text
    submit(client, listing_id)
    assert evaluate(client, listing_id)["blocked"] is None
    assert "mileage" not in [a["item"] for a in owner_view(client, listing_id)["badge_actions"]]


def test_052_owner_corrects_without_upload_and_replays_once(
    client, add_vehicle, engine, make_client
):
    listing_id, photo = conflicted(client, add_vehicle, engine)
    evaluate(client, listing_id)
    assert transition(client, listing_id, "check_failed", "seller_review_required").is_success
    view = owner_view(client, listing_id)
    review = view["mileage_review"]
    assert review["status"] == "current" and review["photo_km"] == 85000
    path = f"/api/v1/listings/{listing_id}/mileage-review"
    body = {"token": review["token"], "source": "photo"}
    foreign = make_client()
    sign_up(foreign, email="other@example.com")
    assert foreign.put(path, json=body).status_code == 403
    assert client.put(path, json=body | {"source": "manual", "mileage": 70000}).status_code == 422
    assert client.put(path, json=body).status_code == 204
    saved = owner_view(client, listing_id)
    assert saved["mileage"] == 85000
    assert client.put(path, json=body).status_code == 204
    assert owner_view(client, listing_id)["evaluation_revision"] == saved["evaluation_revision"]
    submit(client, listing_id)
    put_reading(client, photo, "odometer_photo", [field("odometer", 85000)])
    result = evaluate(client, listing_id)
    assert result["blocked"] is None
    assert "85000 km (confirmed_by_document)" in result["card_text"]
    assert transition(client, listing_id, "live").is_success
    buyer = foreign.get(f"/api/v1/listings/{listing_id}").json()
    assert buyer["mileage"] == 85000 and "mileage_review" not in buyer
    assert "private device" not in str(buyer) and "captured_at" not in str(buyer)


def test_a_wrong_vin_keeps_its_block_and_offers_no_acknowledgement(
    client, add_vehicle, engine, review_before_publish
):
    listing_id, [licence] = submitted(client, add_vehicle, engine, documents=1)
    put_reading(
        client,
        licence,
        "vehicle_licence",
        [field("plate", "12-345-67"), field("vin", "OTHERVIN000000009")],
    )
    assert evaluate(client, listing_id)["blocked"]["code"] == "licence_mismatch"


# ---------- isolation and live rechecks (051c test 4) ----------


def test_buyers_never_receive_an_action(client, add_vehicle, engine):
    listing_id = live(client, add_vehicle, engine)
    owner = owner_view(client, listing_id)
    action_ids = [a["id"] for a in owner["badge_actions"]]
    assert action_ids
    client.cookies.clear()
    responses = [
        client.get(f"/api/v1/listings/{listing_id}").text,
        client.get("/api/v1/listings").text,
    ]
    sign_up(client)  # a signed-in buyer
    responses.append(client.get(f"/api/v1/listings/{listing_id}").text)
    for body in responses:
        assert "badge_actions" not in body
        assert "evaluation_revision" not in body
        assert not any(action_id in body for action_id in action_ids)


def test_a_late_check_is_refused_and_leaves_the_actions(client, add_vehicle, engine):
    listing_id, _ = submitted(client, add_vehicle, engine)
    evaluate(client, listing_id)
    before = owner_view(client, listing_id)
    late = client.post(f"/internal/v1/listings/{listing_id}/evaluate", params={"check_attempt": 0})
    assert (late.status_code, late.json()["code"]) == (409, "stale_check")
    after = owner_view(client, listing_id)
    assert after["badge_actions"] == before["badge_actions"]
    assert after["evaluation_revision"] == before["evaluation_revision"]


def test_a_recheck_during_bidding_neither_restarts_nor_extends_the_auction(
    client, add_vehicle, engine
):
    listing_id = live(client, add_vehicle, engine)
    ends_at = owner_view(client, listing_id)["ends_at"]
    sign_up(client)
    assert bid(client, listing_id, 50000).status_code == 201
    evaluate(client, listing_id)
    with Session(engine) as session:
        listing = session.get(Listing, uuid.UUID(listing_id))
        assert listing.status == "live"
        assert listing.ends_at == datetime.fromisoformat(ends_at)
        active = (
            select(func.count())
            .select_from(BadgeAction)
            .where(BadgeAction.listing_id == listing.id, BadgeAction.active)
        )
        assert session.scalar(active) > 0


def test_confirmed_missed_service_reaches_the_evaluator_as_the_sellers_statement(
    client, add_vehicle, engine
):
    listing_id = live(client, add_vehicle, engine)
    view = owner_view(client, listing_id)
    gap = action(view, "routine_service")
    revision = view["evaluation_revision"]
    choose(client, listing_id, gap["id"], revision, "missed_service", confirmed=True)
    with Session(engine) as session:
        [answer] = seller_answers(session, uuid.UUID(listing_id)).facts
    assert (answer.source, answer.name, answer.value) == (
        "seller",
        "service_gap_response",
        "no_service_performed",
    )
    assert answer.id != gap["id"]  # the public source never reveals the private action


def test_052_manual_floor_stale_delete_and_old_original(client, add_vehicle, engine):
    """L-16, D-7: a legacy file can be dated in place. Deletion invalidates the choice."""
    listing_id, photo = conflicted(client, add_vehicle, engine)
    evaluate(client, listing_id)
    assert transition(client, listing_id, "check_failed", "seller_review_required").is_success
    with Session(engine) as db:
        doc = db.get(Document, uuid.UUID(photo))
        doc.captured_at = doc.submitted_at = None
        db.commit()
    path = f"/api/v1/listings/{listing_id}/mileage-review"
    review = owner_view(client, listing_id)["mileage_review"]
    # 052 amendment: dated by its upload, but a file with no submission time is not fresh.
    assert review["status"] == "old" and review["can_check_original"]
    manual = {"token": review["token"], "source": "manual", "mileage": 29999}
    assert client.put(path, json=manual).json()["code"] == "mileage_below_registry"
    assert client.put(path, json=manual | {"mileage": 1000000}).status_code == 422
    assert client.put(path, json={"token": review["token"], "source": "check_original"}).is_success
    dated = owner_view(client, listing_id)["mileage_review"]
    assert dated["status"] == "current" and dated["capture_date"] == NOW.date().isoformat()
    assert client.delete(f"/api/v1/listings/{listing_id}/documents/{photo}").is_success
    assert client.put(path, json={"token": dated["token"], "source": "photo"}).status_code == 409
    fresh = owner_view(client, listing_id)["mileage_review"]
    assert client.put(path, json=manual | {"token": fresh["token"], "mileage": 70000}).is_success
    assert owner_view(client, listing_id)["mileage"] == 70000
    submit(client, listing_id)
    assert "70000 km (seller_reported)" in evaluate(client, listing_id)["card_text"]


def test_052_wrong_plate_photo_is_excluded(client, add_vehicle, engine):
    listing_id, [photo] = submitted(client, add_vehicle, engine, documents=1, dated=True)
    put_reading(
        client, photo, "odometer_photo", [field("plate", "9999999"), field("odometer", 85000)]
    )
    result = evaluate(client, listing_id)
    assert result["blocked"] is None
    assert "31000 km (seller_reported)" in result["card_text"]
