"""Migrations: NF-32 (AC-22)."""

from __future__ import annotations

import json
import uuid
from dataclasses import replace
from datetime import UTC, date, datetime, timedelta
from time import monotonic

import pytest
from alembic import command
from fastapi.testclient import TestClient
from listing.app import create_app
from listing.models import Badge, Document, Fact, Listing, Outbox, Photo, Vehicle
from listing.registry import car_card
from listing.settings import Settings
from listing_testkit import (
    alembic_config,
    recreate_database,
    sign_up,
    vehicle_row,
)
from sqlalchemy import Connection, Engine, create_engine, inspect, select, text
from sqlalchemy.engine import make_url
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session


def test_037b_ac20_migration_and_first_service_start(
    database_url: str,
    settings: Settings,
) -> None:
    url = make_url(database_url)
    url = url.set(database=f"{url.database}_037b")
    url_string = url.render_as_string(hide_password=False)
    recreate_database(url_string)
    cfg = alembic_config(url_string)
    command.upgrade(cfg, "0022")
    app = create_app(replace(settings, database_url=url_string), configure_logs=False)
    now = datetime(2026, 12, 9, 9, tzinfo=UTC)
    app.state.clock = lambda: now
    engine = app.state.engine
    try:
        with Session(engine) as db:
            db.add_all(Vehicle(**vehicle_row(plate)) for plate in ("1234567", "7654321", "1111111"))
            db.commit()
        # Set up the old database before starting the new app's lifespan.
        client = TestClient(app)
        seller_id = uuid.UUID(sign_up(client)["id"])
        document_id = uuid.uuid4()
        failed_document_id = str(uuid.uuid4())
        with Session(engine) as db:
            # Use 0022 columns only. The current listing API reads fields added in 0031.
            def seed(plate: str, status: str, end: datetime | None, rank: int = 0) -> uuid.UUID:
                car = car_card(db, db.get(Vehicle, plate))
                key = _listing_030(db.connection(), seller_id, plate, status, car)
                db.execute(
                    text(
                        "UPDATE listing.listings SET mileage=85000, ends_at=:end, "
                        "rank_key=:rank, check_attempt=1 WHERE id=:id"
                    ),
                    {"end": end, "rank": rank, "id": key},
                )
                db.add(
                    Photo(
                        id=uuid.uuid4(),
                        listing_id=key,
                        s3_key=str(key),
                        content_type="image/jpeg",
                        size_bytes=1,
                        position=0,
                    )
                )
                return key

            live_id = seed("1234567", "live", now + timedelta(days=1))
            closed_id = seed("7654321", "closed", now, 17)
            failed_id = str(seed("1111111", "check_failed", None))
            db.execute(
                text("UPDATE listing.listings SET status_reason=:reason WHERE id=:id"),
                {
                    "reason": json.dumps(
                        {"code": "licence_mismatch", "message": "", "details": {}}
                    ),
                    "id": failed_id,
                },
            )
            db.execute(
                text(
                    "INSERT INTO listing.documents (id, listing_id, s3_key, original_filename, "
                    "content_type, size_bytes, sha256, status, document_type, summary, "
                    "check_attempt) VALUES (:id, :listing, 'k', 'licence.pdf', 'application/pdf', "
                    "1, :sha, 'read', 'vehicle_licence', 'An invalidated synthetic reading.', "
                    ":attempt)"
                ),
                [
                    {"id": document_id, "listing": live_id, "sha": "0" * 64, "attempt": 1},
                    {"id": failed_document_id, "listing": failed_id, "sha": "1" * 64, "attempt": 0},
                ],
            )
            db.add(
                Fact(
                    id=uuid.uuid4(),
                    listing_id=live_id,
                    document_id=document_id,
                    source="document",
                    name="model",
                    value="A synthetic model",
                    status="verified",
                    as_of=now.date(),
                )
            )
            db.add(
                Fact(
                    id=uuid.uuid4(),
                    listing_id=uuid.UUID(failed_id),
                    document_id=uuid.UUID(failed_document_id),
                    source="document",
                    name="vin",
                    value="OTHERVIN000000009",
                    status="verified",
                    as_of=now.date(),
                )
            )
            for listing_id in (live_id, closed_id):
                for name in ("identity", "history", "condition"):
                    db.add(
                        Badge(
                            listing_id=listing_id,
                            badge=name,
                            colour="yellow",
                            evaluated_at=now,
                            reasons=[{"rule_id": f"{name}.old"}],
                            coverage={},
                            nudges=[],
                        )
                    )
            db.execute(text("DELETE FROM listing.outbox"))
            db.commit()
        original_cookies = dict(client.cookies)
        client.close()

        command.upgrade(cfg, "0023")
        with Session(engine) as db:
            assert db.query(Badge).count() == 0
            assert db.query(Fact).filter_by(source="document").count() == 0
        command.upgrade(cfg, "head")
        for _ in range(2):
            with TestClient(app), Session(engine) as db:
                assert {(b.listing_id, b.badge) for b in db.query(Badge)} == {
                    (listing_id, badge)
                    for listing_id in (live_id, closed_id)
                    for badge in ("seller", "car")
                }
                assert db.get(Listing, closed_id).rank_key == 17
                assert db.query(Fact).filter_by(source="document").count() == 0
                document = db.get(Document, document_id)
                assert document.status == "uploaded" and document.summary is None
                assert document.check_status == "pending"
                assert document.check_attempt == 2  # superseded the original live upload
                [recheck] = db.query(Outbox).filter_by(event_type="document.recheck").all()
                assert recheck.payload["document_id"] == str(document_id)
                assert db.query(Outbox).filter_by(event_type="badges.reevaluate").count() == 1
        with TestClient(app) as client:
            client.cookies.update(original_cookies)
            _assert_invalidated_licence_still_blocks(client, failed_id, failed_document_id)
    finally:
        engine.dispose()


def _assert_invalidated_licence_still_blocks(
    client: TestClient, listing_id: str, document_id: str
) -> None:
    assert client.post(f"/api/v1/listings/{listing_id}/submit").status_code == 202
    listing_path = f"/internal/v1/listings/{listing_id}"
    [document] = client.get(listing_path + "/documents").json()["items"]
    assert (document["id"], document["status"], document["document_type"]) == (
        document_id,
        "uploaded",
        None,
    )
    reread = client.put(
        f"/internal/v1/documents/{document_id}/reading",
        json={
            "document_id": document_id,
            "outcome": "read",
            "document_type": "vehicle_licence",
            "read_method": "text",
            "fields": [
                {
                    "name": "vin",
                    "value": "OTHERVIN000000009",
                    "quote": "OTHERVIN000000009",
                    "page": 1,
                    "status": "verified",
                }
            ],
        },
    )
    assert reread.status_code == 200, reread.text
    assert client.post(listing_path + "/evaluate").json()["blocked"]["code"] == "licence_mismatch"


def test_ac22_migrations_from_empty_to_head_and_back(database_url):
    """AC-22 / NF-32: an empty database migrates to head (and down to base and up again)."""
    url = make_url(database_url).set(database=make_url(database_url).database + "_mig")
    url_str = url.render_as_string(hide_password=False)
    recreate_database(url_str)
    cfg = alembic_config(url_str)
    command.upgrade(cfg, "head")
    engine = create_engine(url)
    insp = inspect(engine)
    assert set(insp.get_table_names(schema="listing")) >= {
        "users",
        "listings",
        "listing_status_events",
        "listing_colour_reviews",
        "outbox",
        "alembic_version",
    }
    assert set(insp.get_table_names(schema="registry")) == {
        "vehicles",
        "mileage",
        "ownership",
        "recalls",
        "recall_campaigns",
        "model_specs",
        "list_prices",
        "plate_status",
        "licensed_garages",
        "datasets",
        "history",
        "load_runs",
        "model_stats",
        "model_stats_publications",  # spec 060 RI-3
        "model_cohort_history",
    }  # spec 014 G-1.a; no staging tables (NF-32)
    # 054 QA-2: the private rate ledger stores no message or answer.
    assert {c["name"] for c in insp.get_columns("auction_requests", schema="listing")} == {
        "id",
        "listing_id",
        "user_id",
        "created_at",
    }
    vehicle_columns = {c["name"] for c in insp.get_columns("vehicles", schema="registry")}
    assert {"make_en", "vin_raw", "tyre_front", "tyre_rear", "engine_model"} <= vehicle_columns
    index_names = {i["name"] for i in insp.get_indexes("listings", schema="listing")}
    assert "uq_listings_plate_active" in index_names
    # Spec 002: bids table and the bid/close columns on listings.
    assert "bids" in insp.get_table_names(schema="listing")
    listing_columns = {c["name"] for c in insp.get_columns("listings", schema="listing")}
    assert {
        "current_price",
        "bid_count",
        "highest_bidder_id",
        "winner_id",
        "final_price",
        "outcome",
        "closed_at",
    } <= listing_columns
    bid_columns = {c["name"] for c in insp.get_columns("bids", schema="listing")}
    assert bid_columns == {"id", "listing_id", "bidder_id", "amount", "created_at"}
    # Spec 003: documents and photos.
    document_columns = {c["name"] for c in insp.get_columns("documents", schema="listing")}
    assert document_columns == {
        "id",
        "listing_id",
        "s3_key",
        "original_filename",
        "content_type",
        "size_bytes",
        "page_count",
        "sha256",
        "status",
        "created_at",
        # Spec 006a: the stored reading.
        "document_type",
        "read_method",
        "issue_date",
        "issue_date_found",
        "issuer",
        "summary",
        "unreadable_reason",
        # Spec 016a CP-1: progress in the current check.
        "check_status",
        # Spec 027: live jobs and the accepted evidence revision.
        "check_attempt",
        "check_run",
        "check_run_until",
        "check_deadline",
        "check_failure",
        "reading_revision",
        # Spec 041 WC-2: the stored licence rejection survives resubmission.
        "licence_block",
        "captured_at",
        "submitted_at",
    }
    assert {"facts", "badges"} <= set(insp.get_table_names(schema="listing"))
    assert {
        "mileage_label",
        "registry_data_date",
        "mileage_review_open",
        "mileage_receipt",
        "mileage_photo_verified",
    } <= listing_columns
    photo_columns = {c["name"] for c in insp.get_columns("photos", schema="listing")}
    assert photo_columns == {
        "id",
        "listing_id",
        "s3_key",
        "content_type",
        "size_bytes",
        "position",
        "created_at",
    }
    # Spec 008a: questions.
    question_columns = {c["name"] for c in insp.get_columns("questions", schema="listing")}
    assert question_columns == {
        "id",
        "listing_id",
        "asker_id",
        "text",
        "language",
        "status",
        "sentences",
        "suggested_document_type",
        # Spec 031 PA-2.
        "unanswered_note",
        "seller_reply",
        "seller_replied_at",
        "created_at",
        "answered_at",
        # Spec 033 QM-2, QM-7.
        "removed_at",
        "removed_by",
        "seller_reply_edited_at",
    }
    question_indexes = {i["name"] for i in insp.get_indexes("questions", schema="listing")}
    assert {"ix_questions_listing", "ix_questions_asker"} <= question_indexes
    # Spec 009a: notifications, one per (event, user, kind).
    notification_columns = {c["name"] for c in insp.get_columns("notifications", schema="listing")}
    assert notification_columns == {
        "id",
        "event_id",
        "user_id",
        "kind",
        "listing_id",
        "subject",
        "body",
        "sent_at",
        "read_at",
        "created_at",
    }
    notification_unique = insp.get_unique_constraints("notifications", schema="listing")
    assert [c["column_names"] for c in notification_unique] == [["event_id", "user_id", "kind"]]
    command.downgrade(cfg, "base")
    assert inspect(engine).get_table_names(schema="registry") == []
    command.upgrade(cfg, "head")
    engine.dispose()


