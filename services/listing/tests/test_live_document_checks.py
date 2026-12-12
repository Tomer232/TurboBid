"""Spec 027 (D-4 through D-15, O-10 through O-13): live jobs use the stored file."""

from __future__ import annotations

import uuid
from concurrent.futures import ThreadPoolExecutor
from datetime import UTC, datetime, timedelta
from typing import Any

import pytest
from fastapi.testclient import TestClient
from listing.badge_catalogue_upgrade import refresh_badge_catalogue
from listing.live_documents import CHECK_DEADLINE, RUN_LEASE
from listing.models import Badge, Fact, Outbox
from listing_testkit import (
    FILES_BUCKET,
    FakeClock,
    add_document,
    close_now,
    create_listing,
    dashboard_photo,
    make_live,
    object_keys,
    pdf_bytes,
    sign_up,
    transition,
)
from sqlalchemy import select, text, update
from sqlalchemy.orm import Session


def upload_live(client: TestClient, add_vehicle: Any) -> tuple[str, dict[str, Any]]:
    add_vehicle()
    sign_up(client)
    listing_id = make_live(client)["id"]
    upload = add_document(client, listing_id, pdf_bytes())
    assert upload.status_code == 201, upload.text
    return listing_id, upload.json()


def check_path(listing_id: str, document_id: str, attempt: int) -> str:
    return f"/internal/v1/listings/{listing_id}/documents/{document_id}/checks/{attempt}"


def recheck_path(listing_id: str, document_id: str) -> str:
    return f"/api/v1/listings/{listing_id}/documents/{document_id}/recheck"


def complete_reading(
    client: TestClient,
    path: str,
    run: str,
    document_id: str,
    reading: dict[str, Any],
) -> str:
    revision = str(uuid.uuid4())
    result = client.put(
        path + "/result",
        json={"run": run, "revision": revision, "reading": {"document_id": document_id, **reading}},
    )
    assert result.status_code == 200, result.text
    assert result.json()["revision"] == revision
    return revision


def start_check(client: TestClient, path: str) -> str:
    run = str(uuid.uuid4())
    started = client.post(path + "/start", json={"run": run})
    assert started.status_code == 200, started.text
    assert started.json() == {"status": "reading", "revision": None}
    return run


def listing_changes(db: Session) -> list[dict[str, Any]]:
    rows = db.scalars(select(Outbox).where(Outbox.event_type == "listing.changed")).all()
    return [row.payload for row in rows]


CLAIMS_READING = {"outcome": "read", "document_type": "claims_report"}
UNREADABLE = {"outcome": "unreadable", "unreadable_reason": "empty"}
LICENCE_READING = {
    "outcome": "read",
    "document_type": "vehicle_licence",
    "fields": [
        {"name": name, "value": value, "quote": str(value), "page": 1, "status": "verified"}
        for name, value in (
            ("plate", "1234567"),
            ("vin", "TESTVIN0000000001"),
            ("model", "COROLLA"),
            ("year", 2019),
            ("validity_date", "2026-05-09"),
        )
    ],
}


def test_035_ac6_newly_read_document_is_announced_once(
    client: TestClient, add_vehicle: Any, db: Session
) -> None:
    listing_id, document = upload_live(client, add_vehicle)
    document_id = document["id"]
    reading_path = check_path(listing_id, document_id, 1)
    complete_reading(
        client, reading_path, start_check(client, reading_path), document_id, UNREADABLE
    )
    assert listing_changes(db) == []
    for attempt in (2, 3):
        assert client.post(recheck_path(listing_id, document_id)).status_code == 202
        reading_path = check_path(listing_id, document_id, attempt)
        complete_reading(
            client, reading_path, start_check(client, reading_path), document_id, CLAIMS_READING
        )
        [change] = listing_changes(db)
        assert change["listing_id"] == listing_id
        assert change["documents_added"] == ["claims_report"]
        assert change["documents_removed"] == []
        assert change["event_id"] and change["request_id"] and change["occurred_at"]


