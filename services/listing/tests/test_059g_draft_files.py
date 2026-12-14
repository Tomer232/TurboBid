"""059G G1, G2: a seller draft's private files (DF-1 to DF-3) and their cleanup.

Postgres and the outbox are real, S3 is moto, agent-service is FakeReviewer. Every request
goes through the HTTP boundary with real session cookies. Made-up plates only.
"""

from __future__ import annotations

import json
import logging
import uuid
from collections.abc import Iterator
from dataclasses import replace
from datetime import UTC, datetime, timedelta
from pathlib import Path

import pytest
from botocore.exceptions import ClientError
from comparison_testkit import add_mileage
from draft_testkit import (
    DRAFTS,
    change,
    changed,
    new_id,
    remove,
    remove_file,
    reread,
    start,
    started,
    upload_file,
    uploaded,
)
from gallery_testkit import FakeReviewer, enable_gallery_review, run_review
from listing.db import make_sessionmaker
from listing.draft_file_cleanup import retire_owed_objects
from listing.models import Outbox, SellerDraftFile, SellerDraftFileCleanup
from listing.schemas import DraftFileUploadOut, ListingDestinationOut, SellDraftOut
from listing_testkit import (
    dashboard_photo,
    jpeg_bytes,
    object_keys,
    pdf_bytes,
    png_bytes,
    sign_up,
)
from sqlalchemy import func, select
from sqlalchemy.orm import Session

PLATE = "1234567"
PDF = "application/pdf"
JPEG = "image/jpeg"
REVIEW_REQUESTED = "listing.gallery_review_requested"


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


@pytest.fixture
def reviewer(app, monkeypatch, drafts_on) -> Iterator[FakeReviewer]:
    fake = FakeReviewer()
    original = enable_gallery_review(app)
    monkeypatch.setattr(app.state.agent_client, "review_gallery", fake, raising=False)
    yield fake
    app.state.settings = original


def _count(db, model, *where) -> int:
    db.expire_all()
    return db.scalar(select(func.count()).select_from(model).where(*where)) or 0


def _bytes(client, draft: dict, file_id: str) -> bytes:
    resp = client.get(f"{DRAFTS}/{draft['id']}/files/{file_id}")
    assert resp.status_code == 200, resp.text
    assert resp.headers["cache-control"] == "private, no-store"
    return resp.content


def _ids(draft: dict, purpose: str | None = None) -> list[str]:
    return [f["id"] for f in draft["files"] if purpose is None or f["purpose"] == purpose]


def _sign_in(client, email: str) -> None:
    resp = client.post(
        "/api/v1/sessions", json={"email": email, "password": "correct horse battery"}
    )
    assert resp.status_code == 200, resp.text


# ---------- G1: files across devices, order, replacement and every limit ----------


def test_g1_upload_resume_reorder_replace_with_exact_bytes(client, make_client, drafts_on, car):
    email = "seller@example.com"
    sign_up(client, email=email)
    draft = started(client, car)
    exterior = png_bytes(1)
    draft = uploaded(client, draft, "gallery", exterior)
    assert draft["next_step"] == "mileage"  # an exterior before the mileage
    [first] = draft["files"]
    assert (first["purpose"], first["position"], first["size_bytes"]) == (
        "gallery",
        1,
        len(exterior),
    )

    other_device = make_client()
    _sign_in(other_device, email)
    resumed = reread(other_device, draft)
    same = reread(client, draft)
    assert resumed | {"server_time": None} == same | {"server_time": None}
    assert _ids(resumed) == [first["id"]]
    licence, odometer, side = (
        pdf_bytes(2, seed=1),
        dashboard_photo(datetime(2026, 12, 1)),
        png_bytes(2),
    )
    resumed = uploaded(
        other_device, resumed, "document", licence, filename="licence.pdf", content_type=PDF
    )
    resumed = uploaded(
        other_device, resumed, "odometer", odometer, filename="dash.jpg", content_type=JPEG
    )
    resumed = uploaded(other_device, resumed, "gallery", side)
    gallery = _ids(resumed, "gallery")
    assert [f["purpose"] for f in resumed["files"]] == [
        "gallery",
        "gallery",
        "document",
        "odometer",
    ]
    assert resumed["files"][2]["page_count"] == 2

    reordered = changed(client, reread(client, resumed), gallery_order=gallery[::-1])
    assert _ids(reordered, "gallery") == gallery[::-1]
    assert reordered["revision"] == resumed["revision"] + 1

    replaced = remove_file(client, reordered, gallery[0])
    assert replaced.status_code == 204
    after = uploaded(client, reread(client, reordered), "gallery", png_bytes(3))
    new_gallery = _ids(after, "gallery")
    assert new_gallery[0] == gallery[1] and gallery[0] not in new_gallery
    assert _bytes(client, after, gallery[1]) == side
    assert _bytes(client, after, new_gallery[1]) == png_bytes(3)
    assert _bytes(other_device, after, _ids(after, "document")[0]) == licence
    assert _bytes(other_device, after, _ids(after, "odometer")[0]) == odometer


