"""056 J2 service corrections after review of 07c346db: the review lifecycle and membership.

1. A review result is written only by the attempt that still owns the job.
2. A live auction at or past its end takes no gallery change, even mid-review.
3. A change of the effective licence evidence queues one review of the new revision.
4. A queued or running review that nobody will finish becomes retryable, once.
5. Mutable public photos revalidate; owner responses carrying the review are not stored.

agent-service is FakeReviewer; Postgres, S3 (moto) and the outbox are real.
"""

from __future__ import annotations

import threading
import uuid
from concurrent.futures import ThreadPoolExecutor
from dataclasses import replace
from datetime import timedelta

import pytest
from fastapi.testclient import TestClient
from gallery_testkit import (
    FakeReviewer,
    accepted_detail,
    accepted_reference,
    enable_gallery_review,
    gallery,
    refused,
    reorder,
    retry,
    run_review,
    statuses,
    upload_photo,
)
from listing.models import GalleryReview, Listing, StagedPhoto
from listing_testkit import (
    add_document,
    add_photo,
    close,
    create_listing,
    end_now,
    pdf_bytes,
    png_bytes,
    sign_up,
    transition,
)
from sqlalchemy import select, text
from test_056j2_gallery_gate import (
    PLATE,
    REVIEW_REQUESTED,
    _draft,
    _events,
    _go_live,
    _live_with,
    _photos,
    _public_ids,
    _reviewed,
)
from test_colour_checks import _store_licence
from test_live_document_checks import check_path, complete_reading, recheck_path, start_check

PHOTOS_CHANGED = "listing.photos_changed"
NO_STORE = "private, no-store"
REVALIDATE = "public, no-cache"
USABLE_WHITE = {
    "outcome": "usable",
    "paint": "white",
    "photo_indices": [1],
    "pairs": {
        "photos_licence": "uncertain",
        "photos_registry": "compatible",
        "licence_registry": "uncertain",
    },
}


@pytest.fixture
def reviewer(app, monkeypatch) -> FakeReviewer:
    fake = FakeReviewer()
    original = enable_gallery_review(app)
    monkeypatch.setattr(app.state.agent_client, "review_gallery", fake, raising=False)
    yield fake
    app.state.settings = original


def _row(db, listing_id: str) -> GalleryReview:
    db.expire_all()
    return db.get(GalleryReview, uuid.UUID(listing_id))


def _requests_for(db, revision: str) -> int:
    return sum(1 for e in _events(db, REVIEW_REQUESTED) if e.payload["revision"] == revision)


def _set_review(app, enabled: bool) -> None:
    app.state.settings = replace(app.state.settings, gallery_review_enabled=enabled)


def _photo_path(listing_id: str, photo_id: str) -> str:
    return f"/api/v1/listings/{listing_id}/photos/{photo_id}"


def _submit(client: TestClient, listing_id: str):
    return client.post(f"/api/v1/listings/{listing_id}/submit")


# ---------- 1. the attempt owns the result, not only the evidence ----------


def test_expired_attempt_never_overrides_a_newer_rejection(client, add_vehicle, reviewer, clock):
    listing_id = _draft(client, add_vehicle)
    [photo] = _photos(client, listing_id, 1)

    def newer_delivery_rejects(_body) -> None:
        reviewer.during = None
        clock.advance(timedelta(seconds=61))  # the first attempt's lease runs out
        reviewer.decisions[photo] = refused("rejected", "non_vehicle_content", "replace")
        assert run_review(client, listing_id).status_code == 200
        reviewer.decisions[photo] = accepted_reference()  # what the first call answers

    reviewer.during = newer_delivery_rejects
    run_review(client, listing_id)
    assert statuses(gallery(client, listing_id)) == {photo: "rejected"}
    blocked = _submit(client, listing_id)
    assert (blocked.status_code, blocked.json()["code"]) == (409, "photo_replacement_required")
    assert len(reviewer.calls) == 2