def _scratch_database(database_url: str, suffix: str) -> tuple[str, Engine]:
    url = make_url(database_url).set(database=make_url(database_url).database + suffix)
    url_str = url.render_as_string(hide_password=False)
    recreate_database(url_str)
    return url_str, create_engine(url)


def test_006a_ac23_upgrade_keeps_spec_003_documents_and_downgrades_cleanly(database_url):
    """Spec 006a AC-23 / NF-32: a database holding `uploaded` documents upgrades, takes a
    read document, and downgrades back to the spec 003 shape."""
    url, engine = _scratch_database(database_url, "_mig006a")
    cfg = alembic_config(url)
    command.upgrade(cfg, "0004")
    user_id, listing_id, document_id = uuid.uuid4(), uuid.uuid4(), uuid.uuid4()
    with engine.begin() as conn:
        conn.execute(
            text(
                "INSERT INTO listing.users (id, email, display_name, password_hash) "
                "VALUES (:id, 'm@example.com', 'Mig', 'x')"
            ),
            {"id": user_id},
        )
        conn.execute(
            text(
                "INSERT INTO listing.listings (id, seller_id, plate, car, mileage, title, "
                "starting_price, duration, status) VALUES (:id, :seller, '1234567', '{}', "
                "1000, 'A car to migrate', 100, '24h', 'draft')"
            ),
            {"id": listing_id, "seller": user_id},
        )
        conn.execute(
            text(
                "INSERT INTO listing.documents (id, listing_id, s3_key, original_filename, "
                "content_type, size_bytes, sha256, status) VALUES (:id, :listing, 'k', "
                "'f.pdf', 'application/pdf', 10, :sha, 'uploaded')"
            ),
            {"id": document_id, "listing": listing_id, "sha": "a" * 64},
        )

    command.upgrade(cfg, "head")
    with engine.begin() as conn:
        row = conn.execute(
            text("SELECT status, document_type, issue_date FROM listing.documents")
        ).one()
        assert tuple(row) == ("uploaded", None, None)
        conn.execute(text("UPDATE listing.documents SET status = 'read'"))
        conn.execute(
            text(
                "INSERT INTO listing.facts (id, listing_id, source, document_id, name, value, "
                "status, as_of) VALUES (:id, :listing, 'document', :document, 'odometer', "
                "'1000', 'verified', '2026-12-01')"
            ),
            {"id": uuid.uuid4(), "listing": listing_id, "document": document_id},
        )

    command.downgrade(cfg, "0004")
    insp = inspect(engine)
    assert "facts" not in insp.get_table_names(schema="listing")
    assert "badges" not in insp.get_table_names(schema="listing")
    with engine.begin() as conn:
        assert conn.execute(text("SELECT status FROM listing.documents")).scalar_one() == (
            "uploaded"
        )
    command.upgrade(cfg, "head")
    engine.dispose()


def test_016a_cp1_existing_documents_read_as_done_and_downgrade_cleanly(database_url):
    """Spec 016a CP-1 / 011 D-5: documents stored before 0009 get `done`, so a live listing
    reads as finished; the previous release's insert, which names no check_status, works."""
    url, engine = _scratch_database(database_url, "_mig016a")
    cfg = alembic_config(url)
    command.upgrade(cfg, "0008")
    user_id, listing_id = uuid.uuid4(), uuid.uuid4()
    insert_document = text(
        "INSERT INTO listing.documents (id, listing_id, s3_key, original_filename, "
        "content_type, size_bytes, sha256, status) VALUES (:id, :listing, 'k', 'f.pdf', "
        "'application/pdf', 10, :sha, 'read')"
    )
    with engine.begin() as conn:
        conn.execute(
            text(
                "INSERT INTO listing.users (id, email, display_name, password_hash) "
                "VALUES (:id, 'm@example.com', 'Mig', 'x')"
            ),
            {"id": user_id},
        )
        conn.execute(
            text(
                "INSERT INTO listing.listings (id, seller_id, plate, car, mileage, title, "
                "starting_price, duration, status) VALUES (:id, :seller, '1234567', '{}', "
                "1000, 'A car to migrate', 100, '24h', 'live')"
            ),
            {"id": listing_id, "seller": user_id},
        )
        conn.execute(insert_document, {"id": uuid.uuid4(), "listing": listing_id, "sha": "a" * 64})

    command.upgrade(cfg, "head")
    with engine.begin() as conn:
        conn.execute(insert_document, {"id": uuid.uuid4(), "listing": listing_id, "sha": "b" * 64})
        checks = conn.execute(
            text("SELECT check_status, check_attempt, reading_revision FROM listing.documents")
        ).all()
        assert checks == [("done", 0, None), ("done", 0, None)]

    command.downgrade(cfg, "0008")
    columns = {c["name"] for c in inspect(engine).get_columns("documents", schema="listing")}
    assert "check_status" not in columns
    command.upgrade(cfg, "head")
    engine.dispose()


def test_017_ca1_existing_listings_start_at_attempt_zero_and_downgrade_cleanly(database_url):
    """Spec 017 CA-1 / 011 D-5: listings stored before 0010 get attempt 0; the previous
    release's insert, which names no check_attempt, works."""
    url, engine = _scratch_database(database_url, "_mig017")
    cfg = alembic_config(url)
    command.upgrade(cfg, "0009")
    user_id = uuid.uuid4()
    insert_listing = text(
        "INSERT INTO listing.listings (id, seller_id, plate, car, mileage, title, "
        "starting_price, duration, status) VALUES (:id, :seller, :plate, '{}', "
        "1000, 'A car to migrate', 100, '24h', 'checking')"
    )
    with engine.begin() as conn:
        conn.execute(
            text(
                "INSERT INTO listing.users (id, email, display_name, password_hash) "
                "VALUES (:id, 'm@example.com', 'Mig', 'x')"
            ),
            {"id": user_id},
        )
        conn.execute(insert_listing, {"id": uuid.uuid4(), "seller": user_id, "plate": "1234567"})

    # 0010's release; from 0012 on, listings have no single-language title (spec 021 LS-5).
    command.upgrade(cfg, "0010")
    with engine.begin() as conn:
        conn.execute(insert_listing, {"id": uuid.uuid4(), "seller": user_id, "plate": "7654321"})
        attempts = conn.execute(text("SELECT check_attempt FROM listing.listings")).scalars()
        assert list(attempts) == [0, 0]

    command.downgrade(cfg, "0009")
    columns = {c["name"] for c in inspect(engine).get_columns("listings", schema="listing")}
    assert "check_attempt" not in columns
    command.upgrade(cfg, "head")
    engine.dispose()


def test_018_ac3_lien_reports_become_other_and_the_type_is_refused(database_url):
    """Spec 018 AC-3 / NL-4: a stored lien report becomes `other` without its facts, a
    question that suggested one suggests nothing, and `lien_report` no longer fits."""
    url, engine = _scratch_database(database_url, "_mig018")
    cfg = alembic_config(url)
    command.upgrade(cfg, "0010")
    user_id, listing_id, document_id = uuid.uuid4(), uuid.uuid4(), uuid.uuid4()
    insert_document = text(
        "INSERT INTO listing.documents (id, listing_id, s3_key, original_filename, "
        "content_type, size_bytes, sha256, status, document_type) VALUES (:id, :listing, "
        "'k', 'f.pdf', 'application/pdf', 10, :sha, 'read', 'lien_report')"
    )
    with engine.begin() as conn:
        conn.execute(
            text(
                "INSERT INTO listing.users (id, email, display_name, password_hash) "
                "VALUES (:id, 'm@example.com', 'Mig', 'x')"
            ),
            {"id": user_id},
        )
        conn.execute(
            text(
                "INSERT INTO listing.listings (id, seller_id, plate, car, mileage, title, "
                "starting_price, duration, status) VALUES (:id, :seller, '1234567', '{}', "
                "1000, 'A car to migrate', 100, '24h', 'live')"
            ),
            {"id": listing_id, "seller": user_id},
        )
        conn.execute(insert_document, {"id": document_id, "listing": listing_id, "sha": "a" * 64})
        conn.execute(
            text(
                "INSERT INTO listing.facts (id, listing_id, source, document_id, name, value, "
                "status, as_of) VALUES (:id, :listing, 'document', :document, "
                "'active_pledges', '0', 'verified', '2026-12-01')"
            ),
            {"id": uuid.uuid4(), "listing": listing_id, "document": document_id},
        )
        conn.execute(
            text(
                "INSERT INTO listing.questions (id, listing_id, asker_id, text, language, "
                "status, suggested_document_type) VALUES (:id, :listing, :asker, 'Any liens?', "
                "'en', 'not_provided', 'lien_report')"
            ),
            {"id": uuid.uuid4(), "listing": listing_id, "asker": user_id},
        )

    command.upgrade(cfg, "head")
    with engine.begin() as conn:
        document_type = conn.execute(text("SELECT document_type FROM listing.documents"))
        assert document_type.scalar_one() == "other"
        assert conn.execute(text("SELECT count(*) FROM listing.facts")).scalar_one() == 0
        suggested = conn.execute(text("SELECT suggested_document_type FROM listing.questions"))
        assert suggested.scalar_one() is None
    with pytest.raises(IntegrityError), engine.begin() as conn:
        conn.execute(insert_document, {"id": uuid.uuid4(), "listing": listing_id, "sha": "b" * 64})

    command.downgrade(cfg, "0010")
    command.upgrade(cfg, "head")
    engine.dispose()