def test_g1_limits_types_and_duplicates(client, drafts_on, car):
    sign_up(client)
    draft = started(client, car)
    for seed in range(8):
        draft = uploaded(client, draft, "gallery", png_bytes(seed))
    ninth = upload_file(client, draft, "gallery", png_bytes(99))
    assert (ninth.status_code, ninth.json()["code"]) == (409, "too_many_photos")
    for seed in range(9):
        draft = uploaded(client, draft, "document", pdf_bytes(seed=seed), content_type=PDF)
    draft = uploaded(client, draft, "odometer", jpeg_bytes(7), content_type=JPEG)
    eleventh = upload_file(client, draft, "document", pdf_bytes(seed=50), content_type=PDF)
    assert (eleventh.status_code, eleventh.json()["code"]) == (409, "too_many_documents")
    assert reread(client, draft)["revision"] == draft["revision"]


@pytest.mark.parametrize(
    ("purpose", "data", "status", "code"),
    [
        ("gallery", png_bytes(1) + b"\0" * (5 * 1024 * 1024), 413, "file_too_large"),
        ("document", pdf_bytes() + b"\0" * (10 * 1024 * 1024), 413, "file_too_large"),
        ("gallery", b"not an image at all", 415, "unsupported_file_type"),
        ("gallery", pdf_bytes(), 415, "unsupported_file_type"),
        ("document", b"%PDF-1.7 broken", 415, "unsupported_file_type"),
        ("document", pdf_bytes(21), 422, "too_many_pages"),
    ],
)
def test_g1_bad_files_are_refused_without_a_change(
    client, drafts_on, car, aws, db, purpose, data, status, code
):
    sign_up(client)
    draft = started(client, car)
    resp = upload_file(client, draft, purpose, data, content_type="image/png")
    assert (resp.status_code, resp.json()["code"]) == (status, code)
    assert reread(client, draft)["revision"] == draft["revision"]
    assert object_keys(aws.s3, "drafts/") == []
    assert _count(db, SellerDraftFile) == _count(db, SellerDraftFileCleanup) == 0


def test_g1_duplicate_evidence_is_refused_but_a_repeated_photo_is_not(client, drafts_on, car):
    sign_up(client)
    draft = uploaded(client, started(client, car), "document", pdf_bytes(), content_type=PDF)
    again = upload_file(client, draft, "odometer", pdf_bytes(), content_type=PDF)
    assert (again.status_code, again.json()["code"]) == (409, "duplicate_document")
    draft = uploaded(client, draft, "gallery", png_bytes(1))
    draft = uploaded(client, draft, "gallery", png_bytes(1))
    assert len(_ids(draft, "gallery")) == 2


def test_g1_another_account_reads_and_changes_nothing(client, make_client, drafts_on, car):
    sign_up(client)
    draft = uploaded(client, started(client, car), "gallery", png_bytes(1))
    [file_id] = _ids(draft)
    path = f"{DRAFTS}/{draft['id']}/files/{file_id}"
    stranger = make_client()
    sign_up(stranger)
    assert stranger.get(path).status_code == 404
    assert stranger.get(path, headers={"If-None-Match": f'"{file_id}"'}).status_code == 404
    assert remove_file(stranger, draft, file_id).status_code == 404
    assert upload_file(stranger, draft, "gallery", png_bytes(2)).status_code == 404
    guest = make_client()
    assert guest.get(path).status_code == 401
    cached = client.get(path, headers={"If-None-Match": f'"{file_id}"'})
    assert cached.status_code == 304
    assert cached.headers["cache-control"] == "private, no-store"
    assert _ids(reread(client, draft)) == [file_id]


