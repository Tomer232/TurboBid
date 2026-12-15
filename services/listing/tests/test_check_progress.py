"""Spec 016a: check progress (C-15), model statistics (C-19) and stuck listings (NF-8)."""

from __future__ import annotations

import uuid
from dataclasses import replace
from datetime import UTC, date, datetime, timedelta

import pytest
from comparison_testkit import add_published_stats
from fastapi.testclient import TestClient
from listing.freshness import today_utc
from listing.models import Document, Listing, ModelStats
from listing.schemas import ListingDocumentOut
from listing_testkit import (
    add_document,
    create_listing,
    make_live,
    pdf_bytes,
    sign_up,
    transition,
)
from sqlalchemy import delete, event, update
from sqlalchemy.orm import Session

STUCK_CHECKING = "/internal/v1/listings/stuck-checking"
MODEL_KEY = {"make_code": "413", "model_code": "1092", "year": 2019}  # listing_testkit's car


def check_status_path(document_id: str) -> str:
    return f"/internal/v1/documents/{document_id}/check-status"


def seller_documents(client: TestClient, listing_id: str) -> dict[str, str]:
    """Each document's check_status, by id, as the seller sees it."""
    listing = client.get(f"/api/v1/listings/{listing_id}").json()
    return {document["id"]: document["check_status"] for document in listing["documents"]}


def draft_with_documents(client: TestClient, count: int = 2) -> tuple[str, list[str]]:
    listing_id = create_listing(client)["id"]
    ids = []
    for seed in range(count):
        resp = add_document(client, listing_id, pdf_bytes(seed=seed), f"doc{seed}.pdf")
        assert resp.status_code == 201, resp.text
        ids.append(resp.json()["id"])
    return listing_id, ids


def submit(client: TestClient, listing_id: str) -> None:
    assert client.post(f"/api/v1/listings/{listing_id}/submit").status_code == 202


# ---------- AC-1 / CP-1, CP-3: each document's progress ----------


def test_016_ac1_submit_sets_every_document_pending(client, add_vehicle):
    """AC-1 / CP-1: submit sets every document of the listing `pending`."""
    add_vehicle()
    sign_up(client)
    listing_id, ids = draft_with_documents(client)
    client.put(check_status_path(ids[0]), json={"status": "done"})
    submit(client, listing_id)
    assert seller_documents(client, listing_id) == dict.fromkeys(ids, "pending")


def test_016_ac1_retry_after_a_failed_check_sets_every_document_pending(client, add_vehicle):
    """AC-1 / CP-1: submitting again after `check_failed` starts every document again."""
    add_vehicle()
    sign_up(client)
    listing_id, ids = draft_with_documents(client)
    submit(client, listing_id)
    client.put(check_status_path(ids[0]), json={"status": "done"})
    client.put(check_status_path(ids[1]), json={"status": "failed"})
    assert transition(client, listing_id, "check_failed", "ai_unavailable").status_code == 200
    submit(client, listing_id)
    assert seller_documents(client, listing_id) == dict.fromkeys(ids, "pending")


def test_016_cp1_a_document_added_to_a_live_listing_starts_pending(client, add_vehicle):
    """CP-1: a document added to a live listing waits to be read."""
    add_vehicle()
    sign_up(client)
    listing_id = make_live(client)["id"]
    document = add_document(client, listing_id, pdf_bytes(seed=9)).json()
    assert seller_documents(client, listing_id) == {document["id"]: "pending"}


def test_016_ac1_put_check_status_moves_it_and_repeating_is_a_no_op(client, add_vehicle):
    """AC-1 / CP-2's route: `reading`, then `done`; the same value again changes nothing."""
    add_vehicle()
    sign_up(client)
    listing_id, (first, second) = draft_with_documents(client)
    submit(client, listing_id)
    for status in ("reading", "reading", "done", "done"):
        resp = client.put(check_status_path(first), json={"status": status})
        assert (resp.status_code, resp.json()) == (200, {"status": status})
    assert seller_documents(client, listing_id) == {first: "done", second: "pending"}


def test_016_put_check_status_unknown_document_is_404(client):
    resp = client.put(check_status_path(str(uuid.uuid4())), json={"status": "reading"})
    assert (resp.status_code, resp.json()["code"]) == (404, "document_not_found")


@pytest.mark.parametrize("body", [{"status": "read"}, {}, {"status": "done", "extra": 1}])
def test_016_put_check_status_rejects_a_bad_body(client, add_vehicle, body):
    add_vehicle()
    sign_up(client)
    _listing_id, (document_id, _other) = draft_with_documents(client)
    resp = client.put(check_status_path(document_id), json=body)
    assert (resp.status_code, resp.json()["code"]) == (422, "validation_error")