def test_021_ac16_the_title_is_copied_into_both_languages(database_url):
    """Spec 021 AC-16 / LS-5: a listing titled "testing" has that title in both languages
    after the upgrade, the old columns are gone, and the downgrade brings the title back."""
    url, engine = _scratch_database(database_url, "_mig021")
    cfg = alembic_config(url)
    command.upgrade(cfg, "0011")
    user_id = uuid.uuid4()
    with engine.begin() as conn:
        conn.execute(
            text(
                "INSERT INTO listing.users (id, email, display_name, password_hash) "
                "VALUES (:id, 'm@example.com', 'Mig', 'x')"
            ),
            {"id": user_id},
        )
        conn.execute(
            text(
                "INSERT INTO listing.listings (id, seller_id, plate, car, mileage, title, "
                "description, starting_price, duration, status) VALUES (:id, :seller, "
                "'1234567', '{}', 1000, 'testing', 'a description', 100, '24h', 'draft')"
            ),
            {"id": uuid.uuid4(), "seller": user_id},
        )

    command.upgrade(cfg, "head")
    with engine.begin() as conn:
        row = conn.execute(
            text(
                "SELECT title_he, title_en, description_he, description_en, custom_ends_at "
                "FROM listing.listings"
            )
        ).one()
    assert tuple(row) == ("testing", "testing", "a description", "a description", None)
    columns = {c["name"] for c in inspect(engine).get_columns("listings", schema="listing")}
    assert {"title", "description"}.isdisjoint(columns)
    assert "listing_text_requests" in inspect(engine).get_table_names(schema="listing")

    command.downgrade(cfg, "0011")
    with engine.begin() as conn:
        title = conn.execute(text("SELECT title FROM listing.listings")).scalar_one()
    assert title == "testing"
    command.upgrade(cfg, "head")
    engine.dispose()


CARD_030 = {
    "make_code": "413",
    "model_code": "1092",
    "model_type": "P",
    "year": 2019,
    "fuel": "petrol",
    "trim": None,
    "specs": {"gearbox": "automatic", "horsepower": None},
}


def _listing_030(
    conn: Connection, seller_id: uuid.UUID, plate: str, status: str, card: dict = CARD_030
) -> uuid.UUID:
    listing_id = uuid.uuid4()
    conn.execute(
        text(
            "INSERT INTO listing.listings (id, seller_id, plate, car, car_year, mileage, "
            "title_he, title_en, starting_price, duration, status) VALUES (:id, :seller, "
            ":plate, :car, 2019, 1000, 'a car', 'a car', 100, '24h', :status)"
        ),
        {
            "id": listing_id,
            "seller": seller_id,
            "plate": plate,
            "car": json.dumps(card),
            "status": status,
        },
    )
    return listing_id


def _registry_fact_030(conn: Connection, listing_id: uuid.UUID) -> None:
    conn.execute(
        text(
            "INSERT INTO listing.facts (id, listing_id, source, name, value, status, as_of) "
            "VALUES (:id, :listing, 'registry', 'lookup_outcome', '\"ok\"', 'verified', "
            "'2026-12-01')"
        ),
        {"id": uuid.uuid4(), "listing": listing_id},
    )


def _facts_030(engine: Engine) -> list[tuple]:
    with engine.connect() as conn:
        rows = conn.execute(
            text(
                "SELECT l.plate, f.name, f.value, f.status, f.as_of FROM listing.facts AS f "
                "JOIN listing.listings AS l ON l.id = f.listing_id ORDER BY l.plate, f.name"
            )
        )
        return [tuple(row) for row in rows]


def test_030_ac3_existing_listings_get_the_registry_facts_the_page_shows(database_url):
    """Spec 030 AC-3 / RA-1: a live listing gets `fuel`, `gearbox` and `seats` from its card
    and the spec sheet, dated like its registry facts; a null on the card adds no row; a
    closed listing and a draft without registry facts are untouched; a second run adds
    nothing; the downgrade removes only what it added."""
    url, engine = _scratch_database(database_url, "_mig030")
    cfg = alembic_config(url)
    command.upgrade(cfg, "0014")
    seller_id = uuid.uuid4()
    with engine.begin() as conn:
        conn.execute(
            text(
                "INSERT INTO listing.users (id, email, display_name, password_hash) "
                "VALUES (:id, 'm@example.com', 'Mig', 'x')"
            ),
            {"id": seller_id},
        )
        conn.execute(
            text(
                "INSERT INTO registry.model_specs (make_code, model_code, year, model_type, "
                "safety, extra) VALUES ('413', '1092', 2019, 'P', '{}', :extra)"
            ),
            {"extra": json.dumps({"mispar_moshavim": "5"})},
        )
        live = _listing_030(conn, seller_id, "1000001", "live")
        _registry_fact_030(conn, live)
        closed = _listing_030(conn, seller_id, "1000002", "closed")
        _registry_fact_030(conn, closed)
        _listing_030(conn, seller_id, "1000003", "draft")
    before = _facts_030(engine)

    command.upgrade(cfg, "0015")
    after = _facts_030(engine)
    added = sorted(set(after) - set(before))
    december_first = date(2026, 12, 1)
    assert added == [
        ("1000001", "fuel", "petrol", "verified", december_first),
        ("1000001", "gearbox", "automatic", "verified", december_first),
        ("1000001", "seats", 5, "verified", december_first),
    ]
    assert len(after) == len(before) + 3

    command.stamp(cfg, "0014")
    command.upgrade(cfg, "0015")
    assert _facts_030(engine) == after

    command.downgrade(cfg, "0014")
    assert _facts_030(engine) == before
    command.upgrade(cfg, "head")
    engine.dispose()


CARD_032 = {
    "make_code": "413",
    "model_code": "1092",
    "year": 2019,
    "list_price": {"price_nis": 302600, "importer": None},
    "specs": {"airbags": None, "safety_systems": ["reverse_camera"]},
}


def test_032_ac3_existing_listings_get_the_list_price_and_safety_systems(database_url):
    """Spec 032 AC-3 / RE-1: a live listing gets `list_price_nis` and `safety.reverse_camera`
    from its card, dated like its registry facts; a null on the card adds no row; a closed
    listing and a draft without registry facts are untouched; a second run adds nothing;
    the downgrade removes only what it added."""
    url, engine = _scratch_database(database_url, "_mig032")
    cfg = alembic_config(url)
    command.upgrade(cfg, "0017")
    seller_id = uuid.uuid4()
    with engine.begin() as conn:
        conn.execute(
            text(
                "INSERT INTO listing.users (id, email, display_name, password_hash) "
                "VALUES (:id, 'e@example.com', 'Mig', 'x')"
            ),
            {"id": seller_id},
        )
        live = _listing_030(conn, seller_id, "1000001", "live", CARD_032)
        _registry_fact_030(conn, live)
        closed = _listing_030(conn, seller_id, "1000002", "closed", CARD_032)
        _registry_fact_030(conn, closed)
        _listing_030(conn, seller_id, "1000003", "draft", CARD_032)
        # A listing whose card has no `list_price` or `specs` gains nothing.
        bare = _listing_030(conn, seller_id, "1000004", "live", {"year": 2019})
        _registry_fact_030(conn, bare)
    before = _facts_030(engine)

    command.upgrade(cfg, "0018")
    after = _facts_030(engine)
    added = sorted(set(after) - set(before))
    december_first = date(2026, 12, 1)
    assert added == [
        ("1000001", "list_price_nis", 302600, "verified", december_first),
        ("1000001", "safety.reverse_camera", True, "verified", december_first),
    ]
    assert len(after) == len(before) + 2

    command.stamp(cfg, "0017")
    command.upgrade(cfg, "0018")
    assert _facts_030(engine) == after

    command.downgrade(cfg, "0017")
    assert _facts_030(engine) == before
    command.upgrade(cfg, "head")
    engine.dispose()


def test_036_ac4_backfill_drive_technology(database_url: str) -> None:
    """HD-5: a bounded, repeatable registry fact backfill."""
    url, engine = _scratch_database(database_url, "_mig036")
    cfg = alembic_config(url)
    command.upgrade(cfg, "0021")
    seller = uuid.uuid4()
    hybrid = {"specs": {"drive_technology_he": "היברידי רגיל"}}
    electric = {"specs": {"drive_technology_he": "רכב חשמלי"}}
    with engine.begin() as conn:
        conn.execute(
            text(
                "INSERT INTO listing.users (id, email, display_name, password_hash) "
                "VALUES (:id, 'm@example.com', 'Mig', 'x')"
            ),
            {"id": seller},
        )
        for number in range(100):
            listing = _listing_030(conn, seller, str(1000000 + number), "live", hybrid)
            _registry_fact_030(conn, listing)
        closed = _listing_030(conn, seller, "1000100", "closed", hybrid)
        _registry_fact_030(conn, closed)
        _listing_030(conn, seller, "1000101", "draft", hybrid)
        electric_listing = _listing_030(conn, seller, "1000102", "live", electric)
        _registry_fact_030(conn, electric_listing)
        prior = _listing_030(conn, seller, "1000103", "live", hybrid)
        _registry_fact_030(conn, prior)
        conn.execute(
            text(
                "INSERT INTO listing.facts (id, listing_id, source, name, value, status, as_of) "
                "VALUES (:id, :listing, 'registry', 'drive_technology', '\"hybrid\"', "
                "'verified', '2026-12-02')"
            ),
            {"id": uuid.uuid4(), "listing": prior},
        )
    before = _facts_030(engine)

    started = monotonic()
    command.upgrade(cfg, "0022")
    assert monotonic() - started < 10
    after = _facts_030(engine)
    assert set(after) - set(before) == {
        (str(1000000 + number), "drive_technology", "hybrid", "verified", date(2026, 12, 1))
        for number in range(100)
    }
    assert len(after) == len(before) + 100

    command.stamp(cfg, "0021")
    command.upgrade(cfg, "0022")
    assert _facts_030(engine) == after

    command.downgrade(cfg, "0021")
    assert _facts_030(engine) == before
    engine.dispose()


def _question_031(conn: Connection, listing_id: uuid.UUID, status: str) -> uuid.UUID:
    question_id = uuid.uuid4()
    conn.execute(
        text(
            "INSERT INTO listing.questions (id, listing_id, asker_id, text, language, status) "
            "SELECT :id, id, seller_id, 'Two things?', 'en', :status FROM listing.listings "
            "WHERE id = :listing"
        ),
        {"id": question_id, "listing": listing_id, "status": status},
    )
    return question_id


def _questions_031(engine: Engine) -> list[tuple]:
    with engine.connect() as conn:
        rows = conn.execute(text("SELECT id, status, sentences FROM listing.questions ORDER BY id"))
        return [tuple(row) for row in rows]


