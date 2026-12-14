"""056 J2 correction on 04cb6f6f: the first worker reply reports the committed outcome.

A failed attempt (provider outage or a reply that contradicts the request) stores `failed`
and must answer `photo_review_unavailable` with the affected IDs in the same response, on
both the delivery and the listing-check path. A healthy job owned by another attempt still
answers pending. agent-service is FakeReviewer; Postgres, S3 (moto) and the outbox are real.
"""

from __future__ import annotations

import threading
import uuid
from concurrent.futures import ThreadPoolExecutor
from datetime import timedelta

import pytest
from gallery_testkit import (
    FakeReviewer,
    enable_gallery_review,
    gallery,
    retry,
    run_review,
    statuses,
    upload_photo,
)
from listing.models import Listing
from listing_testkit import add_document, pdf_bytes
from test_056j2_gallery_gate import _draft, _live_with, _photos, _public_ids, _reviewed
from test_colour_checks import _store_licence

UNAVAILABLE = "photo_review_unavailable"
PENDING = "photo_review_pending"


@pytest.fixture
def reviewer(app, monkeypatch) -> FakeReviewer:
    fake = FakeReviewer()
    original = enable_gallery_review(app)
    monkeypatch.setattr(app.state.agent_client, "review_gallery", fake, raising=False)
    yield fake
    app.state.settings = original


def _wrong_revision(reply: dict) -> None:
    reply["review_revision"] = "f" * 32


def _reply(response) -> tuple[bool, str | None, list[str]]:
    assert response.status_code == 200, response.text
    body = response.json()
    return body["ready"], body["code"], body["photo_ids"]


@pytest.mark.parametrize("failure", ["outage", "inconsistent"])
def test_first_delivery_reports_the_failed_attempt(client, add_vehicle, reviewer, failure):
    listing_id = _draft(client, add_vehicle)
    photos = _photos(client, listing_id, 2)
    if failure == "outage":
        reviewer.fail = True
    else:
        reviewer.edit = _wrong_revision
    revision = gallery(client, listing_id)["revision"]

    first = run_review(client, listing_id, revision)

    assert _reply(first) == (False, UNAVAILABLE, photos)
    owner = gallery(client, listing_id)
    assert set(statuses(owner).values()) == {"unavailable"}
    assert {item["action"] for item in owner["items"]} == {"retry"}
    # A duplicate delivery inside the cooldown answers the same without another call.
    assert _reply(run_review(client, listing_id, revision)) == (False, UNAVAILABLE, photos)
    assert len(reviewer.calls) == 1


def test_explicit_recovery_after_the_failed_reply_accepts_once(client, add_vehicle, reviewer):
    listing_id = _draft(client, add_vehicle)
    [photo] = _photos(client, listing_id, 1)
    reviewer.fail = True
    revision = gallery(client, listing_id)["revision"]
    assert _reply(run_review(client, listing_id, revision))[1] == UNAVAILABLE
    reviewer.fail = False

    assert retry(client, listing_id, revision).status_code == 200
    assert _reply(run_review(client, listing_id, revision)) == (True, None, [])
    assert statuses(gallery(client, listing_id)) == {photo: "accepted"}
    assert len(reviewer.calls) == 2


def test_listing_check_path_reports_the_failed_attempt(client, add_vehicle, reviewer, db):
    listing_id = _draft(client, add_vehicle)
    licence = add_document(client, listing_id, pdf_bytes()).json()["id"]
    [photo] = _photos(client, listing_id, 1)
    _reviewed(client, listing_id)
    assert client.post(f"/api/v1/listings/{listing_id}/submit").status_code == 202
    _store_licence(client, licence, "לבן")  # the check read a licence: new evidence
    db.expire_all()
    attempt = db.get(Listing, uuid.UUID(listing_id)).check_attempt
    reviewer.fail = True

    response = client.post(
        f"/internal/v1/listings/{listing_id}/gallery-review",
        json={"revision": None},
        params={"check_attempt": attempt},
    )

    assert _reply(response) == (False, UNAVAILABLE, [photo])
    assert len(reviewer.calls) == 2


def test_failed_review_of_a_live_proposal_keeps_the_public_gallery(
    app, client, add_vehicle, reviewer
):
    listing_id, public = _live_with(client, add_vehicle, reviewer)
    added = upload_photo(client, listing_id, 70)["id"]
    reviewer.fail = True
    revision = gallery(client, listing_id)["revision"]

    ready, code, affected = _reply(run_review(client, listing_id, revision))

    assert (ready, code) == (False, UNAVAILABLE)
    assert set(affected) == {*public, added}
    assert _public_ids(app, listing_id) == public


def test_delivery_during_a_healthy_running_review_stays_pending(client, add_vehicle, reviewer):
    listing_id = _draft(client, add_vehicle)
    [photo] = _photos(client, listing_id, 1)
    revision = gallery(client, listing_id)["revision"]
    started, release = threading.Event(), threading.Event()

    def hold(_body) -> None:
        started.set()
        assert release.wait(10)

    reviewer.during = hold
    with ThreadPoolExecutor(max_workers=1) as pool:
        running = pool.submit(run_review, client, listing_id, revision)
        assert started.wait(10)
        reviewer.during = None
        assert _reply(run_review(client, listing_id, revision)) == (False, PENDING, [photo])
        release.set()
        assert _reply(running.result()) == (True, None, [])
    assert len(reviewer.calls) == 1


def test_stale_attempt_failing_late_reports_the_newer_healthy_job(
    client, add_vehicle, reviewer, clock
):
    listing_id = _draft(client, add_vehicle)
    [photo] = _photos(client, listing_id, 1)
    newer_started, release_newer = threading.Event(), threading.Event()

    def newer_holds(_body) -> None:
        newer_started.set()
        assert release_newer.wait(10)

    def older_outlives_its_lease(_body) -> None:
        clock.advance(timedelta(seconds=61))
        reviewer.during = newer_holds
        newer = pool.submit(run_review, client, listing_id)
        assert newer_started.wait(10)
        reviewer.during = None
        reviewer.fail = True  # the older call ends in an outage
        futures.append(newer)

    futures: list = []
    reviewer.during = older_outlives_its_lease
    with ThreadPoolExecutor(max_workers=1) as pool:
        older = run_review(client, listing_id)
        assert _reply(older) == (False, PENDING, [photo])
        reviewer.fail = False
        release_newer.set()
        assert _reply(futures[0].result()) == (True, None, [])
    assert statuses(gallery(client, listing_id)) == {photo: "accepted"}
    assert len(reviewer.calls) == 2
