"""059G G3 to G5 and DF-4 to DF-6: one transfer from a private draft to a private listing.

Postgres and the outbox are real, S3 is moto, agent-service is FakeReviewer. Every request
goes through the HTTP boundary with real session cookies. Made-up plates only.
"""

from __future__ import annotations

import statistics
import time
import uuid
from collections.abc import Iterator
from concurrent.futures import ThreadPoolExecutor
from dataclasses import replace
from datetime import UTC, datetime, timedelta

import pytest
from comparison_testkit import add_mileage
from draft_testkit import (
    DRAFTS,
    change,
    changed,
    complete,
    new_id,
    remove,
    remove_file,
    reread,
    started,
    upload_file,
    uploaded,
)
from gallery_testkit import FakeReviewer, enable_gallery_review, gallery, refused, run_review
from listing.models import (
    Document,
    GalleryReview,
    Listing,
    ListingStatusEvent,
    Outbox,
    Photo,
    SellerDraft,
    SellerDraftFile,
    StagedPhoto,
)
from listing_testkit import (
    add_photo,
    create_listing,
    dashboard_photo,
    object_keys,
    pdf_bytes,
    png_bytes,
    sign_up,
    transition,
)
from sqlalchemy import func, select, text
from sqlalchemy.orm import Session

PLATE = "1234567"
PDF = "application/pdf"
TERMS = {"mileage": 70_000, "starting_price": 50_000, "reserve_price": 60_000, "duration": "7d"}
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


def _events(db, event_type: str) -> list[Outbox]:
    db.expire_all()
    return list(db.scalars(select(Outbox).where(Outbox.event_type == event_type)))


def _ready_draft(client, car: str, **terms) -> dict:
    sign_up(client)
    return changed(client, started(client, car), **(TERMS | terms))


def _completed(client, draft: dict) -> dict:
    resp = complete(client, draft)
    assert resp.status_code == 201, resp.text
    return resp.json()


def _reviewed_draft(client, car: str, photos: int = 1) -> dict:
    draft = _ready_draft(client, car)
    for seed in range(photos):
        draft = uploaded(client, draft, "gallery", png_bytes(seed))
    assert run_review(client, draft["id"]).json()["ready"] is True
    return reread(client, draft)


def _public_photo_ids(make_client, listing_id: str) -> list[str]:
    visitor = make_client()
    resp = visitor.get(f"/api/v1/listings/{listing_id}")
    return [p["id"] for p in resp.json().get("photos", [])] if resp.status_code == 200 else []


# ---------- G3: completing, missing parts and duplicates ----------


def test_g3_missing_numbers_fail_without_a_change(client, drafts_on, car, db):
    sign_up(client)
    draft = changed(client, started(client, car), mileage=70_000)
    resp = complete(client, draft)
    assert (resp.status_code, resp.json()["code"]) == (422, "draft_incomplete")
    assert {e["field"] for e in resp.json()["errors"]} == {"starting_price", "duration"}
    assert resp.headers["cache-control"] == "private, no-store"
    assert reread(client, draft) | {"server_time": None} == draft | {"server_time": None}
    assert _count(db, Listing) == 0


def test_g3_no_photo_stays_private_and_cannot_submit_until_an_approved_photo(
    client, make_client, drafts_on, car, reviewer, db
):
    draft = _ready_draft(client, car)
    destination = _completed(client, draft)
    assert destination == {"kind": "listing", "id": draft["id"], "status": "draft"}
    listing_id = destination["id"]
    assert make_client().get(f"/api/v1/listings/{listing_id}").status_code == 404
    refused_submit = client.post(f"/api/v1/listings/{listing_id}/submit")
    assert (refused_submit.status_code, refused_submit.json()["code"]) == (409, "photo_required")
    assert _events(db, "listing.created") == []
    assert add_photo(client, listing_id).status_code == 201
    assert run_review(client, listing_id).json()["ready"] is True
    assert client.post(f"/api/v1/listings/{listing_id}/submit").status_code == 202
    assert len(_events(db, "listing.created")) == 1