def test_031_existing_questions_keep_their_status_and_partly_answered_is_allowed(
    database_url,
):
    """Spec 031 section 3: 0017 changes no row; it allows `partly_answered` and a note, and
    its downgrade removes both."""
    url, engine = _scratch_database(database_url, "_mig031")
    cfg = alembic_config(url)
    command.upgrade(cfg, "0016")
    seller_id = uuid.uuid4()
    with engine.begin() as conn:
        conn.execute(
            text(
                "INSERT INTO listing.users (id, email, display_name, password_hash) "
                "VALUES (:id, 'q@example.com', 'Mig', 'x')"
            ),
            {"id": seller_id},
        )
        listing_id = _listing_030(conn, seller_id, "1000031", "live")
        _question_031(conn, listing_id, "not_provided")
        _question_031(conn, listing_id, "answered")
    before = _questions_031(engine)

    command.upgrade(cfg, "0017")
    assert _questions_031(engine) == before
    with engine.begin() as conn:
        partly = _question_031(conn, listing_id, "partly_answered")
        conn.execute(text("UPDATE listing.questions SET unanswered_note = 'Not in the documents.'"))
    with engine.begin() as conn:
        conn.execute(text("DELETE FROM listing.questions WHERE id = :id"), {"id": partly})

    command.downgrade(cfg, "0016")
    columns = {c["name"] for c in inspect(engine).get_columns("questions", schema="listing")}
    assert "unanswered_note" not in columns
    with pytest.raises(IntegrityError), engine.begin() as conn:
        _question_031(conn, listing_id, "partly_answered")
    command.upgrade(cfg, "head")
    engine.dispose()


QUESTION_MANAGEMENT_COLUMNS = {"removed_at", "removed_by", "seller_reply_edited_at"}


def _question_columns(engine: Engine) -> set[str]:
    return {c["name"] for c in inspect(engine).get_columns("questions", schema="listing")}


def test_033_ac14_questions_gain_removal_and_edit_columns_and_lose_them_cleanly(
    database_url,
):
    """Spec 033 AC-14: with questions present, 0019 adds three null columns and changes no
    row; a removed, edited row downgrades cleanly and the columns are gone."""
    url, engine = _scratch_database(database_url, "_mig033")
    cfg = alembic_config(url)
    command.upgrade(cfg, "0018")
    seller_id = uuid.uuid4()
    with engine.begin() as conn:
        conn.execute(
            text(
                "INSERT INTO listing.users (id, email, display_name, password_hash) "
                "VALUES (:id, 'r@example.com', 'Mig', 'x')"
            ),
            {"id": seller_id},
        )
        listing_id = _listing_030(conn, seller_id, "1000033", "live")
        answered = _question_031(conn, listing_id, "answered")
        _question_031(conn, listing_id, "answered_by_seller")
    before = _questions_031(engine)

    command.upgrade(cfg, "0019")
    assert _questions_031(engine) == before
    assert _question_columns(engine) >= QUESTION_MANAGEMENT_COLUMNS
    with engine.connect() as conn:
        marks = conn.execute(
            text("SELECT removed_at, removed_by, seller_reply_edited_at FROM listing.questions")
        ).all()
    assert all(tuple(mark) == (None, None, None) for mark in marks)
    with engine.begin() as conn:
        conn.execute(
            text(
                "UPDATE listing.questions SET removed_at = now(), removed_by = :seller, "
                "seller_reply_edited_at = now() WHERE id = :id"
            ),
            {"seller": seller_id, "id": answered},
        )

    command.downgrade(cfg, "0018")
    assert not QUESTION_MANAGEMENT_COLUMNS & _question_columns(engine)
    assert _questions_031(engine) == before
    command.upgrade(cfg, "head")
    engine.dispose()


def test_034_ac7_accepted_by_seller_is_allowed_and_blocks_the_downgrade(database_url):
    """Spec 034 AC-7: with questions present, 0020 changes no row and allows
    `accepted_by_seller`; the downgrade fails while such a question exists and, once it is
    gone, removes the status cleanly."""
    url, engine = _scratch_database(database_url, "_mig034")
    cfg = alembic_config(url)
    command.upgrade(cfg, "0019")
    seller_id = uuid.uuid4()
    with engine.begin() as conn:
        conn.execute(
            text(
                "INSERT INTO listing.users (id, email, display_name, password_hash) "
                "VALUES (:id, 's@example.com', 'Mig', 'x')"
            ),
            {"id": seller_id},
        )
        listing_id = _listing_030(conn, seller_id, "1000034", "live")
        _question_031(conn, listing_id, "partly_answered")
        _question_031(conn, listing_id, "answered_by_seller")
    before = _questions_031(engine)

    command.upgrade(cfg, "0020")
    assert _questions_031(engine) == before
    with engine.begin() as conn:
        accepted = _question_031(conn, listing_id, "accepted_by_seller")
    with pytest.raises(IntegrityError):
        command.downgrade(cfg, "0019")
    with engine.begin() as conn:
        conn.execute(text("DELETE FROM listing.questions WHERE id = :id"), {"id": accepted})

    command.downgrade(cfg, "0019")
    assert _questions_031(engine) == before
    with pytest.raises(IntegrityError), engine.begin() as conn:
        _question_031(conn, listing_id, "accepted_by_seller")
    command.upgrade(cfg, "head")
    engine.dispose()


def test_024_sell_requests_is_added_and_removed(database_url):
    """Spec 024 SL-7: 0013 adds listing.sell_requests and its downgrade drops it."""
    url, engine = _scratch_database(database_url, "_mig024")
    cfg = alembic_config(url)
    command.upgrade(cfg, "head")
    assert "sell_requests" in inspect(engine).get_table_names(schema="listing")
    index_names = {i["name"] for i in inspect(engine).get_indexes("sell_requests", "listing")}
    assert "ix_sell_requests_user" in index_names

    command.downgrade(cfg, "0012")
    assert "sell_requests" not in inspect(engine).get_table_names(schema="listing")
    command.upgrade(cfg, "head")
    engine.dispose()


def test_035_ac18_notification_kind_upgrade_and_downgrade_keep_old_rows(database_url: str) -> None:
    url, engine = _scratch_database(database_url, "_mig035")
    cfg = alembic_config(url)
    command.upgrade(cfg, "0020")
    seller_id = uuid.uuid4()
    insert_notification = text(
        "INSERT INTO listing.notifications "
        "(id, event_id, user_id, kind, listing_id, subject, body) "
        "VALUES (:id, :event, :user, :kind, :listing, 'subject', 'body')"
    )
    with engine.begin() as conn:
        conn.execute(
            text(
                "INSERT INTO listing.users (id, email, display_name, password_hash) "
                "VALUES (:id, 'n@example.com', 'Mig', 'x')"
            ),
            {"id": seller_id},
        )
        listing_id = _listing_030(conn, seller_id, "1000035", "live")
        old_row = {
            "id": uuid.uuid4(),
            "event": uuid.uuid4(),
            "user": seller_id,
            "listing": listing_id,
        }
        conn.execute(insert_notification, {**old_row, "kind": "outbid"})

    command.upgrade(cfg, "0021")
    kind_query = text("SELECT kind FROM listing.notifications WHERE id = :id")
    with engine.connect() as conn:
        assert conn.scalar(kind_query, old_row) == "outbid"
    new_rows = [
        {**old_row, "id": uuid.uuid4(), "kind": kind}
        for kind in ("bid_received", "listing_changed")
    ]
    with engine.begin() as conn:
        conn.execute(insert_notification, new_rows)
    with pytest.raises(IntegrityError, match="ck_notifications_kind"):
        command.downgrade(cfg, "0020")
    with engine.begin() as conn:
        conn.execute(text("DELETE FROM listing.notifications WHERE id = :id"), new_rows)

    command.downgrade(cfg, "0020")
    with engine.connect() as conn:
        assert conn.scalar(kind_query, old_row) == "outbid"
    with pytest.raises(IntegrityError, match="ck_notifications_kind"), engine.begin() as conn:
        conn.execute(insert_notification, new_rows[0])
    engine.dispose()


CUTOVER = datetime(2026, 12, 9, 9, tzinfo=UTC)
BEFORE_CUTOVER = datetime(2026, 12, 8, 12, tzinfo=UTC)
AFTER_CUTOVER = datetime(2026, 12, 9, 10, tzinfo=UTC)
TYRE_QUOTE = "205/55 R16"


def _citation(source_id: str, kind: str, quote: str, document_id: str | None = None) -> dict:
    return {
        "source_id": source_id,
        "kind": kind,
        "scope": "model" if kind == "model_stats" else "listing",
        "quote": quote,
        "document_id": document_id,
        "document_type": "vehicle_licence" if document_id else None,
        "page": 1 if document_id else None,
    }


def _sentence(text_: str, *citations: dict) -> dict:
    return {"text": text_, "citations": list(citations)}


REGISTRY_SENTENCE = _sentence(
    "It is a 2019 car.", _citation(f"fact:{uuid.uuid4()}", "fact", "2019")
)
STATEMENT_SENTENCE = _sentence(
    "The seller says it was garaged.",
    _citation(f"statement:{uuid.uuid4()}", "statement", "garaged"),
)
STATS_SENTENCE = _sentence(
    "Most cars of this model pass the test.",
    _citation(f"chunk:{uuid.uuid4()}", "model_stats", "pass rate"),
)


def _document_sentence(document_id: uuid.UUID) -> dict:
    return _sentence(
        f"The front tyres are {TYRE_QUOTE}.",
        _citation(f"chunk:{uuid.uuid4()}", "document", TYRE_QUOTE, str(document_id)),
    )


def _mixed_sentence(document_id: uuid.UUID) -> dict:
    """One claim cited to the registry and to a document's reading."""
    return _sentence(
        "The licence and the registry agree on the colour.",
        _citation(f"fact:{uuid.uuid4()}", "fact", "colour: white"),
        _citation(f"fact:{uuid.uuid4()}", "fact", "colour: white", str(document_id)),
    )


LEGACY_BADGE_CITATION = _citation("badge:history", "badge", "history badge: green")
LEGACY_BADGE_SENTENCE = _sentence("The history badge is green.", LEGACY_BADGE_CITATION)
# A retired badge beside registry evidence: neither citation names a document.
BADGE_AND_REGISTRY_SENTENCE = _sentence(
    "The registry and the history badge agree.",
    LEGACY_BADGE_CITATION,
    _citation(f"fact:{uuid.uuid4()}", "fact", "no recorded accidents"),
)


def _badge_and_document_sentence(document_id: uuid.UUID) -> dict:
    return _sentence(
        "The licence and the history badge agree.",
        LEGACY_BADGE_CITATION,
        _citation(f"chunk:{uuid.uuid4()}", "document", "one owner", str(document_id)),
    )


def _question_0024(
    conn: Connection,
    listing_id: uuid.UUID,
    status: str,
    sentences: list[dict],
    answered_at: datetime,
    **columns: object,
) -> uuid.UUID:
    question_id = uuid.uuid4()
    values = {
        "id": question_id,
        "listing": listing_id,
        "status": status,
        "sentences": json.dumps(sentences),
        "answered_at": answered_at,
        "note": columns.get("unanswered_note"),
        "reply": columns.get("seller_reply"),
        "replied_at": answered_at if columns.get("seller_reply") else None,
        "suggested": columns.get("suggested_document_type"),
    }
    conn.execute(
        text(
            "INSERT INTO listing.questions (id, listing_id, asker_id, text, language, status, "
            "sentences, answered_at, unanswered_note, seller_reply, seller_replied_at, "
            "suggested_document_type) SELECT :id, id, seller_id, 'What tyres?', 'en', :status, "
            "CAST(:sentences AS jsonb), :answered_at, :note, :reply, :replied_at, :suggested "
            "FROM listing.listings WHERE id = :listing"
        ),
        values,
    )
    return question_id


