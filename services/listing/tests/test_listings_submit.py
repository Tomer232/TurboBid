"""Submit and the outbox: L-5, L-6, L-13, ADR 001 (AC-9 to AC-13)."""

from __future__ import annotations

import threading
import uuid

import pytest
from fastapi.testclient import TestClient
from listing import listings as listings_module
from listing.models import Listing, ListingStatusEvent, Outbox
from listing_testkit import close_now, create_listing, sign_up, transition
from sqlalchemy import select, text
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session


def _events(db, listing_id, to_status=None):
    q = select(ListingStatusEvent).where(ListingStatusEvent.listing_id == listing_id)
    if to_status:
        q = q.where(ListingStatusEvent.to_status == to_status)
    return db.scalars(q).all()


def _outbox(db, listing_id):
    return [
        row
        for row in db.scalars(select(Outbox)).all()
        if row.payload.get("listing_id") == str(listing_id)
    ]


def test_ac9_non_seller_gets_403_on_submit(client, make_client, add_vehicle):
    """AC-9: a user who is not the seller gets 403 not_owner on submit."""
    add_vehicle()
    sign_up(client)
    listing = create_listing(client)
    other = make_client()
    sign_up(other)
    resp = other.post(f"/api/v1/listings/{listing['id']}/submit")
    assert resp.status_code == 403
    assert resp.json()["code"] == "not_owner"


def test_submit_requires_session(client, make_client, add_vehicle):
    """Submit without a session returns 401."""
    add_vehicle()
    sign_up(client)
    listing = create_listing(client)
    resp = make_client().post(f"/api/v1/listings/{listing['id']}/submit")
    assert resp.status_code == 401


def test_ac10_submit_draft_writes_status_event_and_outbox(client, add_vehicle, db):
    """AC-10: 202, checking, one status event and one unsent listing.created outbox row."""
    add_vehicle()
    sign_up(client)
    listing = create_listing(client)
    resp = client.post(
        f"/api/v1/listings/{listing['id']}/submit", headers={"X-Request-Id": "req-ac10"}
    )
    assert resp.status_code == 202
    assert resp.json()["status"] == "checking"
    assert db.get(Listing, listing["id"]).status == "checking"
    submitted = _events(db, listing["id"], "checking")
    assert len(submitted) == 1
    assert submitted[0].from_status == "draft"
    assert submitted[0].reason == {"code": "submitted"}
    rows = _outbox(db, listing["id"])
    assert len(rows) == 1
    event = rows[0]
    assert event.event_type == "listing.created"
    assert event.sent_at is None
    assert set(event.payload) == {
        "event_id",
        "listing_id",
        "plate",
        "check_attempt",
        "request_id",
        "occurred_at",
    }
    assert event.payload["event_id"] == str(event.id)
    assert event.payload["plate"] == "1234567"
    assert event.payload["request_id"] == "req-ac10"


def test_ac11_outbox_failure_rolls_back_status(app, client, add_vehicle, db, engine):
    """AC-11: if the outbox insert fails, the listing stays draft (one transaction)."""
    add_vehicle()
    sign_up(client)
    listing = create_listing(client)
    with engine.begin() as conn:
        conn.execute(
            text(
                "CREATE FUNCTION listing.fail_outbox() RETURNS trigger LANGUAGE plpgsql AS "
                "$$ BEGIN RAISE EXCEPTION 'outbox unavailable (test)'; END $$"
            )
        )
        conn.execute(
            text(
                "CREATE TRIGGER fail_outbox BEFORE INSERT ON listing.outbox "
                "FOR EACH ROW EXECUTE FUNCTION listing.fail_outbox()"
            )
        )
    try:
        resp = client.post(f"/api/v1/listings/{listing['id']}/submit")
    finally:
        with engine.begin() as conn:
            conn.execute(text("DROP TRIGGER fail_outbox ON listing.outbox"))
            conn.execute(text("DROP FUNCTION listing.fail_outbox()"))
    assert resp.status_code == 500
    assert resp.headers["content-type"].startswith("application/problem+json")
    assert resp.json()["code"] == "internal_error"
    assert "outbox unavailable" not in resp.text  # no internals in the response (NF-1)
    db.expire_all()
    assert db.get(Listing, listing["id"]).status == "draft"
    assert _events(db, listing["id"], "checking") == []
    assert _outbox(db, listing["id"]) == []