def test_g3_simultaneous_lost_and_other_tab_completions_resolve_to_one_listing(
    client, make_client, drafts_on, car, db
):
    draft = _ready_draft(client, car)
    draft = uploaded(client, draft, "document", pdf_bytes(), content_type=PDF)
    operation = new_id()
    with ThreadPoolExecutor(max_workers=2) as pool:
        racing = list(pool.map(lambda op: complete(client, draft, op), [operation, new_id()]))
    codes = sorted(r.status_code for r in racing)
    assert codes == [201, 409]
    conflict = next(r for r in racing if r.status_code == 409).json()
    assert conflict["code"] == "draft_converted"
    assert conflict["destination"] == {"kind": "listing", "id": draft["id"], "status": "draft"}
    first = next(r for r in racing if r.status_code == 201).json()
    winning_operation = operation if racing[0].status_code == 201 else None
    if winning_operation is not None:
        lost = complete(client, draft, winning_operation)  # the 201 was lost; retried
        assert (lost.status_code, lost.json()) == (201, first)
    other_tab = complete(client, draft)
    assert (other_tab.status_code, other_tab.json()["destination"]["id"]) == (409, draft["id"])
    assert reread(client, draft) == {"kind": "listing", "id": draft["id"], "status": "draft"}
    assert _count(db, Listing) == 1 and _count(db, Document) == 1
    assert _count(db, SellerDraftFile) == 0
    created = _count(
        db, ListingStatusEvent, ListingStatusEvent.listing_id == uuid.UUID(draft["id"])
    )
    assert created == 1


def test_g3_the_owner_dashboard_shows_one_item_after_completion(client, drafts_on, car):
    draft = _ready_draft(client, car)
    _completed(client, draft)
    assert client.get(DRAFTS).json()["items"] == []
    mine = client.get("/api/v1/users/me/listings").json()["items"]
    assert [item["id"] for item in mine] == [draft["id"]]


# ---------- G4: races, rollback and revalidation ----------


def test_g4_edits_deletion_and_files_after_completion_cannot_alter_the_listing(
    client, drafts_on, car, db
):
    draft = _ready_draft(client, car)
    draft = uploaded(client, draft, "gallery", png_bytes(1))
    [file_id] = [f["id"] for f in draft["files"]]
    _completed(client, draft)
    for late in (
        change(client, draft, mileage=90_000),
        remove(client, draft["id"], draft["revision"]),
        upload_file(client, draft, "gallery", png_bytes(2)),
        remove_file(client, draft, file_id),
    ):
        assert (late.status_code, late.json()["code"]) == (409, "draft_converted")
        assert late.json()["destination"]["id"] == draft["id"]
    listing = db.get(Listing, uuid.UUID(draft["id"]))
    assert listing.mileage == TERMS["mileage"]
    assert _count(db, StagedPhoto) == 1


def test_g4_another_seller_taking_the_plate_rolls_back_everything(
    client, make_client, drafts_on, car, db, aws
):
    draft = _ready_draft(client, car)
    draft = uploaded(client, draft, "gallery", png_bytes(1))
    other = make_client()
    sign_up(other)
    rival = create_listing(other, PLATE)
    assert other.post(f"/api/v1/listings/{rival['id']}/submit").status_code == 202
    resp = complete(client, draft)
    assert (resp.status_code, resp.json()["code"]) == (409, "plate_already_listed")
    after = reread(client, draft)
    assert after["kind"] == "intake" and after["revision"] == draft["revision"]
    assert _count(db, Listing, Listing.id == uuid.UUID(draft["id"])) == 0
    assert len(after["files"]) == 1 and len(object_keys(aws.s3, "drafts/")) == 1