def _question_rows_0024(engine: Engine) -> dict[uuid.UUID, dict]:
    with engine.connect() as conn:
        rows = conn.execute(
            text(
                "SELECT id, text, status, sentences, unanswered_note, seller_reply, "
                "seller_replied_at, suggested_document_type, answered_at FROM listing.questions"
            )
        ).mappings()
        return {row["id"]: dict(row) for row in rows}


def _seed_listing_0024(engine: Engine, plate: str) -> tuple[uuid.UUID, uuid.UUID]:
    seller_id = uuid.uuid4()
    document_id = uuid.uuid4()
    with engine.begin() as conn:
        conn.execute(
            text(
                "INSERT INTO listing.users (id, email, display_name, password_hash) "
                "VALUES (:id, :email, 'Mig', 'x')"
            ),
            {"id": seller_id, "email": f"{plate}@example.com"},
        )
        listing_id = _listing_030(conn, seller_id, plate, "live")
        conn.execute(
            text(
                "INSERT INTO listing.documents (id, listing_id, s3_key, original_filename, "
                "content_type, size_bytes, sha256, status) VALUES (:id, :listing, 'k', "
                "'licence.pdf', 'application/pdf', 1, :sha, 'uploaded')"
            ),
            {"id": document_id, "listing": listing_id, "sha": "0" * 64},
        )
    return listing_id, document_id


def test_051b_b4_no_history_backfill(database_url: str) -> None:
    url, engine = _scratch_database(database_url, "_history")
    cfg = alembic_config(url)
    command.upgrade(cfg, "0027")
    listing_id, _ = _seed_listing_0024(engine, "1000028")
    command.upgrade(cfg, "head")
    with engine.connect() as conn:
        assert conn.scalar(text("SELECT id FROM listing.listings")) == listing_id
        assert not conn.scalar(text("SELECT count(*) FROM listing.history_vehicles"))
        assert not conn.scalar(text("SELECT count(*) FROM listing.history_listings"))
    engine.dispose()


def test_0025_041_wc2_ac2_quarantines_legacy_failed_licences(database_url: str) -> None:
    url, engine = _scratch_database(database_url, "_mig0025")
    cfg = alembic_config(url)
    command.upgrade(cfg, "0024")
    cases = [
        ("1000521", "7654321", "verified", "other_car", "licence_mismatch"),
        ("1000522", "7654321", "unverified", "unreadable", "licence_unconfirmed"),
        ("1000523", "100-05-23", "verified", "read", None),
    ]
    expected = {}
    for plate, read_plate, verification, status, code in cases:
        listing_id, document_id = _seed_listing_0024(engine, plate)
        with engine.begin() as conn:
            conn.execute(
                text("UPDATE listing.listings SET status = 'check_failed' WHERE id = :id"),
                {"id": listing_id},
            )
            conn.execute(
                text(
                    "UPDATE listing.documents SET status = 'read', document_type = "
                    "'vehicle_licence' WHERE id = :id"
                ),
                {"id": document_id},
            )
            conn.execute(
                text(
                    "INSERT INTO listing.facts (id, listing_id, document_id, source, name, "
                    "value, status, as_of) VALUES (:id, :listing, :document, 'document', "
                    "'plate', CAST(:value AS jsonb), :status, '2026-12-01')"
                ),
                {
                    "id": uuid.uuid4(),
                    "listing": listing_id,
                    "document": document_id,
                    "value": json.dumps(read_plate),
                    "status": verification,
                },
            )
        expected[document_id] = (status, code, plate, read_plate)

    command.upgrade(cfg, "0025")
    with Session(engine) as db:
        for document_id, (status, code, plate, read_plate) in expected.items():
            document = db.execute(
                text("SELECT status, licence_block FROM listing.documents WHERE id=:id"),
                {"id": document_id},
            ).one()
            assert document.status == status
            if code == "licence_mismatch":
                assert document.licence_block == {
                    "code": code,
                    "plate": read_plate,
                    "fields": [{"name": "plate", "registry": plate, "licence": read_plate}],
                }
            elif code == "licence_unconfirmed":
                assert document.licence_block == {"code": code, "plate": None, "fields": []}
            else:
                assert document.licence_block is None
        [fact] = db.query(Fact).all()
        assert fact.value == "100-05-23"
    engine.dispose()


def _apply_catalogue_cutover(engine: Engine, document_id: uuid.UUID, at: datetime) -> None:
    """What the listing service does with 0023's marker on its first start."""
    payload = {"document_id": str(document_id), "catalogue_reread": True}
    with engine.begin() as conn:
        conn.execute(text("DELETE FROM listing.badge_catalogue_upgrade"))
        conn.execute(
            text(
                "INSERT INTO listing.outbox (id, event_type, payload, created_at) "
                "VALUES (:id, 'document.recheck', CAST(:payload AS jsonb), :at)"
            ),
            {"id": uuid.uuid4(), "payload": json.dumps(payload), "at": at},
        )


def _counts_0024(engine: Engine) -> tuple[int, int]:
    with engine.connect() as conn:
        outbox = conn.scalar(text("SELECT count(*) FROM listing.outbox"))
        notifications = conn.scalar(text("SELECT count(*) FROM listing.notifications"))
    return outbox, notifications


def test_0024_retires_legacy_document_sentences_and_keeps_the_rest(database_url):
    """Tomer, 9 Dec 2026: answers from before the catalogue cutover lose the sentences whose
    citations name a document; everything else, retired badges included, and every later
    answer stays."""
    url, engine = _scratch_database(database_url, "_mig0024")
    cfg = alembic_config(url)
    command.upgrade(cfg, "0023")
    listing_id, document_id = _seed_listing_0024(engine, "1000024")
    current_fact_id = uuid.uuid4()
    with engine.begin() as conn:
        conn.execute(
            text(
                "INSERT INTO listing.facts (id, listing_id, source, document_id, name, value, "
                "status, as_of) VALUES (:id, :listing, 'document', :document, 'tyre_front', "
                "'\"205/55 R16\"', 'verified', '2026-12-09')"
            ),
            {"id": current_fact_id, "listing": listing_id, "document": document_id},
        )
    _apply_catalogue_cutover(engine, document_id, CUTOVER)
    document = _document_sentence(document_id)
    mixed = _mixed_sentence(document_id)
    # A citation to a document fact that lacks its document id is still a document's.
    bare_document_fact = _sentence(
        "The tyre size was read.", _citation(f"fact:{current_fact_id}", "fact", TYRE_QUOTE)
    )
    with engine.begin() as conn:
        pure = _question_0024(conn, listing_id, "answered", [document], BEFORE_CUTOVER)
        blocks = _question_0024(
            conn,
            listing_id,
            "answered",
            [
                REGISTRY_SENTENCE,
                document,
                STATEMENT_SENTENCE,
                mixed,
                bare_document_fact,
                STATS_SENTENCE,
            ],
            BEFORE_CUTOVER,
        )
        partly = _question_0024(
            conn,
            listing_id,
            "partly_answered",
            [document],
            BEFORE_CUTOVER,
            unanswered_note="The service dates are not in the documents.",
            suggested_document_type="garage_invoice",
        )
        partly_kept = _question_0024(
            conn,
            listing_id,
            "partly_answered",
            [document, REGISTRY_SENTENCE],
            BEFORE_CUTOVER,
            unanswered_note="The mileage is not in the documents.",
        )
        replied = _question_0024(
            conn,
            listing_id,
            "answered_by_seller",
            [document],
            BEFORE_CUTOVER,
            unanswered_note="The rest.",
            seller_reply="New tyres in 2025.",
        )
        accepted = _question_0024(
            conn,
            listing_id,
            "accepted_by_seller",
            [mixed],
            BEFORE_CUTOVER,
            unanswered_note="The rest.",
        )
        badge_only = _question_0024(
            conn, listing_id, "answered", [LEGACY_BADGE_SENTENCE], BEFORE_CUTOVER
        )
        badges = _question_0024(
            conn,
            listing_id,
            "answered",
            [
                LEGACY_BADGE_SENTENCE,
                BADGE_AND_REGISTRY_SENTENCE,
                _badge_and_document_sentence(document_id),
            ],
            BEFORE_CUTOVER,
        )
        not_provided = _question_0024(conn, listing_id, "not_provided", [], BEFORE_CUTOVER)
        current = _question_0024(conn, listing_id, "answered", [document], AFTER_CUTOVER)
    before = _question_rows_0024(engine)
    counts = _counts_0024(engine)

    command.upgrade(cfg, "0024")
    after = _question_rows_0024(engine)

    assert after[pure]["status"] == "not_provided"
    assert after[pure]["sentences"] == []
    assert after[blocks]["status"] == "answered"
    assert after[blocks]["sentences"] == [REGISTRY_SENTENCE, STATEMENT_SENTENCE, STATS_SENTENCE]
    assert after[partly]["status"] == "not_provided"
    assert after[partly]["sentences"] == []
    assert after[partly]["unanswered_note"] is None
    assert after[partly]["suggested_document_type"] == "garage_invoice"
    assert after[partly_kept] == {**before[partly_kept], "sentences": [REGISTRY_SENTENCE]}
    assert after[replied] == {**before[replied], "sentences": []}
    assert after[accepted]["status"] == "not_provided"
    assert after[accepted]["sentences"] == []
    assert after[badge_only] == before[badge_only]
    assert after[badges] == {
        **before[badges],
        "sentences": [LEGACY_BADGE_SENTENCE, BADGE_AND_REGISTRY_SENTENCE],
    }
    assert after[not_provided] == before[not_provided]
    assert after[current] == before[current]
    for question_id in after:
        unchanged = ("text", "seller_reply", "seller_replied_at", "answered_at")
        assert {k: after[question_id][k] for k in unchanged} == {
            k: before[question_id][k] for k in unchanged
        }
    assert _counts_0024(engine) == counts

    command.downgrade(cfg, "0023")
    assert _question_rows_0024(engine) == after
    command.upgrade(cfg, "head")
    assert _question_rows_0024(engine) == after
    engine.dispose()


def test_0024_with_the_marker_pending_every_stored_answer_is_legacy(database_url):
    """0023 and 0024 run in one upgrade, before the service has applied the marker."""
    url, engine = _scratch_database(database_url, "_mig0024p")
    cfg = alembic_config(url)
    command.upgrade(cfg, "0022")
    listing_id, document_id = _seed_listing_0024(engine, "1000124")
    with engine.begin() as conn:
        legacy = _question_0024(
            conn,
            listing_id,
            "answered",
            [_document_sentence(document_id), REGISTRY_SENTENCE],
            AFTER_CUTOVER,
        )

    command.upgrade(cfg, "head")
    with engine.connect() as conn:
        assert conn.scalar(text("SELECT count(*) FROM listing.badge_catalogue_upgrade")) == 1
    row = _question_rows_0024(engine)[legacy]
    assert row["status"] == "answered"
    assert row["sentences"] == [REGISTRY_SENTENCE]
    engine.dispose()