def test_037b_mg2_upgrade_reread_announces_badge_changes_without_a_document_addition(
    client: TestClient, add_vehicle: Any, db: Session, clock: FakeClock
) -> None:
    clock.set(datetime(2026, 12, 9, tzinfo=UTC))
    listing_id, document = upload_live(client, add_vehicle)
    document_id = document["id"]

    def finish(attempt: int, reading: dict[str, Any]) -> None:
        path = check_path(listing_id, document_id, attempt)
        complete_reading(client, path, start_check(client, path), document_id, reading)

    finish(1, CLAIMS_READING)
    [added] = listing_changes(db)
    assert added["documents_added"] == ["claims_report"]

    db.execute(text("INSERT INTO listing.badge_catalogue_upgrade (id) VALUES (1)"))
    refresh_badge_catalogue(db, clock())
    db.commit()
    [upgrade_job] = db.scalars(select(Outbox).where(Outbox.event_type == "document.recheck"))
    assert upgrade_job.payload["catalogue_reread"] is True
    finish(
        2,
        {
            **CLAIMS_READING,
            "fields": [
                {
                    "name": "claim.1.damage_type",
                    "value": "partial",
                    "quote": "Partial damage",
                    "page": 1,
                    "status": "verified",
                }
            ],
        },
    )
    [changed] = [event for event in listing_changes(db) if event != added]
    assert changed["documents_added"] == []
    assert changed["badge_changes"] == [{"badge": "car", "from": "grey", "to": "yellow"}]

    for attempt, reading in ((3, UNREADABLE), (4, CLAIMS_READING)):
        assert client.post(recheck_path(listing_id, document_id)).status_code == 202
        finish(attempt, reading)
    assert sum(event["documents_added"] == ["claims_report"] for event in listing_changes(db)) == 2


@pytest.mark.parametrize("removal", ["delete", "unreadable", "other_car"])
def test_035_ac7_document_removal_and_badge_change_share_one_event(
    client: TestClient, add_vehicle: Any, db: Session, removal: str, clock
) -> None:
    clock.set(datetime(2026, 12, 9, tzinfo=UTC))
    listing_id, document = upload_live(client, add_vehicle)
    for name, value in (("last_owner_since", "2026-11"), ("last_test_km", 80000)):
        db.add(
            Fact(
                id=uuid.uuid4(),
                listing_id=listing_id,
                source="registry",
                name=name,
                value=value,
                status="verified",
                as_of=clock().date(),
            )
        )
    db.commit()
    photo_id = add_document(client, listing_id, dashboard_photo(clock())).json()["id"]
    path = check_path(listing_id, photo_id, 1)
    complete_reading(
        client,
        path,
        start_check(client, path),
        photo_id,
        {
            "outcome": "read",
            "document_type": "odometer_photo",
            "read_method": "image",
            "fields": [
                {
                    "name": "odometer",
                    "value": 85000,
                    "quote": "85000",
                    "page": 1,
                    "status": "verified",
                }
            ],
        },
    )
    [photo] = listing_changes(db)
    assert photo["documents_added"] == ["odometer_photo"]
    document_id = document["id"]
    reading_path = check_path(listing_id, document_id, 1)
    complete_reading(
        client, reading_path, start_check(client, reading_path), document_id, LICENCE_READING
    )
    [added] = [event for event in listing_changes(db) if event != photo]
    assert added["documents_added"] == ["vehicle_licence"]

    assert client.post(recheck_path(listing_id, document_id)).status_code == 202
    reading_path = check_path(listing_id, document_id, 2)
    failed = client.put(
        reading_path + "/result",
        json={"run": start_check(client, reading_path), "failure": "service_failure"},
    )
    assert failed.status_code == 200
    assert [event for event in listing_changes(db) if event != photo] == [added]

    if removal == "delete":
        assert (
            client.delete(f"/api/v1/listings/{listing_id}/documents/{document_id}").status_code
            == 204
        )
    else:
        assert client.post(recheck_path(listing_id, document_id)).status_code == 202
        reading_path = check_path(listing_id, document_id, 3)
        reading = (
            UNREADABLE if removal == "unreadable" else {**CLAIMS_READING, "outcome": "other_car"}
        )
        complete_reading(
            client, reading_path, start_check(client, reading_path), document_id, reading
        )
    (removed,) = [event for event in listing_changes(db) if event not in (photo, added)]
    assert removed["documents_removed"] == ["vehicle_licence"]
    assert removed["documents_added"] == []
    assert removed["badge_changes"] == [{"badge": "seller", "from": "green", "to": "yellow"}]


def test_035_ac7_removing_an_unread_document_is_silent(
    client: TestClient, add_vehicle: Any, db: Session
) -> None:
    listing_id, document = upload_live(client, add_vehicle)
    assert (
        client.delete(f"/api/v1/listings/{listing_id}/documents/{document['id']}").status_code
        == 204
    )
    assert listing_changes(db) == []