def test_g4_an_expired_custom_end_is_a_correctable_field(client, drafts_on, car, clock, db):
    end = clock() + timedelta(hours=2)
    draft = _ready_draft(client, car, duration="custom", custom_ends_at=end.isoformat())
    clock.advance(timedelta(hours=1, minutes=55))
    resp = complete(client, draft)
    assert (resp.status_code, resp.json()["code"]) == (422, "custom_end_out_of_range")
    assert _count(db, Listing) == 0


def test_g4_mileage_below_a_newer_registry_reading_is_refused(client, drafts_on, car, engine, db):
    draft = _ready_draft(client, car)
    with engine.begin() as conn:
        conn.execute(
            text("UPDATE registry.mileage SET last_test_km = 80000 WHERE plate = :plate"),
            {"plate": PLATE},
        )
    resp = complete(client, draft)
    assert (resp.status_code, resp.json()["code"]) == (422, "mileage_below_registry")
    assert _count(db, Listing) == 0


def test_g4_a_failure_inside_the_transfer_leaves_the_draft_whole_and_retryable(
    client, drafts_on, car, db, aws, monkeypatch
):
    draft = _ready_draft(client, car)
    draft = uploaded(client, draft, "gallery", png_bytes(1))
    draft = uploaded(client, draft, "document", pdf_bytes(), content_type=PDF)
    original_flush = Session.flush

    def fail_with_documents(self, *args, **kwargs):
        if any(isinstance(row, Document) for row in self.new):
            raise RuntimeError("database went away")
        return original_flush(self, *args, **kwargs)

    monkeypatch.setattr(Session, "flush", fail_with_documents)
    operation = new_id()
    assert complete(client, draft, operation).status_code == 500
    monkeypatch.undo()
    after = reread(client, draft)
    assert after["kind"] == "intake" and len(after["files"]) == 2
    for file in after["files"]:
        assert client.get(f"{DRAFTS}/{draft['id']}/files/{file['id']}").status_code == 200
    assert _count(db, Listing) == _count(db, StagedPhoto) == _count(db, Document) == 0
    assert len(object_keys(aws.s3, "drafts/")) == 2
    assert complete(client, draft, operation).status_code == 201
    assert _count(db, StagedPhoto) == _count(db, Document) == 1


def test_g4_a_cleanup_after_the_transfer_cannot_delete_a_moved_file(
    client, app, drafts_on, car, db, aws
):
    from listing.db import make_sessionmaker
    from listing.draft_file_cleanup import owe_cleanup, retire_owed_objects

    draft = _ready_draft(client, car)
    draft = uploaded(client, draft, "gallery", png_bytes(1))
    draft = uploaded(client, draft, "document", pdf_bytes(), content_type=PDF)
    keys = list(db.scalars(select(SellerDraftFile.s3_key)))
    _completed(client, draft)
    with Session(app.state.engine) as session, session.begin():
        owe_cleanup(session, keys, datetime.now(UTC) - timedelta(days=1))
    sessions = make_sessionmaker(app.state.engine)
    later = datetime.now(UTC) + timedelta(hours=2)
    assert retire_owed_objects(sessions, app.state.file_store, lambda: later) == 2
    assert sorted(object_keys(aws.s3, "drafts/")) == sorted(keys)
    listing_id = draft["id"]
    [document] = client.get(f"/api/v1/listings/{listing_id}/documents").json()["items"]
    assert document["original_filename"] == "file.png"


def test_g4_deleting_the_listing_removes_the_draft_pointer(client, drafts_on, car, db):
    draft = _ready_draft(client, car)
    _completed(client, draft)
    assert client.delete(f"/api/v1/listings/{draft['id']}").status_code == 204
    assert _count(db, SellerDraft) == 0
    assert client.get(f"{DRAFTS}/{draft['id']}").status_code == 404
    replay = complete(client, draft)
    assert replay.status_code == 404


# ---------- G5: submission once, public reads and preserved dates ----------