def test_expired_attempt_finishing_first_leaves_the_newer_review_in_charge(
    app, client, add_vehicle, reviewer, clock, db
):
    listing_id = _draft(client, add_vehicle)
    [photo] = _photos(client, listing_id, 1)
    newer_started, release_newer = threading.Event(), threading.Event()

    def newer_waits(_body) -> None:
        newer_started.set()
        assert release_newer.wait(10)
        reviewer.decisions[photo] = refused("rejected", "non_vehicle_content", "replace")

    with ThreadPoolExecutor(max_workers=1) as pool, TestClient(app) as second:
        newer = []

        def expire_and_start_newer(_body) -> None:
            clock.advance(timedelta(seconds=61))
            reviewer.during = newer_waits
            newer.append(pool.submit(run_review, second, listing_id))
            assert newer_started.wait(10)

        reviewer.during = expire_and_start_newer
        assert run_review(client, listing_id).status_code == 200  # the old call approves
        assert statuses(gallery(client, listing_id)) == {photo: "reviewing"}
        assert _row(db, listing_id).decided_revision is None
        release_newer.set()
        assert newer[0].result(10).status_code == 200
    assert statuses(gallery(client, listing_id)) == {photo: "rejected"}


def test_late_failure_of_an_expired_attempt_keeps_the_newer_decision(
    client, add_vehicle, reviewer, clock, db
):
    listing_id = _draft(client, add_vehicle)
    [photo] = _photos(client, listing_id, 1)

    def newer_succeeds_then_old_fails(_body) -> None:
        reviewer.during = None
        clock.advance(timedelta(seconds=61))
        assert run_review(client, listing_id).json()["ready"] is True
        reviewer.fail = True

    reviewer.during = newer_succeeds_then_old_fails
    run_review(client, listing_id)
    assert _row(db, listing_id).state == "decided"
    assert statuses(gallery(client, listing_id)) == {photo: "accepted"}
    assert _submit(client, listing_id).status_code == 202


def test_same_evidence_after_an_edit_belongs_to_the_newer_attempt(client, add_vehicle, reviewer):
    listing_id = _draft(client, add_vehicle)
    [photo] = _photos(client, listing_id, 1)

    def edit_back_and_review_again(_body) -> None:
        reviewer.during = None
        extra = upload_photo(client, listing_id, 50)["id"]
        assert client.delete(_photo_path(listing_id, extra)).status_code == 204
        reviewer.decisions[photo] = refused("rejected", "non_vehicle_content", "replace")
        assert run_review(client, listing_id).status_code == 200
        reviewer.decisions[photo] = accepted_reference()

    reviewer.during = edit_back_and_review_again
    run_review(client, listing_id)
    assert statuses(gallery(client, listing_id)) == {photo: "rejected"}
    assert len(reviewer.calls) == 2


def test_a_check_that_lost_its_attempt_writes_no_result(client, add_vehicle, reviewer, engine, db):
    listing_id = _draft(client, add_vehicle)
    licence = add_document(client, listing_id, pdf_bytes()).json()["id"]
    _photos(client, listing_id, 1)
    _reviewed(client, listing_id)
    assert _submit(client, listing_id).status_code == 202
    before = _row(db, listing_id).decided_revision
    _store_licence(client, licence, "לבן")  # the check read a licence: new evidence
    db.expire_all()
    attempt = db.get(Listing, uuid.UUID(listing_id)).check_attempt

    def resubmitted_meanwhile(_body) -> None:
        reviewer.during = None
        with engine.begin() as conn:
            conn.execute(
                text(
                    "UPDATE listing.listings SET check_attempt = check_attempt + 1 WHERE id = :id"
                ),
                {"id": listing_id},
            )

    reviewer.during = resubmitted_meanwhile
    late = client.post(
        f"/internal/v1/listings/{listing_id}/gallery-review",
        json={"revision": None},
        params={"check_attempt": attempt},
    )
    assert (late.status_code, late.json()["code"]) == (409, "stale_check")
    assert _row(db, listing_id).decided_revision == before
    assert len(reviewer.calls) == 2


# ---------- 2. the auction deadline closes the gallery ----------


def test_deadline_passing_during_a_review_never_publishes_the_staged_photo(
    app, client, add_vehicle, reviewer, engine, db
):
    listing_id, ids = _live_with(client, add_vehicle, reviewer)
    staged = upload_photo(client, listing_id, 30)["id"]
    photo_events = len(_events(db, PHOTOS_CHANGED))

    def deadline_passes(_body) -> None:
        reviewer.during = None
        end_now(engine, listing_id)

    reviewer.during = deadline_passes
    late = run_review(client, listing_id)
    assert (late.status_code, late.json()["code"]) == (409, "listing_not_editable")
    assert _public_ids(app, listing_id) == ids
    with TestClient(app) as visitor:
        assert visitor.get(_photo_path(listing_id, staged)).status_code == 404
    assert len(_events(db, PHOTOS_CHANGED)) == photo_events
    # The ordinary close cleans up the proposal.
    assert close(client, listing_id).status_code == 200
    db.expire_all()
    assert db.scalars(select(StagedPhoto)).all() == []
    assert _public_ids(app, listing_id) == ids