def test_016_ac1_public_view_has_no_check_status(client, make_client, add_vehicle, db: Session):
    """AC-1 / CP-3: buyers see a read document without its check progress."""
    add_vehicle()
    sign_up(client)
    listing_id, (document_id, _other) = draft_with_documents(client)
    submit(client, listing_id)
    db.execute(
        update(Document)
        .where(Document.id == document_id)
        .values(
            status="read",
            document_type="garage_invoice",
            read_method="text",
            issue_date=date(2026, 12, 1),
            issue_date_found=True,
            check_status="done",
        )
    )
    db.commit()
    assert transition(client, listing_id, "live").status_code == 200
    public = make_client().get(f"/api/v1/listings/{listing_id}").json()
    assert [document["id"] for document in public["documents"]] == [document_id]
    assert "check_status" not in public["documents"][0]
    assert "check_status" not in ListingDocumentOut.model_fields


# ---------- AC-4 / MS-1: the model's statistics beside the badges ----------


def drop_model_key(db: Session, listing_id: str) -> None:
    """As for a personal import: the registry card has no model code."""
    listing = db.get(Listing, listing_id)
    listing.car = {**listing.car, "model_code": None}
    db.commit()


def add_legacy_model_stats(db: Session) -> None:
    """A row as spec 016 built it, before spec 060: no cohort and no data date."""
    db.add(
        ModelStats(
            **MODEL_KEY,
            car_count=1234,
            recall_campaigns=2,
            median_last_test_km=61000,
            leasing_or_rental_share=0.25,
            median_owner_count=1.5,
            built_at=datetime(2026, 12, 5, 3, 0, tzinfo=UTC),
        )
    )
    db.commit()


def test_016_ac4_060_ac4_both_views_carry_the_comparison(client, make_client, add_vehicle, engine):
    """AC-4 / MS-1, spec 060 RI-4: a listing whose model key has a current publication
    carries it, public and seller, with denominators; a variant under 30 shows no count."""
    add_vehicle()
    sign_up(client)
    published = add_published_stats(engine, today_utc(), variant_car_count=12)
    listing_id = make_live(client)["id"]
    for viewer in (client, make_client()):
        stats = viewer.get(f"/api/v1/listings/{listing_id}").json()["model_stats"]
        assert datetime.fromisoformat(stats.pop("built_at")) == published["built_at"]
        assert stats["data_date"] == today_utc().isoformat()
        assert stats["variant_car_count"] is None
        assert (stats["commercial_name"], stats["car_count"]) == ("COROLLA", 1234)
        assert stats["km_unavailable_count"] == 1234 - 1100 - 20
        assert (stats["leasing_or_rental_count"], stats["mileage_row_count"]) == (287, 1150)
        assert (stats["colour_code"], stats["colour_count"], stats["colour_recognized"]) == (
            "white",
            500,
            1200,
        )


def test_016_ac4_a_model_without_statistics_has_null(client, make_client, add_vehicle, engine):
    """AC-4 / MS-1: another year of the model has no statistics: null in both views."""
    add_vehicle()
    sign_up(client)
    add_published_stats(engine, today_utc(), year=2018)
    listing_id = make_live(client)["id"]
    for viewer in (client, make_client()):
        assert viewer.get(f"/api/v1/listings/{listing_id}").json()["model_stats"] is None


def test_016_ac4_a_car_without_a_model_key_has_null(client, add_vehicle, db, engine):
    """AC-4 / MS-1: a personal import has no model key, so no statistics."""
    add_vehicle()
    sign_up(client)
    add_published_stats(engine, today_utc())
    listing_id = make_live(client)["id"]
    drop_model_key(db, listing_id)
    assert client.get(f"/api/v1/listings/{listing_id}").json()["model_stats"] is None


def test_060_ac4_legacy_and_expired_rows_are_withheld(client, add_vehicle, db, engine):
    """Spec 060 RI-4 (revises 016 AC-4): a pre-060 row and a publication older than the
    stale-days policy both read as no statistics, never as fresh ones."""
    add_vehicle()
    sign_up(client)
    listing_id = make_live(client)["id"]
    add_legacy_model_stats(db)
    assert client.get(f"/api/v1/listings/{listing_id}").json()["model_stats"] is None
    db.execute(delete(ModelStats))
    db.commit()
    add_published_stats(engine, today_utc() - timedelta(days=4))
    assert client.get(f"/api/v1/listings/{listing_id}").json()["model_stats"] is None