def test_g1_writes_off_keeps_reading_and_deleting(client, app, drafts_on, car):
    sign_up(client)
    draft = uploaded(client, started(client, car), "gallery", png_bytes(1))
    [file_id] = _ids(draft)
    app.state.settings = replace(app.state.settings, seller_drafts_enabled=False)
    refused = upload_file(client, draft, "gallery", png_bytes(2))
    assert (refused.status_code, refused.json()["code"]) == (409, "draft_writes_disabled")
    assert _bytes(client, draft, file_id) == png_bytes(1)
    assert remove_file(client, draft, file_id).status_code == 204
    assert reread(client, draft)["files"] == []


# ---------- G2: lost replies, failures and cleanup ----------


def test_g2_lost_reply_replays_one_attachment_and_conflicts_on_change(
    client, drafts_on, car, db, aws
):
    sign_up(client)
    draft = started(client, car)
    operation = new_id()
    first = upload_file(client, draft, "gallery", png_bytes(1), operation_id=operation)
    again = upload_file(client, draft, "gallery", png_bytes(1), operation_id=operation)
    assert first.status_code == again.status_code == 201
    assert first.json()["file"]["id"] == again.json()["file"]["id"]
    assert again.json()["revision"] == first.json()["revision"] == draft["revision"] + 1
    assert _count(db, SellerDraftFile) == 1 and len(object_keys(aws.s3, "drafts/")) == 1
    for other in (
        upload_file(client, draft, "gallery", png_bytes(2), operation_id=operation),
        upload_file(client, draft, "odometer", png_bytes(1), operation_id=operation),
        upload_file(
            client,
            draft | {"id": str(uuid.uuid4())},
            "gallery",
            png_bytes(1),
            operation_id=operation,
        ),
    ):
        assert (other.status_code, other.json()["code"]) == (409, "operation_conflict")
    assert _count(db, SellerDraftFile) == 1
    assert _count(db, SellerDraftFileCleanup) == 0
    assert len(object_keys(aws.s3, "drafts/")) == 1


def test_g2_replay_after_deletion_resurrects_nothing(client, drafts_on, car, db, aws):
    sign_up(client)
    draft = started(client, car)
    operation = new_id()
    created = upload_file(client, draft, "gallery", png_bytes(1), operation_id=operation).json()
    current = reread(client, draft)
    deletion = new_id()
    assert remove_file(client, current, created["file"]["id"], deletion).status_code == 204
    assert remove_file(client, current, created["file"]["id"], deletion).status_code == 204
    replay = upload_file(client, draft, "gallery", png_bytes(1), operation_id=operation)
    assert (replay.status_code, replay.json()["code"]) == (404, "draft_file_not_found")
    assert reread(client, draft)["files"] == []
    assert _count(db, SellerDraftFile) == _count(db, SellerDraftFileCleanup) == 0
    assert object_keys(aws.s3, "drafts/") == []


def test_g2_storage_failure_leaves_nothing_and_the_retry_works(
    client, app, drafts_on, car, db, aws, monkeypatch
):
    sign_up(client)
    draft = started(client, car)
    operation = new_id()
    store = app.state.file_store

    def broken_put(*_args, **_kwargs):
        raise RuntimeError("storage is down")

    monkeypatch.setattr(store, "put", broken_put)
    failed = upload_file(client, draft, "gallery", png_bytes(1), operation_id=operation)
    monkeypatch.undo()
    assert failed.status_code == 500
    assert reread(client, draft)["revision"] == draft["revision"]
    assert _count(db, SellerDraftFile) == _count(db, SellerDraftFileCleanup) == 0
    retried = upload_file(client, draft, "gallery", png_bytes(1), operation_id=operation)
    assert retried.status_code == 201
    assert len(object_keys(aws.s3, "drafts/")) == 1