def test_g5_one_submission_and_consistent_public_reads(
    client, make_client, drafts_on, car, reviewer, db
):
    draft = _reviewed_draft(client, car, photos=2)
    cover, second = [f["id"] for f in draft["files"]]
    draft = changed(client, draft, gallery_order=[second, cover])
    listing_id = _completed(client, draft)["id"]
    assert _public_photo_ids(make_client, listing_id) == []  # a draft listing is private
    with ThreadPoolExecutor(max_workers=2) as pool:
        submits = list(
            pool.map(lambda _: client.post(f"/api/v1/listings/{listing_id}/submit"), range(2))
        )
    assert sorted(r.status_code for r in submits) == [202, 409]
    assert len(_events(db, "listing.created")) == 1
    assert run_review(client, listing_id).json()["ready"] is True
    assert transition(client, listing_id, "live").status_code == 200
    assert _public_photo_ids(make_client, listing_id) == [second, cover]
    visitor = make_client()
    for photo_id in (second, cover):
        image = visitor.get(f"/api/v1/listings/{listing_id}/photos/{photo_id}")
        assert image.status_code == 200
    cards = visitor.get("/api/v1/listings").json()["items"]
    assert next(c for c in cards if c["id"] == listing_id)["photos"][0]["id"] == second
    assert len(reviewer.calls) == 1


def test_g5_transfer_keeps_receipt_and_dashboard_photo_dates(client, drafts_on, car, clock, db):
    taken = datetime(2026, 12, 1, 8, 30, tzinfo=UTC)
    draft = _ready_draft(client, car)
    draft = uploaded(
        client,
        draft,
        "odometer",
        dashboard_photo(taken),
        filename="d.jpg",
        content_type="image/jpeg",
    )
    received = draft["files"][0]["received_at"]
    clock.advance(timedelta(days=2))
    _completed(client, reread(client, draft))
    document = db.scalar(select(Document))
    assert document.captured_at == taken
    assert document.created_at == datetime.fromisoformat(received)
    assert document.submitted_at is None and document.status == "uploaded"
    assert _events(db, "document.added") == []  # no extraction at conversion


def test_g5_legacy_listing_uploads_still_work(client, drafts_on, add_vehicle):
    add_vehicle("7654321")
    sign_up(client)
    listing = create_listing(client, "7654321")
    assert add_photo(client, listing["id"], png_bytes(5)).status_code == 201


# ---------- DF-4: the draft's review moves with the files ----------


def test_df4_unchanged_accepted_set_transfers_without_a_second_review(
    client, drafts_on, car, reviewer, db
):
    draft = _reviewed_draft(client, car, photos=2)
    listing_id = _completed(client, draft)["id"]
    assert [p.id for p in db.scalars(select(Photo).order_by(Photo.position))] == [
        uuid.UUID(f["id"]) for f in draft["files"]
    ]
    assert _count(db, StagedPhoto) == 0
    assert gallery(client, listing_id)["ready"] is True
    assert len(reviewer.calls) == 1


def test_df4_a_changed_vehicle_needs_a_new_review(client, drafts_on, car, reviewer, db, engine):
    draft = _reviewed_draft(client, car)
    with engine.begin() as conn:
        conn.execute(
            text("UPDATE registry.vehicles SET colour_he = 'אדום' WHERE plate = :plate"),
            {"plate": PLATE},
        )
    listing_id = _completed(client, draft)["id"]
    assert _count(db, Photo) == 0 and _count(db, StagedPhoto) == 1
    revisions = {e.payload["revision"] for e in _events(db, REVIEW_REQUESTED)}
    assert len(revisions) == 2
    assert run_review(client, listing_id).json()["ready"] is True
    assert len(reviewer.calls) == 2 and _count(db, Photo) == 1


def test_df4_a_changed_licence_after_transfer_needs_a_new_review(
    client, drafts_on, car, reviewer, db
):
    from test_colour_checks import _store_licence

    draft = _reviewed_draft(client, car)
    draft = uploaded(client, draft, "document", pdf_bytes(), content_type=PDF)
    listing_id = _completed(client, draft)["id"]
    assert _count(db, Photo) == 1
    [document] = client.get(f"/api/v1/listings/{listing_id}/documents").json()["items"]
    before = len(_events(db, REVIEW_REQUESTED))
    _store_licence(client, document["id"], "לבן")
    assert len(_events(db, REVIEW_REQUESTED)) == before + 1