def test_060_ac5_detail_read_makes_one_stats_lookup(client, make_client, add_vehicle, engine):
    """AC5: a detail read touches registry.model_stats once, by primary key, and never the
    aggregate history."""
    add_vehicle()
    sign_up(client)
    add_published_stats(engine, today_utc())
    listing_id = make_live(client)["id"]
    statements: list[str] = []

    def record(conn, cursor, statement, *args) -> None:
        statements.append(statement)

    event.listen(engine, "before_cursor_execute", record)
    try:
        assert make_client().get(f"/api/v1/listings/{listing_id}").json()["model_stats"]
    finally:
        event.remove(engine, "before_cursor_execute", record)
    stats_reads = [s for s in statements if "registry.model_stats" in s]
    assert len(stats_reads) == 1 and "WHERE registry.model_stats.make_code" in stats_reads[0]
    assert not [s for s in statements if "model_cohort_history" in s]


# ---------- MS-3's input: the internal listing carries its model key ----------


def test_016_internal_listing_carries_the_model_key(client, add_vehicle, db):
    """Section 4: `GET /internal/v1/listings/{id}` gains `model_key`, null without one."""
    add_vehicle()
    sign_up(client)
    listing_id = make_live(client)["id"]
    internal = client.get(f"/internal/v1/listings/{listing_id}").json()
    assert internal["model_key"] == MODEL_KEY
    drop_model_key(db, listing_id)
    assert client.get(f"/internal/v1/listings/{listing_id}").json()["model_key"] is None


# ---------- AC-7 / SK-1, SK-3: stuck listings ----------


def test_016_ac7_listing_checking_for_11_minutes_is_stuck_and_9_is_not(client, add_vehicle, clock):
    """AC-7 / SK-1: measured from the last status change, against CHECK_TIMEOUT_MINUTES."""
    add_vehicle("1234567")
    add_vehicle("7654321")
    sign_up(client)
    old = create_listing(client, "1234567")["id"]
    recent = create_listing(client, "7654321")["id"]
    submit(client, old)
    clock.advance(timedelta(minutes=2))
    submit(client, recent)
    clock.advance(timedelta(minutes=9))
    assert client.get(STUCK_CHECKING).json() == {"listing_ids": [old]}


def test_016_sk1_only_checking_listings_are_stuck(client, add_vehicle, clock):
    """SK-1: a live or failed listing is never stuck, however old its last change."""
    add_vehicle("1234567")
    add_vehicle("7654321")
    sign_up(client)
    make_live(client, "1234567")
    failed = create_listing(client, "7654321")["id"]
    submit(client, failed)
    transition(client, failed, "check_failed", "ai_unavailable")
    clock.advance(timedelta(hours=1))
    assert client.get(STUCK_CHECKING).json() == {"listing_ids": []}


def test_016_sk1_the_threshold_is_the_setting(client, app, add_vehicle, clock):
    """SK-1: CHECK_TIMEOUT_MINUTES, not a constant, decides."""
    add_vehicle()
    sign_up(client)
    listing_id = create_listing(client)["id"]
    submit(client, listing_id)
    clock.advance(timedelta(minutes=6))
    assert client.get(STUCK_CHECKING).json() == {"listing_ids": []}
    original = app.state.settings
    app.state.settings = replace(original, check_timeout_minutes=5)
    try:
        assert client.get(STUCK_CHECKING).json() == {"listing_ids": [listing_id]}
    finally:
        app.state.settings = original


def test_016_ac7_late_check_result_after_a_timeout_is_409(client, add_vehicle):
    """AC-7 / SK-3: once timed out, a check that finishes late cannot make it live."""
    add_vehicle()
    sign_up(client)
    listing_id = create_listing(client)["id"]
    submit(client, listing_id)
    assert transition(client, listing_id, "check_failed", "check_timeout").status_code == 200
    late = transition(client, listing_id, "live")
    assert (late.status_code, late.json()["code"]) == (409, "invalid_transition")
    listing = client.get(f"/api/v1/listings/{listing_id}").json()
    assert (listing["status"], listing["status_reason"]["code"]) == (
        "check_failed",
        "check_timeout",
    )


@pytest.mark.parametrize(("locale", "word"), [("en", "too long"), ("he", "יותר מדי זמן")])
def test_016_sk2_check_timeout_email_has_its_own_sentence(client, add_vehicle, locale, word):
    """SK-2: the `check_failed` email words `check_timeout` (009's catalogue, both locales)."""
    add_vehicle()
    seller = sign_up(client, locale=locale)
    listing_id = create_listing(client)["id"]
    submit(client, listing_id)
    transition(client, listing_id, "check_failed", "check_timeout")
    resp = client.post(
        "/internal/v1/notifications",
        json={
            "event_id": str(uuid.uuid4()),
            "user_id": seller["id"],
            "kind": "check_failed",
            "listing_id": listing_id,
            "params": {},
        },
    )
    assert resp.status_code == 201, resp.text
    assert word in resp.json()["body"]