def test_g2_database_failure_after_the_put_deletes_the_object(
    client, drafts_on, car, db, aws, monkeypatch
):
    sign_up(client)
    draft = started(client, car)
    original_commit = Session.commit

    def fail_with_the_file(self):
        if any(isinstance(row, SellerDraftFile) for row in self.new):
            raise RuntimeError("database went away")
        return original_commit(self)

    monkeypatch.setattr(Session, "commit", fail_with_the_file)
    failed = upload_file(client, draft, "gallery", png_bytes(1))
    monkeypatch.undo()
    assert failed.status_code == 500
    assert object_keys(aws.s3, "drafts/") == []
    assert _count(db, SellerDraftFile) == _count(db, SellerDraftFileCleanup) == 0
    assert reread(client, draft)["revision"] == draft["revision"]


def test_g2_a_failed_delete_stays_owed_and_the_pass_retires_it_without_logging_keys(
    client, app, drafts_on, car, db, aws, monkeypatch, caplog
):
    sign_up(client)
    draft = uploaded(client, started(client, car), "gallery", png_bytes(1))
    [file_id] = _ids(draft)
    key = db.scalar(select(SellerDraftFile.s3_key))
    store = app.state.file_store

    def broken_delete(_key):
        raise ClientError({"Error": {"Code": "500", "Message": "down"}}, "DeleteObject")

    monkeypatch.setattr(store, "delete", broken_delete)
    with caplog.at_level(logging.INFO):
        assert remove_file(client, draft, file_id).status_code == 204
    monkeypatch.undo()
    assert key not in caplog.text and PLATE not in caplog.text
    assert _count(db, SellerDraftFileCleanup) == 1
    assert len(object_keys(aws.s3, "drafts/")) == 1
    sessions = make_sessionmaker(app.state.engine)
    soon = datetime.now(UTC) + timedelta(minutes=5)
    assert retire_owed_objects(sessions, store, lambda: soon) == 0  # an upload may own it yet
    later = datetime.now(UTC) + timedelta(hours=2)
    assert retire_owed_objects(sessions, store, lambda: later) == 1
    assert object_keys(aws.s3, "drafts/") == []
    assert _count(db, SellerDraftFileCleanup) == 0


def test_g2_deleting_the_draft_deletes_its_objects(client, drafts_on, car, db, aws):
    sign_up(client)
    draft = uploaded(client, started(client, car), "gallery", png_bytes(1))
    draft = uploaded(client, draft, "document", pdf_bytes(), content_type=PDF)
    assert remove(client, draft["id"], draft["revision"]).status_code == 204
    assert object_keys(aws.s3, "drafts/") == []
    assert _count(db, SellerDraftFile) == _count(db, SellerDraftFileCleanup) == 0


def test_g2_delete_during_review_and_late_review_change_nothing(
    client, drafts_on, car, reviewer, db
):
    sign_up(client)
    draft = uploaded(client, started(client, car), "gallery", png_bytes(1))
    draft = uploaded(client, draft, "gallery", png_bytes(2))
    keep, drop = _ids(draft, "gallery")

    def seller_deletes_meanwhile(_body) -> None:
        reviewer.during = None
        assert remove_file(client, reread(client, draft), drop).status_code == 204

    reviewer.during = seller_deletes_meanwhile
    late = run_review(client, draft["id"])
    assert (late.status_code, late.json()["code"]) == (409, "gallery_changed")
    after = reread(client, draft)
    assert _ids(after) == [keep]
    assert after["files"][0]["status"] == "queued"  # the new set waits for its own review
    assert run_review(client, draft["id"]).json()["ready"] is True
    assert reread(client, draft)["files"][0]["status"] == "accepted"
    assert len(reviewer.calls) == 2


def test_g2_draft_review_runs_once_per_revision_under_the_draft_id(
    client, drafts_on, car, reviewer, db
):
    sign_up(client)
    draft = started(client, car)
    for seed in range(3):
        draft = uploaded(client, draft, "gallery", png_bytes(seed))
    db.expire_all()
    events = list(db.scalars(select(Outbox).where(Outbox.event_type == REVIEW_REQUESTED)))
    assert {e.payload["listing_id"] for e in events} == {draft["id"]}
    for event in events:
        run_review(client, draft["id"], event.payload["revision"])
    assert {f["status"] for f in reread(client, draft)["files"]} == {"accepted"}
    assert len(reviewer.calls) == 1
    assert {p.key for p in reviewer.calls[0].photos} <= set(
        db.scalars(select(SellerDraftFile.s3_key))
    )