def test_every_gallery_command_after_the_deadline_is_refused(
    app, client, add_vehicle, reviewer, engine, db
):
    listing_id, (cover, detail) = _live_with(client, add_vehicle, reviewer)
    staged = upload_photo(client, listing_id, 31)["id"]
    review = gallery(client, listing_id)
    end_now(engine, listing_id)
    requests, photo_events, calls = (
        len(_events(db, REVIEW_REQUESTED)),
        len(_events(db, PHOTOS_CHANGED)),
        len(reviewer.calls),
    )
    for response in (
        add_photo(client, listing_id, png_bytes(32)),
        client.delete(_photo_path(listing_id, detail)),
        client.delete(_photo_path(listing_id, staged)),
        retry(client, listing_id, review["revision"]),
        reorder(client, listing_id, review, [cover, staged, detail]),
        run_review(client, listing_id),
        run_review(client, listing_id, review["revision"]),
    ):
        assert (response.status_code, response.json()["code"]) == (409, "listing_not_editable")
    assert len(reviewer.calls) == calls
    assert len(_events(db, REVIEW_REQUESTED)) == requests
    assert len(_events(db, PHOTOS_CHANGED)) == photo_events
    assert _public_ids(app, listing_id) == [cover, detail]
    assert [item["id"] for item in gallery(client, listing_id)["items"]] == [cover, detail, staged]


def test_an_auction_extended_before_its_deadline_keeps_its_gallery_open(
    app, client, add_vehicle, reviewer, engine, clock
):
    listing_id, ids = _live_with(client, add_vehicle, reviewer)
    previous_end = clock() + timedelta(minutes=10)
    with engine.begin() as conn:
        conn.execute(
            text("UPDATE listing.listings SET ends_at = :at WHERE id = :id"),
            {"at": previous_end + timedelta(minutes=30), "id": listing_id},
        )
    clock.set(previous_end + timedelta(minutes=1))
    added = upload_photo(client, listing_id, 33)["id"]
    reviewer.decisions[added] = accepted_detail(ids[0])
    assert _reviewed(client, listing_id)["ready"] is True
    assert _public_ids(app, listing_id) == [*ids, added]
    clock.set(previous_end + timedelta(minutes=30))  # exactly at the extended end
    refused_upload = add_photo(client, listing_id, png_bytes(34))
    assert (refused_upload.status_code, refused_upload.json()["code"]) == (
        409,
        "listing_not_editable",
    )


# ---------- 3. a material evidence change queues one review ----------


def _live_with_licence(client, add_vehicle, reviewer, colour: str = "לבן"):
    listing_id = _draft(client, add_vehicle)
    licence = add_document(client, listing_id, pdf_bytes()).json()["id"]
    _store_licence(client, licence, colour)
    ids = _photos(client, listing_id, 2)
    reviewer.decisions[ids[1]] = accepted_detail(ids[0])
    _reviewed(client, listing_id)
    _go_live(client, listing_id)
    return listing_id, ids, licence


def _licence_reading(colour: str) -> dict:
    return {
        "outcome": "read",
        "document_type": "vehicle_licence",
        "read_method": "text",
        "issue_date": "2026-11-30",
        "issuer": "Test registry",
        "fields": [
            {"name": name, "value": value, "quote": value, "page": 1, "status": "verified"}
            for name, value in (("plate", PLATE), ("colour", colour))
        ],
    }


def _read_live_document(client, listing_id: str, document_id: str, attempt: int, reading) -> None:
    path = check_path(listing_id, document_id, attempt)
    complete_reading(client, path, start_check(client, path), document_id, reading)


def test_removing_the_verified_licence_queues_one_review_and_keeps_the_public_set(
    app, client, add_vehicle, reviewer, db
):
    listing_id, ids, licence = _live_with_licence(client, add_vehicle, reviewer)
    before = gallery(client, listing_id)
    calls = len(reviewer.calls)
    assert client.delete(f"/api/v1/listings/{listing_id}/documents/{licence}").status_code == 204
    after = gallery(client, listing_id)
    assert after["revision"] != before["revision"]
    assert set(statuses(after).values()) == {"queued"}
    assert _requests_for(db, after["revision"]) == 1
    assert _public_ids(app, listing_id) == ids
    for _ in range(3):  # duplicate deliveries
        assert run_review(client, listing_id, after["revision"]).status_code == 200
    assert set(statuses(gallery(client, listing_id)).values()) == {"accepted"}
    assert len(reviewer.calls) == calls + 1
    assert reviewer.calls[-1].licence is None
    assert _public_ids(app, listing_id) == ids