def test_0024_without_a_marker_or_cutover_event_changes_nothing(database_url):
    """With no way to place the cutover, a current answer must not be taken for a legacy one."""
    url, engine = _scratch_database(database_url, "_mig0024n")
    cfg = alembic_config(url)
    command.upgrade(cfg, "0023")
    listing_id, document_id = _seed_listing_0024(engine, "1000224")
    with engine.begin() as conn:
        conn.execute(text("DELETE FROM listing.badge_catalogue_upgrade"))
        _question_0024(
            conn, listing_id, "answered", [_document_sentence(document_id)], BEFORE_CUTOVER
        )
    before = _question_rows_0024(engine)

    command.upgrade(cfg, "0024")
    assert _question_rows_0024(engine) == before
    engine.dispose()


def test_0024_leaves_questions_outside_the_published_qa_alone(database_url):
    """Only the Q&A a buyer reads changes: not a removed question, nor one on a listing
    that is not public."""
    url, engine = _scratch_database(database_url, "_mig0024u")
    cfg = alembic_config(url)
    command.upgrade(cfg, "0023")
    listing_id, document_id = _seed_listing_0024(engine, "1000324")
    _apply_catalogue_cutover(engine, document_id, CUTOVER)
    sentences = [_document_sentence(document_id)]
    with engine.begin() as conn:
        removed = _question_0024(conn, listing_id, "answered", sentences, BEFORE_CUTOVER)
        conn.execute(
            text("UPDATE listing.questions SET removed_at = :at WHERE id = :id"),
            {"at": BEFORE_CUTOVER, "id": removed},
        )
        seller_id = conn.scalar(
            text("SELECT seller_id FROM listing.listings WHERE id = :id"), {"id": listing_id}
        )
        draft_listing_id = _listing_030(conn, seller_id, "1000325", "draft")
        _question_0024(conn, draft_listing_id, "answered", sentences, BEFORE_CUTOVER)
        published = _question_0024(conn, listing_id, "answered", sentences, BEFORE_CUTOVER)
    before = _question_rows_0024(engine)

    command.upgrade(cfg, "0024")
    after = _question_rows_0024(engine)
    assert after[published]["status"] == "not_provided"
    assert {q: row for q, row in after.items() if q != published} == {
        q: row for q, row in before.items() if q != published
    }
    engine.dispose()


def _badge_0026(
    conn: Connection, listing_id: uuid.UUID, badge: str, present: int, missing: list[str]
) -> None:
    conn.execute(
        text(
            "INSERT INTO listing.badges (listing_id, badge, colour, reasons, coverage, nudges, "
            "evaluated_at) VALUES (:listing, :badge, 'yellow', CAST(:reasons AS jsonb), "
            "CAST(:coverage AS jsonb), '[]', now())"
        ),
        {
            "listing": listing_id,
            "badge": badge,
            "reasons": json.dumps([{"rule_id": f"{badge}.x", "level": "colour", "params": {}}]),
            "coverage": json.dumps(
                {"present": present, "possible": present + len(missing), "missing": missing}
            ),
        },
    )


def test_0026_045_ac9_stored_coverage_loses_the_inspection_report(database_url: str) -> None:
    """045 CV-2: stored badges show the new coverage and the trust rank follows it."""
    url, engine = _scratch_database(database_url, "_mig0026")
    cfg = alembic_config(url)
    command.upgrade(cfg, "0025")
    without_inspection, _ = _seed_listing_0024(engine, "1000261")
    with_inspection, _ = _seed_listing_0024(engine, "1000262")
    with engine.begin() as conn:
        _badge_0026(conn, without_inspection, "seller", 2, ["vehicle_licence", "inspection_report"])
        _badge_0026(conn, without_inspection, "car", 1, ["claims_report", "inspection_report"])
        _badge_0026(conn, with_inspection, "seller", 4, ["mileage"])
        _badge_0026(conn, with_inspection, "car", 4, [])
        conn.execute(text("UPDATE listing.listings SET rank_key = 16020000"))

    command.upgrade(cfg, "0026")
    with engine.connect() as conn:
        coverage = {
            (row.listing_id, row.badge): row.coverage
            for row in conn.execute(text("SELECT listing_id, badge, coverage FROM listing.badges"))
        }
        ranks = dict(conn.execute(text("SELECT id, rank_key FROM listing.listings")).all())
    assert coverage == {
        (without_inspection, "seller"): {
            "present": 2,
            "possible": 3,
            "missing": ["vehicle_licence"],
        },
        (without_inspection, "car"): {"present": 1, "possible": 2, "missing": ["claims_report"]},
        (with_inspection, "seller"): {"present": 3, "possible": 4, "missing": ["mileage"]},
        (with_inspection, "car"): {"present": 3, "possible": 3, "missing": []},
    }
    assert ranks == {without_inspection: 16020000, with_inspection: 14020000}
    command.downgrade(cfg, "0025")
    command.upgrade(cfg, "head")
    engine.dispose()


def _document_0027(conn: Connection, listing_id: uuid.UUID, document_type: str) -> uuid.UUID:
    document_id = uuid.uuid4()
    conn.execute(
        text(
            "INSERT INTO listing.documents (id, listing_id, s3_key, original_filename, "
            "content_type, size_bytes, sha256, status, document_type) VALUES (:id, :listing, "
            "'k', 'scan.pdf', 'application/pdf', 1, :sha, 'read', :type)"
        ),
        {
            "id": document_id,
            "listing": listing_id,
            "sha": document_id.hex * 2,
            "type": document_type,
        },
    )
    return document_id


def _document_fact_0027(conn: Connection, listing_id: uuid.UUID, document_id: uuid.UUID) -> str:
    fact_id = uuid.uuid4()
    conn.execute(
        text(
            "INSERT INTO listing.facts (id, listing_id, source, document_id, name, value, "
            "status, as_of) VALUES (:id, :listing, 'document', :document, "
            "'claims_period.claims_count', '0', 'verified', '2026-12-01')"
        ),
        {"id": fact_id, "listing": listing_id, "document": document_id},
    )
    return f"fact:{fact_id}"


def test_0027_047_ac9_removes_sentences_citing_check_only_documents(database_url: str) -> None:
    """047 AC-9 / SC-10: a sentence citing a policy, a claims report or an `other` document
    goes; every other sentence, question and table stays as it was."""
    url, engine = _scratch_database(database_url, "_mig0027")
    cfg = alembic_config(url)
    command.upgrade(cfg, "0026")
    listing_id, _ = _seed_listing_0024(engine, "1000027")
    with engine.begin() as conn:
        policy = _document_0027(conn, listing_id, "insurance_policy")
        claims = _document_0027(conn, listing_id, "claims_report")
        invoice = _document_0027(conn, listing_id, "garage_invoice")
        claims_fact = _document_fact_0027(conn, listing_id, claims)
    policy_sentence = _sentence(
        "The policy covers towing.",
        _citation(f"chunk:{uuid.uuid4()}", "document", "towing", str(policy)),
    )
    invoice_sentence = _sentence(
        "The car was serviced.",
        _citation(f"chunk:{uuid.uuid4()}", "document", "service", str(invoice)),
    )
    # A fact citation names the claims report through its fact alone.
    claims_sentence = _sentence(
        "No claims were made.", _citation(claims_fact, "fact", "claims_count: 0")
    )
    with engine.begin() as conn:
        policy_only = _question_0024(
            conn,
            listing_id,
            "answered",
            [policy_sentence],
            BEFORE_CUTOVER,
            suggested_document_type="garage_invoice",
        )
        partly = _question_0024(
            conn,
            listing_id,
            "partly_answered",
            [invoice_sentence, claims_sentence],
            BEFORE_CUTOVER,
            unanswered_note="The rest.",
            suggested_document_type="inspection_report",
        )
        registry_only = _question_0024(
            conn, listing_id, "answered", [REGISTRY_SENTENCE], BEFORE_CUTOVER
        )
        removed = _question_0024(conn, listing_id, "answered", [policy_sentence], BEFORE_CUTOVER)
        conn.execute(
            text("UPDATE listing.questions SET removed_at = now() WHERE id = :id"),
            {"id": removed},
        )
        suggested_claims = _question_0024(
            conn,
            listing_id,
            "not_provided",
            [],
            BEFORE_CUTOVER,
            suggested_document_type="claims_report",
        )
    before = _question_rows_0024(engine)
    counts = _counts_0024(engine)

    command.upgrade(cfg, "0027")
    after = _question_rows_0024(engine)

    assert after[policy_only]["status"] == "not_provided"
    assert after[policy_only]["sentences"] == []
    assert after[policy_only]["suggested_document_type"] is None
    assert after[partly]["status"] == "partly_answered"
    assert after[partly]["sentences"] == [invoice_sentence]
    assert after[partly]["unanswered_note"] == "The rest."
    assert after[partly]["suggested_document_type"] == "inspection_report"
    assert after[registry_only] == before[registry_only]
    assert after[removed] == before[removed]
    assert after[suggested_claims] == before[suggested_claims] | {"suggested_document_type": None}
    assert _counts_0024(engine) == counts
    command.downgrade(cfg, "0026")
    command.upgrade(cfg, "head")
    engine.dispose()


def test_051d_populated_0027_shadow_replay_and_rollback(
    database_url: str, settings: Settings
) -> None:
    """C-16, C-21, AC-10. No past import, email, queue drain or indexing on upgrade."""
    from listing.models import Publication
    from listing.publication_upgrade import rebuild

    url, engine = _scratch_database(database_url, "_mig051d")
    cfg = alembic_config(url)
    command.upgrade(cfg, "0027")
    keys = [_seed_listing_0024(engine, plate)[0] for plate in ("1000051", "1000052")]
    now = datetime(2026, 12, 12, tzinfo=UTC)
    with engine.begin() as connection:
        for key in keys:
            _registry_fact_030(connection, key)
        connection.execute(
            text("UPDATE listing.listings SET rank_key=99 WHERE id=:id"), {"id": max(keys)}
        )
    command.upgrade(cfg, "0029")
    with Session(engine) as db:
        pending = Outbox(
            id=uuid.uuid4(),
            event_type="listing.badge_actions_changed",
            payload={"listing_id": str(keys[0]), "evaluation_revision": 1},
            created_at=now,
        )
        db.add(pending)
        db.commit()
    command.upgrade(cfg, "head")
    command.upgrade(cfg, "head")
    shadow = replace(
        settings, database_url=url, history_origin="presentation", disclosure_publication="shadow"
    )
    with Session(engine, info={"settings": shadow}, autoflush=False) as db:
        for _ in range(2):
            assert rebuild(db, now) == {"live": 2, "evaluated": 2, "moved": 2}
            db.commit()
        assert sorted(db.scalars(select(Publication.revision))) == [1, 1]
        assert list(db.scalars(select(Outbox.event_type))) == ["listing.badge_actions_changed"]
        assert db.scalar(text("SELECT count(*) FROM listing.history_events")) == 0
        assert db.scalar(text("SELECT count(*) FROM listing.history_vehicles")) == 0
        assert db.scalar(text("SELECT count(*) FROM listing.documents")) == 2
        assert max(db.scalars(select(Listing.rank_key))) == 99
    engine.dispose()


