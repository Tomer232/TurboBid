"""056 J2: the committed gallery-review fixtures the web build is written against.

Each file in fixtures/gallery_review/ is a real response from the scenario below, with IDs
and revisions replaced by stable placeholders. The test replays the scenario and fails when
any response drifts from its fixture, so the web Builder and this service share one contract.
"""

from __future__ import annotations

import json
import re
from dataclasses import replace
from pathlib import Path
from typing import Any

import pytest
from fastapi.testclient import TestClient
from gallery_testkit import (
    FakeReviewer,
    accepted_detail,
    enable_gallery_review,
    gallery,
    refused,
    reorder,
    retry,
    run_review,
    upload_photo,
)
from listing.schemas import GalleryReviewOut, PhotoUploadOut
from listing_testkit import create_listing, sign_up, transition

FIXTURES = Path(__file__).resolve().parent / "fixtures" / "gallery_review"
NAMES = [
    "upload.json",
    "owner_review_blocked.json",
    "submit_blocked.json",
    "retry.json",
    "reorder.json",
    "reorder_stale.json",
    "owner_review_live_proposal.json",
    "public_photos.json",
    "legacy.json",
]
UUID = re.compile(r"[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}")
REVISION = re.compile(r'"revision": "[0-9a-f]{32}"')
REQUEST_ID = re.compile(r'"request_id": "[^"]+"')
CREATED_AT = re.compile(r'"created_at": "[^"]+"')


def _fixture(name: str) -> Any:
    return json.loads((FIXTURES / name).read_text(encoding="utf-8"))


def _placeholders(responses: dict[str, Any]) -> dict[str, Any]:
    """Number every UUID and revision by first appearance; fix request IDs and times."""
    text = json.dumps(responses, ensure_ascii=False, indent=2)
    text = REQUEST_ID.sub('"request_id": "00000000-0000-4000-8000-000000000000"', text)
    text = CREATED_AT.sub('"created_at": "2026-12-14T08:00:00Z"', text)
    uuids: dict[str, str] = {}
    revisions: dict[str, str] = {}

    def stable_uuid(match: re.Match[str]) -> str:
        found = match.group(0)
        if found.startswith("00000000-0000-4000-8000-"):
            return found
        return uuids.setdefault(found, f"7f3c2a10-5b6e-4c1d-9a8f-{len(uuids) + 1:012d}")

    def stable_revision(match: re.Match[str]) -> str:
        found = match.group(0)
        return revisions.setdefault(found, f'"revision": "{len(revisions) + 1:032x}"')

    return json.loads(REVISION.sub(stable_revision, UUID.sub(stable_uuid, text)))


def _gallery_scenario(app, client: TestClient, reviewer: FakeReviewer, plate: str) -> dict:
    """Upload, a blocked review, an outage, a reorder, going live and a live proposal."""
    listing_id = create_listing(client, plate, with_photo=False)["id"]
    responses: dict[str, Any] = {"upload.json": upload_photo(client, listing_id, 1)}
    reference = responses["upload.json"]["id"]
    detail = upload_photo(client, listing_id, 2)["id"]
    screenshot = upload_photo(client, listing_id, 3)["id"]
    reviewer.decisions = {
        detail: accepted_detail(reference),
        screenshot: refused("rejected", "screenshot_or_document", "replace"),
    }
    run_review(client, listing_id)
    responses["owner_review_blocked.json"] = gallery(client, listing_id)
    responses["submit_blocked.json"] = client.post(f"/api/v1/listings/{listing_id}/submit").json()

    assert client.delete(f"/api/v1/listings/{listing_id}/photos/{screenshot}").status_code == 204
    reviewer.fail = True
    run_review(client, listing_id)
    unavailable = gallery(client, listing_id)
    responses["retry.json"] = retry(client, listing_id, unavailable["revision"]).json()
    reviewer.fail = False
    run_review(client, listing_id)
    ready = gallery(client, listing_id)
    responses["reorder_stale.json"] = reorder(
        client, listing_id, ready | {"order_revision": ready["order_revision"] + 1}, [reference]
    ).json()
    responses["reorder.json"] = reorder(client, listing_id, ready, [reference, detail]).json()

    assert client.post(f"/api/v1/listings/{listing_id}/submit").status_code == 202
    assert run_review(client, listing_id).json()["ready"] is True
    assert transition(client, listing_id, "live").status_code == 200
    extra = upload_photo(client, listing_id, 4)["id"]
    reviewer.decisions[extra] = refused("needs_reference", "reference_required", "add_reference")
    run_review(client, listing_id)
    responses["owner_review_live_proposal.json"] = gallery(client, listing_id)
    with TestClient(app) as visitor:
        public = visitor.get(f"/api/v1/listings/{listing_id}").json()
    assert "gallery_review" not in public
    responses["public_photos.json"] = public["photos"]
    return responses


def _legacy_scenario(app, client: TestClient, plate: str) -> Any:
    """A listing published before the switch: no proposal, nothing reviewed."""
    original = app.state.settings
    app.state.settings = replace(original, gallery_review_enabled=False)
    try:
        listing_id = create_listing(client, plate)["id"]
        assert client.post(f"/api/v1/listings/{listing_id}/submit").status_code == 202
        assert transition(client, listing_id, "live").status_code == 200
    finally:
        app.state.settings = original
    return gallery(client, listing_id)


def _scenario(app, client: TestClient, add_vehicle, monkeypatch) -> dict[str, Any]:
    add_vehicle("1234567")
    add_vehicle("7654321")
    sign_up(client)
    reviewer = FakeReviewer()
    original = enable_gallery_review(app)
    monkeypatch.setattr(app.state.agent_client, "review_gallery", reviewer, raising=False)
    try:
        responses = _gallery_scenario(app, client, reviewer, "1234567")
        responses["legacy.json"] = _legacy_scenario(app, client, "7654321")
    finally:
        app.state.settings = original
    return _placeholders(responses)


@pytest.mark.nodb
@pytest.mark.parametrize(
    "name",
    [
        "owner_review_blocked.json",
        "retry.json",
        "reorder.json",
        "owner_review_live_proposal.json",
        "legacy.json",
    ],
)
def test_review_fixtures_validate_against_the_schema(name: str) -> None:
    GalleryReviewOut.model_validate(_fixture(name))


@pytest.mark.nodb
def test_upload_fixture_validates_and_problem_fixtures_name_their_codes() -> None:
    assert PhotoUploadOut.model_validate(_fixture("upload.json")).gallery_review is not None
    blocked = _fixture("submit_blocked.json")
    assert (blocked["status"], blocked["code"]) == (409, "photo_replacement_required")
    assert blocked["photo_ids"]
    assert _fixture("reorder_stale.json")["code"] == "gallery_changed"


def test_fixtures_match_a_live_scenario(app, client, add_vehicle, monkeypatch) -> None:
    responses = _scenario(app, client, add_vehicle, monkeypatch)
    assert sorted(responses) == sorted(NAMES)
    for name in NAMES:
        assert responses[name] == _fixture(name), name