def test_licence_change_during_a_pending_review_schedules_the_new_revision(
    app, client, add_vehicle, reviewer, db
):
    listing_id, ids, licence = _live_with_licence(client, add_vehicle, reviewer)
    added = upload_photo(client, listing_id, 35)["id"]
    reviewer.decisions[added] = accepted_detail(ids[0])

    def licence_removed(_body) -> None:
        reviewer.during = None
        path = f"/api/v1/listings/{listing_id}/documents/{licence}"
        assert client.delete(path).status_code == 204

    reviewer.during = licence_removed
    late = run_review(client, listing_id)
    assert (late.status_code, late.json()["code"]) == (409, "gallery_changed")
    current = gallery(client, listing_id)
    assert set(statuses(current).values()) == {"queued"}
    assert _requests_for(db, current["revision"]) == 1
    assert _public_ids(app, listing_id) == ids
    assert run_review(client, listing_id, current["revision"]).json()["ready"] is True
    assert _public_ids(app, listing_id) == [*ids, added]


def test_licence_addition_correction_and_replacement_follow_the_effective_colour(
    client, add_vehicle, reviewer, db
):
    listing_id, _ids = _live_with(client, add_vehicle, reviewer)
    first = add_document(client, listing_id, pdf_bytes()).json()["id"]
    _read_live_document(client, listing_id, first, 1, _licence_reading("לבן"))
    added = gallery(client, listing_id)
    assert set(statuses(added).values()) == {"queued"}
    assert _requests_for(db, added["revision"]) == 1
    run_review(client, listing_id, added["revision"])
    assert reviewer.calls[-1].licence == "לבן"

    assert client.post(recheck_path(listing_id, first)).status_code == 202
    _read_live_document(client, listing_id, first, 2, _licence_reading("אדום"))
    corrected = gallery(client, listing_id)
    assert corrected["revision"] != added["revision"]
    assert _requests_for(db, corrected["revision"]) == 1
    run_review(client, listing_id, corrected["revision"])
    calls = len(reviewer.calls)
    requests = len(_events(db, REVIEW_REQUESTED))

    # Same colour on a replacement licence, then an unrelated document: nothing to review.
    second = add_document(client, listing_id, pdf_bytes(seed=2)).json()["id"]
    _read_live_document(client, listing_id, second, 1, _licence_reading("אדום"))
    assert client.delete(f"/api/v1/listings/{listing_id}/documents/{first}").status_code == 204
    claims = add_document(client, listing_id, pdf_bytes(seed=3)).json()["id"]
    _read_live_document(
        client, listing_id, claims, 1, {"outcome": "read", "document_type": "claims_report"}
    )
    unchanged = gallery(client, listing_id)
    assert unchanged["revision"] == corrected["revision"]
    assert set(statuses(unchanged).values()) == {"accepted"}
    assert len(_events(db, REVIEW_REQUESTED)) == requests
    assert len(reviewer.calls) == calls