def test_0036_056b_existing_accounts_keep_their_passwords_and_rollback_is_safe(
    database_url: str,
) -> None:
    """056 Demo B: 0036 is additive. Existing users keep their password hash; a Google-only
    account made after it cannot gain a usable password when 0036 is rolled back."""
    from listing.auth import hash_password, verify_password

    url, engine = _scratch_database(database_url, "_mig056b")
    cfg = alembic_config(url)
    command.upgrade(cfg, "0035")
    email_user, google_user = uuid.uuid4(), uuid.uuid4()
    stored_hash = hash_password("existing-password")
    with engine.begin() as conn:
        conn.execute(
            text(
                "INSERT INTO listing.users (id, email, display_name, password_hash) "
                "VALUES (:id, 'existing@example.com', 'Existing', :hash)"
            ),
            {"id": email_user, "hash": stored_hash},
        )
    command.upgrade(cfg, "0036")
    with engine.begin() as conn:
        assert (
            conn.scalar(
                text("SELECT password_hash FROM listing.users WHERE id = :id"), {"id": email_user}
            )
            == stored_hash
        )
        conn.execute(
            text(
                "INSERT INTO listing.users (id, email, display_name, password_hash) "
                "VALUES (:id, 'google@example.com', 'Google', NULL)"
            ),
            {"id": google_user},
        )
        conn.execute(
            text(
                "INSERT INTO listing.user_identities (provider, subject, user_id, created_at) "
                "VALUES ('google', 'sub-1', :id, now())"
            ),
            {"id": google_user},
        )
        with pytest.raises(IntegrityError), conn.begin_nested():
            conn.execute(
                text(
                    "INSERT INTO listing.user_identities (provider, subject, user_id, created_at)"
                    " VALUES ('google', 'sub-1', :id, now())"
                ),
                {"id": email_user},
            )
    command.downgrade(cfg, "0035")
    with engine.begin() as conn:
        rows = dict(conn.execute(text("SELECT id, password_hash FROM listing.users")).all())
    assert rows[email_user] == stored_hash
    assert not verify_password(rows[google_user], "")
    assert not verify_password(rows[google_user], "!")
    assert "user_identities" not in inspect(engine).get_table_names(schema="listing")
    command.upgrade(cfg, "head")
    engine.dispose()


def test_0037_059e_e4_populated_rows_become_legacy_and_rollback_keeps_edits(
    database_url: str,
) -> None:
    """059E E4, AT-3: 0037 is additive. Existing titles stay as stored and read as legacy in
    both languages. After a rollback, a title edited under 0037 is still the stored text the
    previous build shows."""
    url, engine = _scratch_database(database_url, "_mig059e")
    cfg = alembic_config(url)
    command.upgrade(cfg, "0036")
    seller_id = uuid.uuid4()
    with engine.begin() as conn:
        conn.execute(
            text(
                "INSERT INTO listing.users (id, email, display_name, password_hash) "
                "VALUES (:id, 'title@example.com', 'Title', 'x')"
            ),
            {"id": seller_id},
        )
        old = _listing_030(conn, seller_id, "1000037", "live")
    command.upgrade(cfg, "0037")
    with engine.begin() as conn:
        row = conn.execute(
            text(
                "SELECT title_he, title_en, title_source_he, title_source_en "
                "FROM listing.listings WHERE id = :id"
            ),
            {"id": old},
        ).one()
        assert tuple(row) == ("a car", "a car", "legacy", "legacy")
        with pytest.raises(IntegrityError), conn.begin_nested():
            conn.execute(text("UPDATE listing.listings SET title_source_he = 'guessed'"))
        conn.execute(
            text(
                "UPDATE listing.listings SET title_he = 'כותרת שלי', title_source_he = 'manual' "
                "WHERE id = :id"
            ),
            {"id": old},
        )
    command.downgrade(cfg, "0036")
    columns = {c["name"] for c in inspect(engine).get_columns("listings", schema="listing")}
    assert {"title_source_he", "title_source_en"}.isdisjoint(columns)
    with engine.begin() as conn:
        titles = conn.execute(
            text("SELECT title_he, title_en FROM listing.listings WHERE id = :id"), {"id": old}
        ).one()
    assert tuple(titles) == ("כותרת שלי", "a car")
    command.upgrade(cfg, "head")
    engine.dispose()


def _listing_columns(engine: Engine) -> list[tuple]:
    return [
        (c["name"], str(c["type"]), c["nullable"])
        for c in inspect(engine).get_columns("listings", schema="listing")
    ]


def _draft_0038(
    conn: Connection, owner_id: uuid.UUID, plate: str, card: dict = CARD_030, **values
) -> uuid.UUID:
    draft_id = uuid.uuid4()
    columns = {"mileage": None, "starting_price": None, "reserve_price": None} | values
    conn.execute(
        text(
            "INSERT INTO listing.seller_drafts (id, owner_id, plate, car, mileage, "
            "starting_price, reserve_price, revision, created_at, updated_at) VALUES (:id, "
            ":owner, :plate, :car, :mileage, :starting_price, :reserve_price, 1, now(), now())"
        ),
        {"id": draft_id, "owner": owner_id, "plate": plate, "car": json.dumps(card)} | columns,
    )
    return draft_id


def test_0038_059f_f5_populated_upgrade_constraints_and_safe_rollback(
    database_url: str, settings: Settings
) -> None:
    """059F F5: 0038 adds two tables and changes no listing. One open draft per seller and
    car; a second seller's draft and a converted draft do not collide. Values that break the
    auction rules cannot be stored. A downgrade refuses to drop saved drafts; with writes
    off, the current build still reads them."""
    url, engine = _scratch_database(database_url, "_mig059f")
    cfg = alembic_config(url)
    command.upgrade(cfg, "0037")
    with engine.begin() as conn:
        seller_id, other_id = uuid.uuid4(), uuid.uuid4()
        for user_id, email in ((seller_id, "a@example.com"), (other_id, "b@example.com")):
            conn.execute(
                text(
                    "INSERT INTO listing.users (id, email, display_name, password_hash) "
                    "VALUES (:id, :email, 'Seller', 'x')"
                ),
                {"id": user_id, "email": email},
            )
        live = _listing_030(conn, seller_id, "1000038", "live")
        _listing_030(conn, seller_id, "1000039", "closed")
    columns_before = _listing_columns(engine)
    command.upgrade(cfg, "0038")
    assert _listing_columns(engine) == columns_before
    with engine.begin() as conn:
        assert conn.scalar(text("SELECT count(*) FROM listing.listings")) == 2
        with pytest.raises(IntegrityError), conn.begin_nested():
            _listing_030(conn, other_id, "1000038", "live")
        kept = _draft_0038(conn, seller_id, "1000040", mileage=50_000)
        _draft_0038(conn, other_id, "1000040")
        with pytest.raises(IntegrityError), conn.begin_nested():
            _draft_0038(conn, seller_id, "1000040")
        conn.execute(
            text("UPDATE listing.seller_drafts SET state = 'converted' WHERE id = :id"),
            {"id": kept},
        )
        _draft_0038(conn, seller_id, "1000040")
        for bad in (
            {"mileage": -1},
            {"starting_price": 0},
            {"starting_price": 50_000, "reserve_price": 40_000},
        ):
            with pytest.raises(IntegrityError), conn.begin_nested():
                _draft_0038(conn, seller_id, "1000041", **bad)
        with pytest.raises(IntegrityError), conn.begin_nested():
            conn.execute(text("UPDATE listing.seller_drafts SET deferred_steps = '{review}'"))
    with pytest.raises(RuntimeError, match="private drafts"):
        command.downgrade(cfg, "0037")
    tables = inspect(engine).get_table_names(schema="listing")
    assert {"seller_drafts", "seller_draft_operations"} <= set(tables)

    command.upgrade(cfg, "head")  # the current build reads drafts on its own schema (059G)
    app = create_app(replace(settings, database_url=url), configure_logs=False)
    try:
        with TestClient(app) as client:
            sign_up(client, email="reader@example.com")
            reader = app.state.engine
            with reader.begin() as conn:
                reader_id = conn.scalar(
                    text("SELECT id FROM listing.users WHERE email = 'reader@example.com'")
                )
                card = {"plate": "1000042", "status": "personal_import"}
                saved = _draft_0038(conn, reader_id, "1000042", card, mileage=42_000)
            assert app.state.settings.seller_drafts_enabled is False
            draft = client.get(f"/api/v1/sell/drafts/{saved}").json()
            assert draft["terms"] == {"mileage": 42_000}
            assert client.get("/api/v1/sell/drafts").json()["total"] == 1
            with reader.connect() as conn:
                status = conn.scalar(
                    text("SELECT status FROM listing.listings WHERE id = :id"), {"id": live}
                )
            assert status == "live"
    finally:
        app.state.engine.dispose()

    with engine.begin() as conn:
        conn.execute(text("DELETE FROM listing.seller_drafts"))
    command.downgrade(cfg, "0037")
    assert "seller_drafts" not in inspect(engine).get_table_names(schema="listing")
    assert _listing_columns(engine) == columns_before
    command.upgrade(cfg, "head")
    engine.dispose()