def test_035_ac8_live_evaluation_only_announces_changed_colours(
    client: TestClient, add_vehicle: Any, db: Session
) -> None:
    listing_id, _ = upload_live(client, add_vehicle)
    path = f"/internal/v1/listings/{listing_id}/evaluate"
    assert client.post(path).status_code == 200
    assert listing_changes(db) == []
    db.execute(
        update(Badge)
        .where(Badge.listing_id == listing_id, Badge.badge == "seller")
        .values(colour="green")
    )
    db.commit()
    for _ in range(2):
        assert client.post(path).status_code == 200
        [change] = listing_changes(db)
        assert change["badge_changes"] == [{"badge": "seller", "from": "green", "to": "yellow"}]
        assert change["documents_added"] == change["documents_removed"] == []


def test_035_ac9_draft_to_live_does_not_announce_evidence(
    client: TestClient, add_vehicle: Any, db: Session
) -> None:
    add_vehicle()
    sign_up(client)
    listing_id = create_listing(client)["id"]
    draft = add_document(client, listing_id, pdf_bytes()).json()["id"]
    assert client.delete(f"/api/v1/listings/{listing_id}/documents/{draft}").status_code == 204
    document_id = add_document(client, listing_id, pdf_bytes()).json()["id"]
    assert client.post(f"/api/v1/listings/{listing_id}/submit").status_code == 202
    reading = {"document_id": document_id, **CLAIMS_READING}
    assert (
        client.put(f"/internal/v1/documents/{document_id}/reading", json=reading).status_code == 200
    )
    assert client.post(f"/internal/v1/listings/{listing_id}/evaluate").status_code == 200
    assert transition(client, listing_id, "live").status_code == 200
    assert listing_changes(db) == []


def test_recheck_blocks_other_users_drafts_closed_and_missing_objects(
    client,
    make_client,
    add_vehicle,
    aws,
    engine,
) -> None:
    listing_id, document = upload_live(client, add_vehicle)
    path = recheck_path(listing_id, document["id"])
    visitor = make_client()
    assert visitor.post(path).status_code == 401
    sign_up(visitor)
    assert visitor.post(path).json()["code"] == "not_owner"
    assert (
        client.post(recheck_path(listing_id, str(uuid.uuid4()))).json()["code"]
        == "document_not_found"
    )

    add_vehicle("2222222")
    draft = create_listing(client, "2222222")["id"]
    draft_document = add_document(client, draft, pdf_bytes()).json()["id"]
    assert (
        client.post(recheck_path(draft, draft_document)).json()["code"]
        == "document_recheck_requires_live"
    )
    assert (
        client.post(recheck_path(listing_id, draft_document)).json()["code"] == "document_not_found"
    )

    original = check_path(listing_id, document["id"], 1)
    run = start_check(client, original)
    assert (
        client.put(
            original + "/result", json={"run": run, "failure": "service_failure"}
        ).status_code
        == 200
    )
    [key] = object_keys(aws.s3, f"listings/{listing_id}/documents/")
    aws.s3.delete_object(Bucket=FILES_BUCKET, Key=key)
    missing = client.post(path)
    assert (missing.status_code, missing.json()["code"]) == (404, "document_file_missing")
    close_now(client, engine, listing_id)
    closed = client.post(path)
    assert (closed.status_code, closed.json()["code"]) == (409, "listing_not_editable")


def test_concurrent_rechecks_keep_one_attempt_and_prior_facts(client, add_vehicle, db, aws) -> None:
    listing_id, document = upload_live(client, add_vehicle)
    document_id = document["id"]
    check = check_path(listing_id, document_id, 1)
    revision = complete_reading(
        client,
        check,
        start_check(client, check),
        document_id,
        {
            "outcome": "read",
            "document_type": "claims_report",
            "fields": [
                {
                    "name": "claims_period.1.claims_count",
                    "value": 0,
                    "quote": "No claims",
                    "page": 1,
                    "status": "verified",
                }
            ],
        },
    )
    assert client.post(check + "/start", json={"run": str(uuid.uuid4())}).json() == {
        "status": "done",
        "revision": revision,
    }

    path = recheck_path(listing_id, document_id)
    with ThreadPoolExecutor(max_workers=2) as pool:
        replies = list(pool.map(client.post, [path, path]))
    assert [response.status_code for response in replies] == [202, 202]
    assert [response.json()["check_attempt"] for response in replies] == [2, 2]
    [event] = db.scalars(select(Outbox).where(Outbox.event_type == "document.recheck")).all()
    assert event.payload["document_check_attempt"] == 2
    assert event.sent_at is None

    check = check_path(listing_id, document_id, 2)
    run = start_check(client, check)
    assert (
        client.put(check + "/result", json={"run": run, "failure": "service_failure"}).status_code
        == 200
    )
    [failed] = client.get(f"/api/v1/listings/{listing_id}/documents").json()["items"]
    assert failed["status"] == "read"
    assert failed["check_status"] == "failed"
    assert failed["check_failure"] == "service_failure"
    assert failed["prior_result"] is True
    assert [fact["value"] for fact in failed["facts"]] == [0]
    assert len(object_keys(aws.s3, f"listings/{listing_id}/documents/")) == 1
    assert client.post(path).json()["check_attempt"] == 3
    assert (
        client.post(check + "/start", json={"run": str(uuid.uuid4())}).json()["code"]
        == "stale_document_check"
    )