@pytest.mark.parametrize("status", ["checking", "live", "closed"])
def test_ac12_submit_from_wrong_status_returns_409(client, add_vehicle, engine, status):
    """AC-12: submit on checking, live or closed returns 409 invalid_transition."""
    add_vehicle()
    sign_up(client)
    listing = create_listing(client)
    client.post(f"/api/v1/listings/{listing['id']}/submit")
    if status in ("live", "closed"):
        transition(client, listing["id"], "live")
    if status == "closed":
        close_now(client, engine, listing["id"])
    resp = client.post(f"/api/v1/listings/{listing['id']}/submit")
    assert resp.status_code == 409
    assert resp.json()["code"] == "invalid_transition"


def test_ac13_second_listing_of_same_plate_returns_409(client, make_client, add_vehicle, db):
    """AC-13: with a plate in checking, submitting another draft of it -> 409."""
    add_vehicle()
    sign_up(client)
    first = create_listing(client)
    other = make_client()
    sign_up(other)
    second = create_listing(other)  # drafts do not block (L-13)
    assert client.post(f"/api/v1/listings/{first['id']}/submit").status_code == 202
    resp = other.post(f"/api/v1/listings/{second['id']}/submit")
    assert resp.status_code == 409
    assert resp.json()["code"] == "plate_already_listed"
    assert db.get(Listing, second["id"]).status == "draft"
    assert _outbox(db, second["id"]) == []


def test_ac13_database_enforces_plate_lock_without_precheck(
    client, make_client, add_vehicle, monkeypatch
):
    """AC-13: with the pre-check disabled, the unique index alone returns 409."""
    add_vehicle()
    sign_up(client)
    first = create_listing(client)
    other = make_client()
    sign_up(other)
    second = create_listing(other)
    monkeypatch.setattr(listings_module, "_plate_taken", lambda *a, **k: False)
    assert client.post(f"/api/v1/listings/{first['id']}/submit").status_code == 202
    resp = other.post(f"/api/v1/listings/{second['id']}/submit")
    assert resp.status_code == 409
    assert resp.json()["code"] == "plate_already_listed"


def test_ac13_index_rejects_two_active_rows(client, make_client, add_vehicle, engine):
    """AC-13: the partial unique index rejects a second checking/live row for a plate. The
    drafts are two sellers', since one seller has one open listing per car (spec 024 SL-2)."""
    add_vehicle()
    sign_up(client)
    a = create_listing(client)
    other = make_client()
    sign_up(other)
    b = create_listing(other)
    with Session(engine) as s:
        s.execute(
            text("UPDATE listing.listings SET status='checking' WHERE id=:id"), {"id": a["id"]}
        )
        s.commit()
        with pytest.raises(IntegrityError):
            s.execute(
                text("UPDATE listing.listings SET status='live' WHERE id=:id"), {"id": b["id"]}
            )
            s.commit()


def test_ac13_simultaneous_submits_one_wins(app, client, make_client, add_vehicle, db):
    """AC-13: two simultaneous submits of two drafts with one plate -> exactly one checking."""
    add_vehicle()
    sellers: list[TestClient] = []
    ids = []
    for _ in range(2):
        c = make_client()
        sign_up(c)
        ids.append(create_listing(c)["id"])
        sellers.append(c)
    barrier = threading.Barrier(2)
    results: dict[int, int] = {}

    def submit(i: int) -> None:
        barrier.wait()
        results[i] = sellers[i].post(f"/api/v1/listings/{ids[i]}/submit").status_code

    for _ in range(5):  # repeat to give the race a real chance
        threads = [threading.Thread(target=submit, args=(i,)) for i in range(2)]
        for t in threads:
            t.start()
        for t in threads:
            t.join()
        assert sorted(results.values()) == [202, 409], results
        db.expire_all()
        statuses = sorted(db.get(Listing, uuid.UUID(i)).status for i in ids)
        assert statuses == ["checking", "draft"]
        # Reset for the next round: move the checking one back to draft directly.
        db.execute(text("UPDATE listing.listings SET status='draft' WHERE status='checking'"))
        db.commit()
        results.clear()


def test_ac16_resubmit_from_check_failed(client, add_vehicle, db):
    """AC-16 / L-6.a: from check_failed the seller can submit again and reaches checking."""
    add_vehicle()
    sign_up(client)
    listing = create_listing(client)
    client.post(f"/api/v1/listings/{listing['id']}/submit")
    transition(client, listing["id"], "check_failed", code="document_unreadable")
    resp = client.post(f"/api/v1/listings/{listing['id']}/submit")
    assert resp.status_code == 202
    assert resp.json()["status"] == "checking"
    assert resp.json()["status_reason"] is None
    # Two submits, and the failed check between them (spec 009 NA-2).
    event_types = sorted(row.event_type for row in _outbox(db, listing["id"]))
    assert event_types == ["listing.check_failed", "listing.created", "listing.created"]