def test_0038_059f_f5_historic_listings_read_submit_and_delete_after_upgrade(
    database_url: str, settings: Settings
) -> None:
    """059F F5 on a populated 0037 database: after 0038 a historic live listing reads as
    before, a complete draft saved before the upgrade is submitted, another is deleted, and
    with draft writes off a seller's saved intake is still read and deleted while no new
    one can be started."""
    from listing.auth import hash_password

    url, engine = _scratch_database(database_url, "_mig059f5")
    cfg = alembic_config(url)
    command.upgrade(cfg, "0037")
    seller_id = uuid.uuid4()
    plates = ("1000050", "1000051", "1000052")
    with Session(engine) as db, db.begin():
        db.add_all(Vehicle(**vehicle_row(plate)) for plate in plates)
        db.flush()
        cards = {plate: car_card(db, db.get(Vehicle, plate)) for plate in plates}
        conn = db.connection()
        conn.execute(
            text(
                "INSERT INTO listing.users (id, email, display_name, password_hash) "
                "VALUES (:id, 'historic@example.com', 'Seller', :hash)"
            ),
            {"id": seller_id, "hash": hash_password("historic-password")},
        )
        live = _listing_030(conn, seller_id, "1000050", "live", cards["1000050"])
        complete = _listing_030(conn, seller_id, "1000051", "draft", cards["1000051"])
        unwanted = _listing_030(conn, seller_id, "1000052", "draft", cards["1000052"])
        conn.execute(
            text("UPDATE listing.listings SET ends_at = now() + interval '1 day' WHERE id = :id"),
            {"id": live},
        )
        conn.execute(
            text(
                "INSERT INTO listing.photos (id, listing_id, s3_key, content_type, size_bytes, "
                "position) VALUES (:id, :listing, 'photos/historic.jpg', 'image/jpeg', 10, 0)"
            ),
            {"id": uuid.uuid4(), "listing": complete},
        )
    command.upgrade(cfg, "0038")
    with engine.begin() as conn:
        card = {"plate": "1000053", "status": "personal_import"}
        saved = _draft_0038(conn, seller_id, "1000053", card, mileage=42_000)
    # The current build runs on the current schema; later migrations add no listing rows.
    command.upgrade(cfg, "head")

    app = create_app(replace(settings, database_url=url), configure_logs=False)
    try:
        with TestClient(app) as client:
            assert app.state.settings.seller_drafts_enabled is False
            signed_in = client.post(
                "/api/v1/sessions",
                json={"email": "historic@example.com", "password": "historic-password"},
            )
            assert signed_in.status_code == 200, signed_in.text
            read = client.get(f"/api/v1/listings/{live}")
            assert read.status_code == 200, read.text
            assert (read.json()["status"], read.json()["title"]["en"]) == ("live", "a car")
            submitted = client.post(f"/api/v1/listings/{complete}/submit")
            assert submitted.status_code == 202, submitted.text
            assert submitted.json()["status"] == "checking"
            assert client.delete(f"/api/v1/listings/{unwanted}").status_code == 204

            refused = client.post(
                "/api/v1/sell/drafts", json={"plate": "1000054", "operation_id": str(uuid.uuid4())}
            )
            assert refused.json()["code"] == "draft_writes_disabled"
            assert client.get(f"/api/v1/sell/drafts/{saved}").json()["terms"] == {"mileage": 42_000}
            removed = client.delete(
                f"/api/v1/sell/drafts/{saved}",
                params={"expected_revision": 1, "operation_id": str(uuid.uuid4())},
            )
            assert removed.status_code == 204
            assert client.get("/api/v1/sell/drafts").json()["total"] == 0
    finally:
        app.state.engine.dispose()

    with engine.begin() as conn:
        statuses = dict(conn.execute(text("SELECT id, status FROM listing.listings")).all())
    assert statuses == {live: "live", complete: "checking"}
    command.downgrade(cfg, "0037")  # nothing private left, so the rollback may drop the tables
    command.upgrade(cfg, "head")
    engine.dispose()


def test_0039_056j2_populated_upgrade_keeps_legacy_galleries_and_guards_rollback(
    database_url: str, settings: Settings
) -> None:
    """056 J2: 0039 adds two tables and creates no row, so a published gallery reads as
    legacy and nothing is reviewed. A downgrade refuses while an upload or review is held;
    switched off, the current build keeps the public set. Empty, it rolls back cleanly."""
    from listing.auth import hash_password

    url, engine = _scratch_database(database_url, "_mig056j2")
    cfg = alembic_config(url)
    command.upgrade(cfg, "0038")
    seller_id, photo_id = uuid.uuid4(), uuid.uuid4()
    with Session(engine) as db, db.begin():
        db.add(Vehicle(**vehicle_row("1000060")))
        db.flush()
        card = car_card(db, db.get(Vehicle, "1000060"))
        conn = db.connection()
        conn.execute(
            text(
                "INSERT INTO listing.users (id, email, display_name, password_hash) "
                "VALUES (:id, 'legacy@example.com', 'Seller', :hash)"
            ),
            {"id": seller_id, "hash": hash_password("legacy-password")},
        )
        live = _listing_030(conn, seller_id, "1000060", "live", card)
        conn.execute(
            text("UPDATE listing.listings SET ends_at = now() + interval '1 day' WHERE id = :id"),
            {"id": live},
        )
        conn.execute(
            text(
                "INSERT INTO listing.photos (id, listing_id, s3_key, content_type, size_bytes, "
                "position) VALUES (:id, :listing, 'photos/legacy.jpg', 'image/jpeg', 10, 1)"
            ),
            {"id": photo_id, "listing": live},
        )
    columns_before = _listing_columns(engine)
    command.upgrade(cfg, "0039")
    assert _listing_columns(engine) == columns_before
    with engine.connect() as conn:
        assert conn.scalar(text("SELECT count(*) FROM listing.gallery_reviews")) == 0
        assert conn.scalar(text("SELECT count(*) FROM listing.staged_photos")) == 0

    app = create_app(
        replace(settings, database_url=url, gallery_review_enabled=True), configure_logs=False
    )
    try:
        with TestClient(app) as client:
            signed_in = client.post(
                "/api/v1/sessions",
                json={"email": "legacy@example.com", "password": "legacy-password"},
            )
            assert signed_in.status_code == 200, signed_in.text
            owner = client.get(f"/api/v1/listings/{live}").json()
            assert owner["photos"][0]["id"] == str(photo_id)
            review = owner["gallery_review"]
            assert (review["legacy"], review["items"], review["ready"]) == (True, [], False)
            with TestClient(app) as visitor:
                public = visitor.get(f"/api/v1/listings/{live}").json()
            assert [p["id"] for p in public["photos"]] == [str(photo_id)]
            assert "gallery_review" not in public
    finally:
        app.state.engine.dispose()

    staged_id = uuid.uuid4()
    with engine.begin() as conn:
        conn.execute(
            text(
                "INSERT INTO listing.staged_photos (id, listing_id, s3_key, content_type, "
                "size_bytes, created_at) VALUES (:id, :listing, 'photos/new.jpg', "
                "'image/png', 10, now())"
            ),
            {"id": staged_id, "listing": live},
        )
        with pytest.raises(IntegrityError), conn.begin_nested():
            conn.execute(
                text(
                    "INSERT INTO listing.gallery_reviews (listing_id, photo_ids, order_revision, "
                    "state, attempts, updated_at) VALUES (:listing, '{}', 0, 'lost', 0, now())"
                ),
                {"listing": live},
            )
    with pytest.raises(RuntimeError, match="GALLERY_REVIEW_ENABLED off"):
        command.downgrade(cfg, "0038")
    with engine.connect() as conn:
        old_reader = conn.execute(
            text("SELECT id FROM listing.photos WHERE listing_id = :id"), {"id": live}
        ).scalars()
        assert list(old_reader) == [photo_id]
    with engine.begin() as conn:
        conn.execute(text("DELETE FROM listing.staged_photos"))
    command.downgrade(cfg, "0038")
    tables = set(inspect(engine).get_table_names(schema="listing"))
    assert {"staged_photos", "gallery_reviews"}.isdisjoint(tables)
    command.upgrade(cfg, "head")
    engine.dispose()


def test_0040_059g_populated_upgrade_reads_drafts_and_guards_rollback(
    database_url: str, settings: Settings
) -> None:
    """059G: 0040 adds three tables and a nullable column and changes no existing row. A
    0039 draft and its receipt still read, with no files; with writes switched off the
    owner can still read and delete. A downgrade refuses while a private file or an owed
    cleanup exists, and rolls back cleanly once none is left."""
    from listing.auth import hash_password

    url, engine = _scratch_database(database_url, "_mig059g")
    cfg = alembic_config(url)
    command.upgrade(cfg, "0039")
    seller_id, operation = uuid.uuid4(), uuid.uuid4()
    with engine.begin() as conn:
        conn.execute(
            text(
                "INSERT INTO listing.users (id, email, display_name, password_hash) "
                "VALUES (:id, 'drafter@example.com', 'Seller', :hash)"
            ),
            {"id": seller_id, "hash": hash_password("drafter-password")},
        )
        card = {"plate": "1000070", "status": "personal_import"}
        draft_id = _draft_0038(conn, seller_id, "1000070", card, mileage=50_000)
        conn.execute(
            text(
                "INSERT INTO listing.seller_draft_operations (owner_id, operation_id, draft_id, "
                "request_digest, status_code, created_at) VALUES (:owner, :op, :draft, "
                "repeat('a', 64), 201, now())"
            ),
            {"owner": seller_id, "op": operation, "draft": draft_id},
        )
    columns_before = _listing_columns(engine)
    command.upgrade(cfg, "0040")
    assert _listing_columns(engine) == columns_before
    with engine.connect() as conn:
        assert conn.scalar(text("SELECT file_id FROM listing.seller_draft_operations")) is None
        assert conn.scalar(text("SELECT count(*) FROM listing.seller_draft_files")) == 0

    app = create_app(replace(settings, database_url=url), configure_logs=False)  # writes off
    try:
        with TestClient(app) as client:
            signed_in = client.post(
                "/api/v1/sessions",
                json={"email": "drafter@example.com", "password": "drafter-password"},
            )
            assert signed_in.status_code == 200, signed_in.text
            draft = client.get(f"/api/v1/sell/drafts/{draft_id}").json()
            assert (draft["files"], draft["terms"]) == ([], {"mileage": 50_000})
            file_id = uuid.uuid4()
            with engine.begin() as conn:
                conn.execute(
                    text(
                        "INSERT INTO listing.seller_draft_files (id, draft_id, purpose, s3_key, "
                        "original_filename, content_type, size_bytes, sha256, position, "
                        "created_at) VALUES (:id, :draft, 'gallery', 'drafts/x/files/y.png', "
                        "'car.png', 'image/png', 10, repeat('b', 64), 1, now())"
                    ),
                    {"id": file_id, "draft": draft_id},
                )
                with pytest.raises(IntegrityError), conn.begin_nested():
                    conn.execute(
                        text(
                            "UPDATE listing.seller_draft_files SET purpose = 'plate' WHERE id = :id"
                        ),
                        {"id": file_id},
                    )
            listed = client.get(f"/api/v1/sell/drafts/{draft_id}").json()["files"]
            assert [f["id"] for f in listed] == [str(file_id)]
            with pytest.raises(RuntimeError, match="private files"):
                command.downgrade(cfg, "0039")
            removed = client.delete(
                f"/api/v1/sell/drafts/{draft_id}/files/{file_id}",
                params={"expected_revision": 1, "operation_id": str(uuid.uuid4())},
            )
            assert removed.status_code == 204, removed.text
    finally:
        app.state.engine.dispose()
    with engine.begin() as conn:  # the object is owed until storage confirms its deletion
        conn.execute(text("DELETE FROM listing.seller_draft_file_cleanup"))
    command.downgrade(cfg, "0039")
    tables = set(inspect(engine).get_table_names(schema="listing"))
    assert {"seller_draft_files", "seller_draft_galleries", "seller_draft_file_cleanup"}.isdisjoint(
        tables
    )
    with engine.connect() as conn:
        assert conn.scalar(text("SELECT count(*) FROM listing.seller_drafts")) == 1
    command.upgrade(cfg, "head")
    engine.dispose()