@pytest.mark.parametrize(
    "exterior_of", [min, max], ids=["exterior_has_the_lower_id", "exterior_has_the_higher_id"]
)
def test_colour_check_waits_for_the_pending_gallery_review_of_the_same_evidence(
    app, client, add_vehicle, reviewer, db, monkeypatch, exterior_of
):
    def no_competing_call(_body):
        raise AssertionError("C-20 must reuse the pending gallery review")

    monkeypatch.setattr(app.state.agent_client, "review_colour", no_competing_call)
    listing_id = _draft(client, add_vehicle)
    licence = add_document(client, listing_id, pdf_bytes()).json()["id"]
    _store_licence(client, licence, "לבן")
    ids = _photos(client, listing_id, 2)
    # Photos are sent in ID order, so the exterior is first or second in the request
    # depending on its random ID; the paint must still be credited to that photo.
    exterior = exterior_of(ids)
    [detail] = [photo_id for photo_id in ids if photo_id != exterior]
    reviewer.decisions[detail] = accepted_detail(exterior)
    reviewer.paint, reviewer.paint_photos = USABLE_WHITE, [exterior]
    review = _reviewed(client, listing_id)
    if ids[0] != exterior:
        assert reorder(client, listing_id, review, [exterior, detail]).status_code == 200
    _go_live(client, listing_id)
    sent = [str(photo.photo_id) for photo in reviewer.calls[-1].photos]
    assert sent == sorted(ids)
    calls = len(reviewer.calls)

    assert client.delete(f"/api/v1/listings/{listing_id}/documents/{licence}").status_code == 204
    evaluate = f"/internal/v1/listings/{listing_id}/evaluate"
    # What the worker runs after the document change, while the gallery review is queued.
    assert client.post(evaluate, params={"review_colour": True}).status_code == 200
    photo_events = len(_events(db, PHOTOS_CHANGED))
    revision = gallery(client, listing_id)["revision"]
    assert run_review(client, listing_id, revision).json()["ready"] is True
    # The colour check is told the paint it waited for is there.
    assert len(_events(db, PHOTOS_CHANGED)) == photo_events + 1
    assert client.post(evaluate, params={"review_colour": True}).status_code == 200
    listing = client.get(f"/api/v1/listings/{listing_id}").json()
    assert listing["colour_check"]["photos"] == {"label": "white", "photo_ids": [exterior]}
    assert [photo["id"] for photo in listing["photos"]] == [exterior, detail]
    assert len(reviewer.calls) == calls + 1


def test_untouched_legacy_gallery_ignores_licence_changes(app, client, add_vehicle, reviewer, db):
    _set_review(app, False)
    add_vehicle(PLATE)
    sign_up(client)
    listing_id = create_listing(client, PLATE)["id"]
    licence = add_document(client, listing_id, pdf_bytes()).json()["id"]
    _store_licence(client, licence, "לבן")
    assert _submit(client, listing_id).status_code == 202
    assert transition(client, listing_id, "live").status_code == 200
    _set_review(app, True)
    assert client.delete(f"/api/v1/listings/{listing_id}/documents/{licence}").status_code == 204
    assert gallery(client, listing_id)["legacy"] is True
    assert _events(db, REVIEW_REQUESTED) == [] and reviewer.calls == []
    assert _row(db, listing_id) is None


# ---------- 4. interrupted work recovers ----------


def test_delivery_dropped_while_switched_off_becomes_retryable(
    app, client, add_vehicle, reviewer, clock, db
):
    listing_id = _draft(client, add_vehicle)
    [photo] = _photos(client, listing_id, 1)
    revision = gallery(client, listing_id)["revision"]
    _set_review(app, False)
    held = run_review(client, listing_id, revision)  # the worker acknowledges the job
    assert held.status_code == 200 and reviewer.calls == []
    _set_review(app, True)
    clock.advance(timedelta(minutes=8))
    [item] = gallery(client, listing_id)["items"]
    assert (item["status"], item["action"]) == ("unavailable", "retry")
    requests = _requests_for(db, revision)
    first = retry(client, listing_id, revision)
    assert first.status_code == 200 and statuses(first.json()) == {photo: "queued"}
    assert retry(client, listing_id, revision).status_code == 200
    assert _requests_for(db, revision) == requests + 1
    assert run_review(client, listing_id, revision).json()["ready"] is True
    assert len(reviewer.calls) == 1


def test_lost_worker_while_reviewing_is_retryable_once_after_its_lease(
    client, add_vehicle, reviewer, clock, db
):
    listing_id = _draft(client, add_vehicle)
    [photo] = _photos(client, listing_id, 1)
    revision = gallery(client, listing_id)["revision"]

    def worker_lost(_body) -> None:
        raise RuntimeError("worker lost")

    reviewer.during = worker_lost
    assert run_review(client, listing_id, revision).status_code == 500
    reviewer.during = None
    requests = _requests_for(db, revision)
    # A healthy running review is not duplicated.
    assert statuses(retry(client, listing_id, revision).json()) == {photo: "reviewing"}
    assert run_review(client, listing_id, revision).json()["ready"] is False
    assert _requests_for(db, revision) == requests and len(reviewer.calls) == 1
    clock.advance(timedelta(seconds=61))
    [item] = gallery(client, listing_id)["items"]
    assert (item["status"], item["action"]) == ("unavailable", "retry")
    assert statuses(retry(client, listing_id, revision).json()) == {photo: "queued"}
    assert statuses(retry(client, listing_id, revision).json()) == {photo: "queued"}
    assert _requests_for(db, revision) == requests + 1
    assert run_review(client, listing_id, revision).json()["ready"] is True
    assert len(reviewer.calls) == 2