def test_df4_a_rejected_photo_stays_private_and_blocks_submission(
    client, make_client, drafts_on, car, reviewer, db
):
    draft = _ready_draft(client, car)
    draft = uploaded(client, draft, "gallery", png_bytes(1))
    draft = uploaded(client, draft, "gallery", png_bytes(2))
    bad = draft["files"][1]["id"]
    reviewer.decisions[bad] = refused("rejected", "non_vehicle_content", "replace")
    run_review(client, draft["id"])
    listing_id = _completed(client, reread(client, draft))["id"]
    blocked = client.post(f"/api/v1/listings/{listing_id}/submit")
    assert (blocked.status_code, blocked.json()["code"]) == (409, "photo_replacement_required")
    assert _count(db, Photo) == 0
    owner = make_client()
    assert owner.get(f"/api/v1/listings/{listing_id}/photos/{bad}").status_code == 404
    assert len(reviewer.calls) == 1


def test_df4_review_off_never_publishes_an_unreviewed_file(
    client, app, make_client, drafts_on, car, db
):
    draft = _ready_draft(client, car)
    draft = uploaded(client, draft, "gallery", png_bytes(1))
    assert draft["files"][0]["status"] == "unavailable"
    listing_id = _completed(client, draft)["id"]
    assert _count(db, Photo) == 0 and _count(db, StagedPhoto) == 1
    assert _count(db, GalleryReview) == 1
    blocked = client.post(f"/api/v1/listings/{listing_id}/submit")
    assert (blocked.status_code, blocked.json()["code"]) == (409, "photo_review_unavailable")
    photo_id = draft["files"][0]["id"]
    assert make_client().get(f"/api/v1/listings/{listing_id}/photos/{photo_id}").status_code == 404


def test_df4_a_pending_result_is_never_an_approval_when_review_goes_off(
    client, app, drafts_on, car, reviewer, db
):
    draft = _ready_draft(client, car)
    draft = uploaded(client, draft, "gallery", png_bytes(1))
    app.state.settings = replace(app.state.settings, gallery_review_enabled=False)
    listing_id = _completed(client, draft)["id"]
    assert _count(db, Photo) == 0
    blocked = client.post(f"/api/v1/listings/{listing_id}/submit")
    assert blocked.json()["code"] == "photo_review_unavailable"
    assert reviewer.calls == []


def test_df4_review_running_during_completion_stores_once_on_the_listing(
    client, drafts_on, car, reviewer, db
):
    draft = _ready_draft(client, car)
    draft = uploaded(client, draft, "gallery", png_bytes(1))

    def seller_completes_meanwhile(_body) -> None:
        reviewer.during = None
        assert complete(client, reread(client, draft)).status_code == 201

    reviewer.during = seller_completes_meanwhile
    answer = run_review(client, draft["id"])
    assert answer.status_code == 200 and answer.json()["ready"] is True
    assert _count(db, Photo) == 1 and _count(db, StagedPhoto) == 0
    assert len(reviewer.calls) == 1
    assert run_review(client, draft["id"]).json()["ready"] is True
    assert len(reviewer.calls) == 1


def test_df4_a_queued_draft_review_delivered_after_completion_reviews_the_listing(
    client, drafts_on, car, reviewer, db
):
    draft = _ready_draft(client, car)
    draft = uploaded(client, draft, "gallery", png_bytes(1))
    [event] = _events(db, REVIEW_REQUESTED)
    listing_id = _completed(client, draft)["id"]
    assert run_review(client, listing_id, event.payload["revision"]).json()["ready"] is True
    assert run_review(client, listing_id, event.payload["revision"]).json()["ready"] is True
    assert len(reviewer.calls) == 1 and _count(db, Photo) == 1