@pytest.mark.parametrize("outcome", ["other_car", "unreadable"])
def test_takeover_and_removal_fence_late_results(client, add_vehicle, clock, outcome: str) -> None:
    listing_id, document = upload_live(client, add_vehicle)
    document_id = document["id"]
    check = check_path(listing_id, document_id, 1)
    old_run = start_check(client, check)
    busy = client.post(check + "/start", json={"run": str(uuid.uuid4())})
    assert busy.json()["code"] == "document_check_in_progress"
    clock.advance(RUN_LEASE + timedelta(seconds=1))
    new_run = start_check(client, check)
    late = client.put(check + "/result", json={"run": old_run, "failure": "service_failure"})
    assert late.json()["code"] == "stale_document_check"
    reading = {"outcome": outcome, "document_type": "claims_report"}
    if outcome == "unreadable":
        reading = {"outcome": outcome, "unreadable_reason": "empty"}
    complete_reading(client, check, new_run, document_id, reading)
    [finished] = client.get(f"/api/v1/listings/{listing_id}/documents").json()["items"]
    assert (finished["status"], finished["check_status"], finished["check_failure"]) == (
        outcome,
        "failed",
        None,
    )
    assert client.post(recheck_path(listing_id, document_id)).status_code == 202
    check = check_path(listing_id, document_id, 2)
    run = start_check(client, check)
    assert (
        client.delete(f"/api/v1/listings/{listing_id}/documents/{document_id}").status_code == 204
    )
    removed = client.put(check + "/result", json={"run": run, "failure": "service_failure"})
    assert removed.json()["code"] == "document_not_found"
    assert client.get(f"/api/v1/listings/{listing_id}/documents").json()["items"] == []


def test_dropped_document_job_is_retryable_after_deadline(client, add_vehicle, clock) -> None:
    listing_id, document = upload_live(client, add_vehicle)
    clock.advance(CHECK_DEADLINE + timedelta(seconds=1))
    [expired] = client.get(f"/api/v1/listings/{listing_id}/documents").json()["items"]
    assert (expired["check_status"], expired["check_failure"]) == ("failed", "service_failure")
    retry = client.post(recheck_path(listing_id, document["id"]))
    assert (retry.status_code, retry.json()["check_attempt"]) == (202, 2)


def test_recheck_rolls_back_attempt_when_outbox_write_fails(client, add_vehicle, engine) -> None:
    listing_id, document = upload_live(client, add_vehicle)
    document_id = document["id"]
    check = check_path(listing_id, document_id, 1)
    complete_reading(
        client,
        check,
        start_check(client, check),
        document_id,
        {"outcome": "read", "document_type": "claims_report"},
    )
    with engine.begin() as conn:
        conn.execute(
            text("""
            CREATE FUNCTION listing.refuse_test_recheck() RETURNS trigger LANGUAGE plpgsql AS $$
            BEGIN
                IF NEW.event_type = 'document.recheck' THEN
                    RAISE EXCEPTION 'test outbox unavailable';
                END IF;
                RETURN NEW;
            END $$
        """)
        )
        conn.execute(
            text("""
            CREATE TRIGGER refuse_test_recheck BEFORE INSERT ON listing.outbox
            FOR EACH ROW EXECUTE FUNCTION listing.refuse_test_recheck()
        """)
        )
    try:
        assert client.post(recheck_path(listing_id, document_id)).status_code == 500
    finally:
        with engine.begin() as conn:
            conn.execute(text("DROP TRIGGER refuse_test_recheck ON listing.outbox"))
            conn.execute(text("DROP FUNCTION listing.refuse_test_recheck()"))
    [finished] = client.get(f"/api/v1/listings/{listing_id}/documents").json()["items"]
    assert (finished["check_attempt"], finished["check_status"], finished["prior_result"]) == (
        1,
        "done",
        False,
    )
    assert client.post(recheck_path(listing_id, document_id)).json()["check_attempt"] == 2