def test_g2_review_outage_reports_unavailable_and_the_owner_can_retry(
    client, drafts_on, car, reviewer
):
    sign_up(client)
    draft = uploaded(client, started(client, car), "gallery", png_bytes(1))
    reviewer.fail = True
    first = run_review(client, draft["id"]).json()
    assert (first["ready"], first["code"]) == (False, "photo_review_unavailable")
    failed = reread(client, draft)["files"][0]
    assert (failed["status"], failed["action"]) == ("unavailable", "retry")
    reviewer.fail = False
    revision = first["revision"]
    retried = client.post(f"{DRAFTS}/{draft['id']}/files/review-retry", json={"revision": revision})
    assert retried.status_code == 200 and retried.json()["files"][0]["status"] == "queued"
    assert run_review(client, draft["id"], revision).json()["ready"] is True
    assert len(reviewer.calls) == 2


def test_g2_a_plate_reading_purpose_is_not_accepted(client, drafts_on, car, db):
    sign_up(client)
    draft = started(client, car)
    resp = upload_file(client, draft, "plate", png_bytes(1))
    assert resp.status_code == 422
    assert _count(db, SellerDraftFile) == 0


def test_g2_the_snapshot_never_names_a_storage_key(client, drafts_on, car, db):
    sign_up(client)
    draft = uploaded(client, started(client, car), "gallery", png_bytes(1))
    key = db.scalar(select(SellerDraftFile.s3_key))
    assert key not in str(reread(client, draft)) and "s3_key" not in str(draft)
    page = client.get(DRAFTS).json()["items"][0]
    assert page["next_step"] == "mileage"


def test_g2_unknown_draft_and_stale_revision(client, drafts_on, car, db):
    sign_up(client)
    draft = started(client, car)
    stale = upload_file(
        client, draft | {"revision": draft["revision"] + 5}, "gallery", png_bytes(1)
    )
    assert (stale.status_code, stale.json()["code"]) == (409, "draft_changed")
    missing = upload_file(client, draft | {"id": str(uuid.uuid4())}, "gallery", png_bytes(1))
    assert (missing.status_code, missing.json()["code"]) == (404, "draft_not_found")
    assert change(client, draft, gallery_order=[str(uuid.uuid4())]).status_code == 422
    assert start(client, car).status_code == 200
    assert _count(db, SellerDraftFile) == _count(db, SellerDraftFileCleanup) == 0


# ---------- HTTP fixtures for 059H and 059I ----------

FIXTURES = Path(__file__).resolve().parent / "fixtures" / "draft_files"


def _fixture(name: str):
    return json.loads((FIXTURES / name).read_text(encoding="utf-8"))


@pytest.mark.nodb
def test_fixtures_validate_against_the_contract():
    DraftFileUploadOut.model_validate(_fixture("upload_created.json"))
    SellDraftOut.model_validate(_fixture("intake_with_files.json"))
    ListingDestinationOut.model_validate(_fixture("complete_created.json"))
    codes = {problem["code"] for problem in _fixture("errors.json")}
    assert codes == {
        "duplicate_document",
        "draft_file_not_found",
        "draft_incomplete",
        "draft_converted",
    }


def test_fixtures_match_live_responses(client, drafts_on, car):
    """Each outcome's committed body has the fields of the real one."""
    sign_up(client)
    draft = started(client, car)
    created = upload_file(client, draft, "gallery", png_bytes(1)).json()
    assert set(created) == set(_fixture("upload_created.json"))
    assert set(created["file"]) == set(_fixture("upload_created.json")["file"])
    draft = reread(client, draft)
    assert set(draft) == set(_fixture("intake_with_files.json"))
    errors = {problem["code"]: problem for problem in _fixture("errors.json")}
    draft = uploaded(client, draft, "document", pdf_bytes(), content_type=PDF)
    duplicate = upload_file(client, draft, "odometer", pdf_bytes(), content_type=PDF).json()
    assert set(duplicate) == set(errors["duplicate_document"])
    missing = remove_file(client, draft, str(uuid.uuid4())).json()
    assert set(missing) == set(errors["draft_file_not_found"])
    incomplete = client.post(
        f"{DRAFTS}/{draft['id']}/complete",
        json={"expected_revision": draft["revision"], "operation_id": new_id()},
    ).json()
    assert set(incomplete) == set(errors["draft_incomplete"])