def test_result_landing_after_the_switch_goes_off_is_not_applied(
    app, client, add_vehicle, reviewer
):
    listing_id, ids = _live_with(client, add_vehicle, reviewer)
    added = upload_photo(client, listing_id, 36)["id"]
    reviewer.decisions[added] = accepted_detail(ids[0])

    def switched_off(_body) -> None:
        reviewer.during = None
        _set_review(app, False)

    reviewer.during = switched_off
    late = run_review(client, listing_id)
    assert late.status_code == 200
    assert (late.json()["ready"], late.json()["code"]) == (False, "photo_review_unavailable")
    assert _public_ids(app, listing_id) == ids
    with TestClient(app) as visitor:
        assert visitor.get(_photo_path(listing_id, added)).status_code == 404
    _set_review(app, True)
    review = gallery(client, listing_id)
    assert {item["id"]: item["action"] for item in review["items"]}[added] == "retry"
    assert statuses(retry(client, listing_id, review["revision"]).json())[added] == "queued"
    assert _reviewed(client, listing_id)["ready"] is True
    assert _public_ids(app, listing_id) == [*ids, added]


# ---------- 5. caches ----------


def test_public_bytes_revalidate_and_a_withdrawn_id_misses_with_its_old_etag(
    app, client, add_vehicle, reviewer
):
    listing_id, (cover, detail) = _live_with(client, add_vehicle, reviewer)
    with TestClient(app) as visitor:
        image = visitor.get(_photo_path(listing_id, cover))
        assert image.headers["cache-control"] == REVALIDATE
        etag = image.headers["etag"]
        unchanged = visitor.get(_photo_path(listing_id, cover), headers={"If-None-Match": etag})
        assert (unchanged.status_code, unchanged.headers["cache-control"]) == (304, REVALIDATE)
        detail_etag = visitor.get(_photo_path(listing_id, detail)).headers["etag"]
    assert client.delete(_photo_path(listing_id, detail)).status_code == 204
    _reviewed(client, listing_id)
    with TestClient(app) as visitor:
        withdrawn = visitor.get(
            _photo_path(listing_id, detail), headers={"If-None-Match": detail_etag}
        )
        assert withdrawn.status_code == 404


def test_legacy_gallery_revalidates_only_while_the_gate_is_on(app, client, add_vehicle, reviewer):
    _set_review(app, False)
    add_vehicle(PLATE)
    sign_up(client)
    listing_id = create_listing(client, PLATE)["id"]
    assert _submit(client, listing_id).status_code == 202
    assert transition(client, listing_id, "live").status_code == 200
    photo = client.get(f"/api/v1/listings/{listing_id}").json()["photos"][0]["id"]
    with TestClient(app) as visitor:
        legacy = visitor.get(_photo_path(listing_id, photo))
        assert legacy.headers["cache-control"] == "public, max-age=86400"
        _set_review(app, True)
        assert visitor.get(_photo_path(listing_id, photo)).headers["cache-control"] == REVALIDATE


def test_owner_responses_with_the_review_are_never_stored(app, client, add_vehicle, reviewer):
    listing_id, (cover, detail) = _live_with(client, add_vehicle, reviewer)
    owner = client.get(f"/api/v1/listings/{listing_id}")
    assert owner.headers["cache-control"] == NO_STORE
    uploaded = add_photo(client, listing_id, png_bytes(37))
    assert (uploaded.status_code, uploaded.headers["cache-control"]) == (201, NO_STORE)
    added = uploaded.json()["id"]
    review = uploaded.json()["gallery_review"]
    retried = retry(client, listing_id, review["revision"])
    assert (retried.status_code, retried.headers["cache-control"]) == (200, NO_STORE)
    reviewer.decisions[added] = accepted_detail(cover)
    review = _reviewed(client, listing_id)
    moved = reorder(client, listing_id, review, [cover, added, detail])
    assert (moved.status_code, moved.headers["cache-control"]) == (200, NO_STORE)
    assert client.get(_photo_path(listing_id, added)).headers["cache-control"].startswith("public")
    with TestClient(app) as visitor:
        public = visitor.get(f"/api/v1/listings/{listing_id}")
        assert "cache-control" not in public.headers
    _set_review(app, False)
    assert "cache-control" not in client.get(f"/api/v1/listings/{listing_id}").headers
