"""Internal status transitions: L-4, L-5 (AC-15, AC-16)."""

from __future__ import annotations

from datetime import UTC, datetime, timedelta

import pytest
from listing.models import Listing, ListingStatusEvent
from listing_testkit import create_listing, sign_up, transition
from sqlalchemy import select


def _ts(value: str) -> datetime:
    return datetime.fromisoformat(value)


@pytest.mark.parametrize(
    ("duration", "delta"),
    [("10m", timedelta(minutes=10)), ("1h", timedelta(hours=1)), ("7d", timedelta(days=7))],
)
def test_ac15_checking_to_live_sets_ends_at(client, add_vehicle, duration, delta):
    """AC-15 / L-4.a: checking -> live sets ends_at to now plus the duration."""
    add_vehicle()
    sign_up(client)
    listing = create_listing(client, duration=duration)
    client.post(f"/api/v1/listings/{listing['id']}/submit")
    before = datetime.now(UTC)
    resp = transition(client, listing["id"], "live")
    assert resp.status_code == 200
    ends_at = _ts(resp.json()["ends_at"])
    assert abs(ends_at - (before + delta)) < timedelta(seconds=5)


def test_ac15_draft_to_live_is_invalid(client, add_vehicle):
    """AC-15: draft -> live returns 409 invalid_transition."""
    add_vehicle()
    sign_up(client)
    listing = create_listing(client)
    resp = transition(client, listing["id"], "live")
    assert resp.status_code == 409
    assert resp.json()["code"] == "invalid_transition"


def test_ac15_repeat_live_is_idempotent(client, add_vehicle, db):
    """AC-15: repeating checking -> live on a live listing returns 200, ends_at unchanged."""
    add_vehicle()
    sign_up(client)
    listing = create_listing(client)
    client.post(f"/api/v1/listings/{listing['id']}/submit")
    first = transition(client, listing["id"], "live").json()
    again = transition(client, listing["id"], "live")
    assert again.status_code == 200
    assert again.json()["ends_at"] == first["ends_at"]
    events = db.scalars(
        select(ListingStatusEvent).where(
            ListingStatusEvent.listing_id == listing["id"], ListingStatusEvent.to_status == "live"
        )
    ).all()
    assert len(events) == 1


def test_l5a_allowed_and_forbidden_internal_transitions(client, add_vehicle):
    """L-5.a: only the diagram's transitions are allowed."""
    add_vehicle()
    sign_up(client)
    listing = create_listing(client)
    lid = listing["id"]
    assert transition(client, lid, "check_failed").status_code == 409  # draft -> check_failed
    assert transition(client, lid, "closed").status_code == 409  # draft -> closed
    client.post(f"/api/v1/listings/{lid}/submit")
    assert transition(client, lid, "closed").status_code == 409  # checking -> closed
    assert transition(client, lid, "live").status_code == 200
    assert transition(client, lid, "check_failed").status_code == 409  # live -> check_failed
    assert transition(client, lid, "closed").status_code == 200
    assert transition(client, lid, "live").status_code == 409  # closed -> live
    assert transition(client, lid, "closed").status_code == 200  # repeat is a no-op


def test_l5a_every_transition_is_recorded(client, add_vehicle, db):
    """L-5.a: each transition inserts a status event with old, new, reason and time."""
    add_vehicle()
    sign_up(client)
    lid = create_listing(client)["id"]
    client.post(f"/api/v1/listings/{lid}/submit")
    transition(client, lid, "live", code="checks_passed")
    transition(client, lid, "closed", code="auction_ended")
    events = db.scalars(
        select(ListingStatusEvent)
        .where(ListingStatusEvent.listing_id == lid)
        .order_by(ListingStatusEvent.created_at)
    ).all()
    assert [(e.from_status, e.to_status) for e in events] == [
        (None, "draft"),
        ("draft", "checking"),
        ("checking", "live"),
        ("live", "closed"),
    ]
    assert events[2].reason["code"] == "checks_passed"
    assert all(e.created_at is not None for e in events)


def test_ac16_check_failed_reason_shown_to_seller(client, make_client, add_vehicle, db):
    """AC-16: check_failed stores the reason; the seller sees it as status_reason."""
    add_vehicle()
    sign_up(client)
    lid = create_listing(client)["id"]
    client.post(f"/api/v1/listings/{lid}/submit")
    reason = {
        "code": "vin_mismatch",
        "message": "VIN on the document differs from the registry",
        "details": {"document": "licence", "field": "vin"},
    }
    resp = client.post(
        f"/internal/v1/listings/{lid}/transitions", json={"to": "check_failed", "reason": reason}
    )
    assert resp.status_code == 200
    assert db.get(Listing, lid).status_reason == reason
    seen = client.get(f"/api/v1/listings/{lid}").json()
    assert seen["status"] == "check_failed"
    assert seen["status_reason"] == reason
    mine = client.get("/api/v1/users/me/listings").json()["items"][0]
    assert mine["status_reason"] == reason
    # Not visible to anyone else at all (L-V).
    assert make_client().get(f"/api/v1/listings/{lid}").status_code == 404
    # Seller can submit again and reaches checking.
    again = client.post(f"/api/v1/listings/{lid}/submit")
    assert again.status_code == 202
    assert again.json()["status"] == "checking"


def test_transition_unknown_listing_and_bad_body(client):
    """Internal route: 404 listing_not_found, and 422 for a bad `to` or reason."""
    missing = "00000000-0000-0000-0000-000000000000"
    resp = transition(client, missing, "live")
    assert resp.status_code == 404
    assert resp.json()["code"] == "listing_not_found"
    bad = client.post(
        f"/internal/v1/listings/{missing}/transitions",
        json={"to": "checking", "reason": {"code": "x"}},
    )
    assert bad.status_code == 422
    no_reason = client.post(f"/internal/v1/listings/{missing}/transitions", json={"to": "live"})
    assert no_reason.status_code == 422