def test_df4_a_lost_draft_attempt_is_recoverable_on_the_listing(
    client, drafts_on, car, reviewer, db, engine, clock
):
    draft = _ready_draft(client, car)
    draft = uploaded(client, draft, "gallery", png_bytes(1))
    [event] = _events(db, REVIEW_REQUESTED)
    with engine.begin() as conn:  # a worker started the attempt and died before replying
        conn.execute(
            text(
                "UPDATE listing.seller_draft_galleries SET state = 'reviewing', attempts = 1, "
                "attempted_at = :at WHERE draft_id = :id"
            ),
            {"at": clock(), "id": draft["id"]},
        )
    listing_id = _completed(client, reread(client, draft))["id"]
    held = run_review(client, listing_id, event.payload["revision"]).json()
    assert (held["ready"], held["code"]) == (False, "photo_review_pending")
    assert reviewer.calls == []  # the attempt still owns the job within its lease
    clock.advance(timedelta(seconds=61))
    revision = gallery(client, listing_id)["revision"]
    retried = client.post(
        f"/api/v1/listings/{listing_id}/photos/review-retry", json={"revision": revision}
    )
    assert retried.status_code == 200
    assert run_review(client, listing_id).json()["ready"] is True
    assert len(reviewer.calls) == 1 and _count(db, Photo) == 1


# ---------- DF-5: titles and descriptions in both languages ----------


@pytest.mark.parametrize(
    ("overrides", "sources"),
    [
        ({}, ("automatic", "automatic")),
        ({"he": "המכונית של אבא"}, ("manual", "automatic")),
        ({"en": "Dad's family car"}, ("automatic", "manual")),
        ({"he": "המכונית של אבא", "en": "Dad's family car"}, ("manual", "manual")),
    ],
)
def test_df5_title_choices_survive_in_both_languages(client, drafts_on, car, overrides, sources):
    draft = _ready_draft(client, car)
    if overrides:
        draft = changed(client, draft, title_overrides=overrides)
    draft = changed(client, draft, description={"he": "שמור היטב", "en": "Well kept"})
    shown = draft["title"]
    listing_id = _completed(client, draft)["id"]
    listing = client.get(f"/api/v1/listings/{listing_id}").json()
    assert listing["title"] == shown
    assert (listing["title_source"]["he"], listing["title_source"]["en"]) == sources
    assert listing["title_automatic"] == draft["title_automatic"]
    assert listing["description"] == {"he": "שמור היטב", "en": "Well kept"}
    for term, value in TERMS.items():
        assert listing[term] == value


def test_nf_metadata_writes_and_completion_stay_within_their_budgets(
    client, drafts_on, add_vehicle, engine
):
    """Bounds: metadata writes p95 at most 500 ms and completion at most 1 s, with the
    object keys reused. Printed with -s."""
    sign_up(client)
    writes, completions = [], []
    for index in range(10):
        plate = f"20000{index:02d}"
        add_vehicle(plate)
        add_mileage(engine, plate, 60_000)
        draft = changed(client, started(client, plate), **TERMS)
        draft = uploaded(client, draft, "gallery", png_bytes(index))
        draft = uploaded(client, draft, "gallery", png_bytes(index + 100))
        order = [f["id"] for f in draft["files"]][::-1]
        began = time.perf_counter()
        draft = changed(client, draft, gallery_order=order)
        writes.append(time.perf_counter() - began)
        began = time.perf_counter()
        assert complete(client, draft).status_code == 201
        completions.append(time.perf_counter() - began)
    write_p95 = statistics.quantiles(writes, n=20)[-1]
    complete_p95 = statistics.quantiles(completions, n=20)[-1]
    print(
        f"\n059G reorder p95 {write_p95 * 1000:.0f} ms, completion p95 {complete_p95 * 1000:.0f} ms"
    )
    assert write_p95 <= 0.5 and complete_p95 <= 1.0

    assert write_p95 <= 0.5 and complete_p95 <= 1.0
