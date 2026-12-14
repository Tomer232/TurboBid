"""056 J2: the server publishes only an accepted gallery revision (PHOTO-1-5, L-11, C-20).

J2.1 decisions per photo, J2.2 direct routes and races, J2.3 live edits, closure, legacy
and rollback, J2.4 outages, retries, timing and cleanup. agent-service is FakeReviewer;
Postgres, S3 (moto) and the outbox are real.
"""

from __future__ import annotations

import json
import logging
import threading
import time
import uuid
from concurrent.futures import ThreadPoolExecutor
from dataclasses import replace
from datetime import datetime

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
from listing.models import (
    GalleryReview,
    Listing,
    Mileage,
    Outbox,
    Photo,
    PublicEvent,
    StagedPhoto,
)
from listing_testkit import (
    add_document,
    add_photo,
    close_now,
    create_listing,
    jpeg_bytes,
    object_keys,
    pdf_bytes,
    png_bytes,
    sign_up,
    transition,
    upload,
)
from sqlalchemy import select, text
from sqlalchemy.orm import Session

REVIEW_REQUESTED = "listing.gallery_review_requested"
PLATE = "1234567"


@pytest.fixture
def reviewer(app, monkeypatch) -> FakeReviewer:
    fake = FakeReviewer()
    original = enable_gallery_review(app)
    monkeypatch.setattr(app.state.agent_client, "review_gallery", fake, raising=False)
    yield fake
    app.state.settings = original


def _draft(client: TestClient, add_vehicle, plate: str = PLATE, **vehicle) -> str:
    add_vehicle(plate, **vehicle)
    sign_up(client)
    return create_listing(client, plate, with_photo=False)["id"]


def _photos(client: TestClient, listing_id: str, count: int, first_seed: int = 0) -> list[str]:
    return [upload_photo(client, listing_id, first_seed + n)["id"] for n in range(count)]


def _reviewed(client: TestClient, listing_id: str) -> dict:
    response = run_review(client, listing_id)
    assert response.status_code == 200, response.text
    return gallery(client, listing_id)


def _go_live(client: TestClient, listing_id: str) -> None:
    assert client.post(f"/api/v1/listings/{listing_id}/submit").status_code == 202
    assert run_review(client, listing_id).json()["ready"] is True
    response = transition(client, listing_id, "live")
    assert response.status_code == 200, response.text


def _live_with(client, add_vehicle, reviewer, count: int = 2) -> tuple[str, list[str]]:
    listing_id = _draft(client, add_vehicle)
    ids = _photos(client, listing_id, count)
    reviewer.decisions[ids[1]] = accepted_detail(ids[0]) if count > 1 else {}
    _reviewed(client, listing_id)
    _go_live(client, listing_id)
    return listing_id, ids


def _public_ids(app, listing_id: str) -> list[str]:
    with TestClient(app) as visitor:
        return [p["id"] for p in visitor.get(f"/api/v1/listings/{listing_id}").json()["photos"]]


def _card_cover(app, listing_id: str) -> list[dict]:
    with TestClient(app) as visitor:
        cards = visitor.get("/api/v1/listings").json()["items"]
    return next(card["photos"] for card in cards if card["id"] == listing_id)


def _events(db, event_type: str) -> list[Outbox]:
    db.expire_all()
    return list(db.scalars(select(Outbox).where(Outbox.event_type == event_type)))


# ---------- J2.1: every J1 decision reaches the owner, per ID ----------


def test_j21_every_j1_row_maps_to_owner_status_and_blocks_submit(client, add_vehicle, reviewer):
    listing_id = _draft(client, add_vehicle)
    ids = _photos(client, listing_id, 6)
    reference, detail, screenshot, peer, crop, plate_bound = ids
    reviewer.decisions = {
        detail: accepted_detail(reference),
        screenshot: refused("rejected", "screenshot_or_document", "replace"),
        peer: refused("unclear", "contradictory_cues", "retake"),
        crop: refused("needs_reference", "reference_required", "add_reference"),
        plate_bound: accepted_reference(plate_required=True),
    }
    review = _reviewed(client, listing_id)
    items = {item["id"]: item for item in review["items"]}
    assert [item["id"] for item in review["items"]] == ids
    assert items[reference] | {"url": None} == {
        "id": reference,
        "url": None,
        "status": "accepted",
        "role": "reference",
        "reasons": [],
        "action": "none",
    }
    assert (items[detail]["status"], items[detail]["role"]) == ("accepted", "detail")
    assert items[screenshot] | {"url": None} == {
        "id": screenshot,
        "url": None,
        "status": "rejected",
        "role": "none",
        "reasons": ["screenshot_or_document"],
        "action": "replace",
    }
    assert (items[peer]["status"], items[peer]["action"]) == ("unclear", "retake")
    assert (items[crop]["status"], items[crop]["action"]) == ("needs_reference", "add_reference")
    # A plate-bound reference with no readable matching plate is never accepted.
    assert items[plate_bound] | {"url": None} == {
        "id": plate_bound,
        "url": None,
        "status": "unclear",
        "role": "none",
        "reasons": ["plate_check_required"],
        "action": "retake",
    }
    assert review["ready"] is False and review["legacy"] is False
    refused_submit = client.post(f"/api/v1/listings/{listing_id}/submit")
    assert refused_submit.status_code == 409
    assert refused_submit.json()["code"] == "photo_replacement_required"
    assert set(refused_submit.json()["photo_ids"]) == {screenshot, peer, plate_bound}


def test_j21_one_bad_of_eight_replaced_keeps_seven_and_every_draft_field(
    client, add_vehicle, reviewer, db
):
    listing_id = _draft(client, add_vehicle)
    ids = _photos(client, listing_id, 8)
    reviewer.decisions = {pid: accepted_detail(ids[0]) for pid in ids[1:]}
    bad = ids[5]
    reviewer.decisions[bad] = refused("rejected", "make_conflict", "replace")
    before = client.get(f"/api/v1/listings/{listing_id}").json()
    review = _reviewed(client, listing_id)
    assert {pid for pid, status in statuses(review).items() if status != "accepted"} == {bad}
    blocked = client.post(f"/api/v1/listings/{listing_id}/submit")
    assert (blocked.status_code, blocked.json()["photo_ids"]) == (409, [bad])

    assert client.delete(f"/api/v1/listings/{listing_id}/photos/{bad}").status_code == 204
    replacement = upload_photo(client, listing_id, 99)["id"]
    reviewer.decisions[replacement] = accepted_detail(ids[0])
    review = _reviewed(client, listing_id)
    assert [item["id"] for item in review["items"]] == [*ids[:5], *ids[6:], replacement]
    assert set(statuses(review).values()) == {"accepted"} and review["ready"] is True
    after = client.get(f"/api/v1/listings/{listing_id}").json()
    for name in ("title", "description", "mileage", "starting_price", "reserve_price"):
        assert after[name] == before[name]
    assert client.post(f"/api/v1/listings/{listing_id}/submit").status_code == 202


def test_j21_removing_the_bad_photo_lets_the_remaining_set_proceed(client, add_vehicle, reviewer):
    listing_id = _draft(client, add_vehicle)
    good, bad = _photos(client, listing_id, 2)
    reviewer.decisions[bad] = refused("rejected", "non_vehicle_content", "replace")
    first = _reviewed(client, listing_id)
    assert client.delete(f"/api/v1/listings/{listing_id}/photos/{bad}").status_code == 204
    pending = gallery(client, listing_id)
    assert pending["revision"] != first["revision"]
    assert statuses(pending) == {good: "queued"}
    assert client.post(f"/api/v1/listings/{listing_id}/submit").json()["code"] == (
        "photo_review_pending"
    )
    assert _reviewed(client, listing_id)["ready"] is True
    assert len(reviewer.calls) == 2  # the remaining set is a new evidence set
    assert client.post(f"/api/v1/listings/{listing_id}/submit").status_code == 202


def test_j21_wrong_plate_on_the_only_reference_and_one_of_two_references(
    client, add_vehicle, reviewer
):
    listing_id = _draft(client, add_vehicle)
    only_ref, detail = _photos(client, listing_id, 2)
    wrong = {"visibility": "readable", "digits": "7654321"}
    reviewer.decisions = {
        only_ref: accepted_reference(plate=wrong),
        detail: accepted_detail(only_ref),
    }
    review = _reviewed(client, listing_id)
    items = {item["id"]: item for item in review["items"]}
    assert (items[only_ref]["status"], items[only_ref]["reasons"]) == (
        "rejected",
        ["plate_conflict"],
    )
    assert items[only_ref]["action"] == "replace"
    # Its dependant has no surviving explicit support.
    assert (items[detail]["status"], items[detail]["action"]) == (
        "needs_reference",
        "add_reference",
    )
    blocked = client.post(f"/api/v1/listings/{listing_id}/submit").json()
    assert blocked["code"] == "photo_replacement_required"

    second_ref, linked_to_vetoed, linked_to_survivor = _photos(client, listing_id, 3, 10)
    reviewer.decisions.update(
        {
            second_ref: accepted_reference(plate={"visibility": "readable", "digits": "1234567"}),
            linked_to_vetoed: accepted_detail(only_ref),
            linked_to_survivor: accepted_detail(second_ref),
        }
    )
    items = {item["id"]: item for item in _reviewed(client, listing_id)["items"]}
    assert items[second_ref]["status"] == "accepted"
    assert items[linked_to_survivor]["status"] == "accepted"
    # Another unrelated reference elsewhere in the gallery cannot rescue it.
    assert items[linked_to_vetoed]["status"] == "needs_reference"
    assert items[detail]["status"] == "needs_reference"


def test_j21_plate_required_reference_needs_a_positive_match(client, add_vehicle, reviewer):
    listing_id = _draft(client, add_vehicle)
    matching, unreadable, formatted = _photos(client, listing_id, 3)
    reviewer.decisions = {
        matching: accepted_reference(
            plate_required=True, plate={"visibility": "readable", "digits": "1234567"}
        ),
        unreadable: accepted_reference(plate_required=True),
        formatted: accepted_reference(
            plate_required=True, plate={"visibility": "readable", "digits": "01234567"}
        ),
    }
    found = statuses(_reviewed(client, listing_id))
    assert found == {matching: "accepted", unreadable: "unclear", formatted: "rejected"}


def test_j21_changed_revision_while_a_reply_is_pending_is_discarded(
    client, add_vehicle, reviewer, db
):
    listing_id = _draft(client, add_vehicle)
    first = _photos(client, listing_id, 1)[0]
    added: list[str] = []

    def add_during_review(_body) -> None:
        if not added:
            added.append(upload_photo(client, listing_id, 50)["id"])

    reviewer.during = add_during_review
    late = run_review(client, listing_id)
    assert late.status_code == 409 and late.json()["code"] == "gallery_changed"
    review = gallery(client, listing_id)
    assert statuses(review) == {first: "queued", added[0]: "queued"}
    db.expire_all()
    assert db.get(GalleryReview, uuid.UUID(listing_id)).decided_revision is None
    reviewer.during = None
    assert _reviewed(client, listing_id)["ready"] is True


def test_j21_contradictory_secondary_peers_stay_private_until_a_fresh_review(
    client, add_vehicle, reviewer, app
):
    """J1 d947b2d: two clearly contradictory secondary photos stay unclear; neither reorder
    nor retry clears the hold; removing one peer needs a fresh decision; a late approval of
    the old set never publishes the removed photo."""
    listing_id = _draft(client, add_vehicle)
    reference, red, white = _photos(client, listing_id, 3)
    hold = refused("unclear", "contradictory_cues", "retake")
    reviewer.decisions = {red: hold, white: hold}
    review = _reviewed(client, listing_id)
    assert statuses(review) == {reference: "accepted", red: "unclear", white: "unclear"}
    assert client.post(f"/api/v1/listings/{listing_id}/submit").status_code == 409

    reordered = reorder(client, listing_id, review, [reference, white, red])
    assert reordered.status_code == 200, reordered.text
    assert retry(client, listing_id, review["revision"]).json()["ready"] is False
    assert len(reviewer.calls) == 1
    assert statuses(gallery(client, listing_id))[red] == "unclear"
    for peer in (red, white):
        response = client.get(f"/api/v1/listings/{listing_id}/photos/{peer}")
        assert response.headers["cache-control"] == "private, no-store"

    old_revision = gallery(client, listing_id)["revision"]
    assert client.delete(f"/api/v1/listings/{listing_id}/photos/{red}").status_code == 204
    stale = run_review(client, listing_id, old_revision)
    assert stale.status_code == 409 and stale.json()["code"] == "gallery_changed"
    assert statuses(gallery(client, listing_id))[white] == "queued"
    reviewer.decisions.pop(white)
    reviewer.decisions[white] = accepted_detail(reference)
    assert _reviewed(client, listing_id)["ready"] is True
    _go_live(client, listing_id)
    assert _public_ids(app, listing_id) == [reference, white]
    with TestClient(app) as visitor:
        assert visitor.get(f"/api/v1/listings/{listing_id}/photos/{red}").status_code == 404


def test_j21_vehicle_request_omits_unknown_fields_and_never_carries_the_plate(
    client, add_vehicle, reviewer
):
    """Single-field omissions, no make or model, a recorded repaint with the verified licence
    colour, and a third unrelated colour that J1 holds as unclear."""
    cases = [
        ("1111111", {"make_en": None, "make_code": "999999"}, None, "corolla"),
        ("2222222", {"commercial_name": None}, "toyota", None),
        ("3333333", {"make_en": None, "make_code": "999999", "commercial_name": None}, None, None),
    ]
    sign_up(client)
    for plate, overrides, make, family in cases:
        add_vehicle(plate, **overrides)
        listing_id = create_listing(client, plate, with_photo=False)["id"]
        _photos(client, listing_id, 1)
        _reviewed(client, listing_id)
        sent = reviewer.calls[-1]
        assert (sent.vehicle.make, sent.vehicle.model_family) == (make, family)
        assert sent.vehicle.year == 2019 and sent.vehicle.paint == "white"
        assert plate not in sent.model_dump_json()
        client.delete(f"/api/v1/listings/{listing_id}")


def test_j21_licence_paint_comes_only_from_the_accepted_licence(
    client, add_vehicle, reviewer, engine
):
    with Session(engine) as session, session.begin():
        session.add(
            Mileage(
                plate=PLATE,
                last_test_km=30000,
                never_tested=False,
                structural_change=False,
                lpg_added=False,
                colour_changed=True,
                tyre_changed=False,
            )
        )
    listing_id = _draft(client, add_vehicle, colour_he="אדום")
    _reference, third_colour = _photos(client, listing_id, 2)
    licence = add_document(client, listing_id, pdf_bytes()).json()["id"]
    reviewer.decisions[third_colour] = refused("unclear", "colour_change_review", "retake")
    _reviewed(client, listing_id)
    sent = reviewer.calls[-1].vehicle
    # A staged (unread) licence is absent evidence.
    assert (sent.paint, sent.official_colour_change, sent.licence_paint) == ("red", True, None)
    assert client.post(f"/api/v1/listings/{listing_id}/submit").status_code == 409

    from test_colour_checks import _store_licence

    _store_licence(client, licence, "לבן")
    _reviewed(client, listing_id)
    assert reviewer.calls[-1].vehicle.licence_paint == "white"
    assert reviewer.calls[-1].licence == "לבן"
    assert statuses(gallery(client, listing_id))[third_colour] == "unclear"
    _store_licence(client, licence, "white / red")
    _reviewed(client, listing_id)
    assert reviewer.calls[-1].vehicle.licence_paint is None
    assert len(reviewer.calls) == 3  # one call per distinct effective evidence


def test_j21_plate_digits_never_leave_the_comparison(client, add_vehicle, reviewer, db, caplog):
    caplog.set_level(logging.DEBUG)
    listing_id = _draft(client, add_vehicle)
    reference, wrong = _photos(client, listing_id, 2)
    reviewer.decisions = {
        reference: accepted_reference(plate={"visibility": "readable", "digits": "1234567"}),
        wrong: accepted_reference(plate={"visibility": "readable", "digits": "8765432"}),
    }
    owner = client.get(f"/api/v1/listings/{listing_id}")
    review = _reviewed(client, listing_id)
    db.expire_all()
    stored = db.get(GalleryReview, uuid.UUID(listing_id))
    outbox = json.dumps([row.payload for row in _events(db, REVIEW_REQUESTED)])
    for text_seen in (
        json.dumps(stored.decisions),
        json.dumps(review),
        owner.text,
        outbox,
        caplog.text,
    ):
        assert "8765432" not in text_seen
        assert "87-654-32" not in text_seen


def test_j21_contract_matches_the_agent_fixture_and_openapi():
    from pathlib import Path

    from listing.gallery_review_contract import GalleryReviewIn, GalleryReviewOut

    root = Path(__file__).resolve().parents[3]
    example = json.loads(
        (root / "services/agent/tests/fixtures/gallery_review_v2_example.json").read_text("utf-8")
    )
    assert (
        GalleryReviewIn.model_validate(example["request"]).model_dump(mode="json")
        == (example["request"])
    )
    assert (
        GalleryReviewOut.model_validate(example["response"]).model_dump(mode="json")
        == (example["response"])
    )
    agent = json.loads((root / "contracts/openapi/agent.json").read_text("utf-8"))["components"][
        "schemas"
    ]

    def enum_of(schema_name: str, field_name: str) -> set[str]:
        prop = agent[schema_name]["properties"][field_name]
        if "items" in prop:
            prop = prop["items"]
        return set(prop.get("enum", []))

    ours = GalleryReviewOut.model_json_schema()["$defs"]["PhotoReview"]["properties"]
    for field_name in ("decision", "role", "shot_type", "action"):
        assert set(ours[field_name]["enum"]) == enum_of("PhotoReview", field_name)
    assert set(ours["reasons"]["items"]["enum"]) == enum_of("PhotoReview", "reasons")
    assert set(agent["PhotoReview"]["required"]) == set(ours)


# ---------- J2.2: direct routes, races and duplicates ----------


def test_j22_direct_submit_is_atomic_and_queues_a_review_once(client, add_vehicle, reviewer, db):
    listing_id = _draft(client, add_vehicle)
    nothing = client.post(f"/api/v1/listings/{listing_id}/submit")
    assert nothing.json()["code"] == "photo_required"
    photo = _photos(client, listing_id, 1)[0]
    pending = client.post(f"/api/v1/listings/{listing_id}/submit")
    assert pending.status_code == 409
    assert (pending.json()["code"], pending.json()["photo_ids"]) == (
        "photo_review_pending",
        [photo],
    )
    db.expire_all()
    assert db.get(Listing, uuid.UUID(listing_id)).status == "draft"
    assert _events(db, "listing.created") == []
    assert len(_events(db, REVIEW_REQUESTED)) == 1  # the upload's; submit adds none
    reviewer.fail = True
    run_review(client, listing_id)
    unavailable = client.post(f"/api/v1/listings/{listing_id}/submit").json()
    assert unavailable["code"] == "photo_review_unavailable"
    assert reviewer.calls and len(reviewer.calls) == 1


def test_j22_simultaneous_uploads_respect_the_cap_and_coalesce(app, add_vehicle, reviewer, db):
    with TestClient(app) as client:
        listing_id = _draft(client, add_vehicle)

        def one(seed: int) -> int:
            return upload(
                client, listing_id, "photos", png_bytes(seed), "c.png", "image/png"
            ).status_code

        with ThreadPoolExecutor(max_workers=6) as pool:
            codes = list(pool.map(one, range(10)))
        assert sorted(codes) == [201] * 8 + [409] * 2
        events = _events(db, REVIEW_REQUESTED)
        assert len(events) == 8
        for event in events:
            run_review(client, listing_id, event.payload["revision"])
        assert len(reviewer.calls) == 1 and len(reviewer.calls[0].photos) == 8
        assert gallery(client, listing_id)["ready"] is True


def test_j22_forged_mime_and_oversized_files_never_reach_staging(
    client, add_vehicle, reviewer, aws, db
):
    listing_id = _draft(client, add_vehicle)
    forged = upload(client, listing_id, "photos", pdf_bytes(), "car.png", "image/png")
    assert (forged.status_code, forged.json()["code"]) == (415, "unsupported_file_type")
    big = png_bytes() + b"\0" * (5 * 1024 * 1024)
    assert upload(client, listing_id, "photos", big, "c.png", "image/png").status_code == 413
    assert object_keys(aws.s3, f"listings/{listing_id}/photos/") == []
    assert db.scalars(select(StagedPhoto)).all() == [] and _events(db, REVIEW_REQUESTED) == []


def test_j22_staged_bytes_only_for_the_owner_and_never_via_etag(
    client, make_client, add_vehicle, reviewer, app
):
    listing_id, ids = _live_with(client, add_vehicle, reviewer)
    staged = upload_photo(client, listing_id, 77)
    url = staged["url"]
    owner = client.get(url)
    assert owner.status_code == 200 and owner.headers["cache-control"] == "private, no-store"
    etag = owner.headers["etag"]
    other = make_client()
    sign_up(other)
    for viewer in (other, TestClient(app)):
        assert viewer.get(url).status_code == 404
        assert viewer.get(url, headers={"If-None-Match": etag}).status_code == 404
    assert _public_ids(app, listing_id) == ids
    public = TestClient(app).get(f"/api/v1/listings/{listing_id}").json()
    assert "gallery_review" not in public
    assert "gallery_review" not in TestClient(app).get("/api/v1/listings").text


def test_j22_gallery_is_locked_while_checking(client, add_vehicle, reviewer):
    listing_id = _draft(client, add_vehicle)
    photo = _photos(client, listing_id, 1)[0]
    review = _reviewed(client, listing_id)
    assert client.post(f"/api/v1/listings/{listing_id}/submit").status_code == 202
    for response in (
        add_photo(client, listing_id, png_bytes(3)),
        client.delete(f"/api/v1/listings/{listing_id}/photos/{photo}"),
        reorder(client, listing_id, review, [photo]),
    ):
        assert (response.status_code, response.json()["code"]) == (409, "listing_not_editable")


def test_j22_deleted_reference_during_review_never_promotes_its_dependant(
    client, add_vehicle, reviewer, app
):
    listing_id, (cover, detail) = _live_with(client, add_vehicle, reviewer)
    new_ref, new_detail = _photos(client, listing_id, 2, 20)
    reviewer.decisions[new_detail] = accepted_detail(new_ref)

    def remove_reference(_body) -> None:
        reviewer.during = None
        assert client.delete(f"/api/v1/listings/{listing_id}/photos/{new_ref}").status_code == 204

    reviewer.during = remove_reference
    assert run_review(client, listing_id).json()["code"] == "gallery_changed"
    assert _public_ids(app, listing_id) == [cover, detail]
    reviewer.decisions[new_detail] = refused(
        "needs_reference", "reference_required", "add_reference"
    )
    assert statuses(_reviewed(client, listing_id))[new_detail] == "needs_reference"
    assert _public_ids(app, listing_id) == [cover, detail]


def test_j22_duplicate_and_concurrent_deliveries_make_one_call(client, add_vehicle, reviewer, app):
    listing_id = _draft(client, add_vehicle)
    _photos(client, listing_id, 3)
    revision = gallery(client, listing_id)["revision"]
    started, release = threading.Event(), threading.Event()

    def slow(_body) -> None:
        started.set()
        assert release.wait(10)

    reviewer.during = slow
    with ThreadPoolExecutor(max_workers=2) as pool, TestClient(app) as second:
        first = pool.submit(run_review, client, listing_id, revision)
        assert started.wait(10)
        duplicate = run_review(second, listing_id, revision)
        assert duplicate.status_code == 200 and duplicate.json()["ready"] is False
        assert statuses(gallery(client, listing_id)) and set(
            statuses(gallery(client, listing_id)).values()
        ) == {"reviewing"}
        release.set()
        assert first.result(10).json()["ready"] is True
    for _ in range(3):
        assert run_review(client, listing_id, revision).json()["ready"] is True
    gallery(client, listing_id)
    assert len(reviewer.calls) == 1


def test_j22_reorder_validates_versions_sets_and_cover(client, add_vehicle, reviewer, make_client):
    listing_id = _draft(client, add_vehicle)
    reference, interior, rejected = _photos(client, listing_id, 3)
    queued = gallery(client, listing_id)
    early = reorder(client, listing_id, queued, [interior, reference, rejected])
    assert (early.status_code, early.json()["code"]) == (409, "photo_review_pending")
    reviewer.decisions = {
        interior: accepted_detail(reference),
        rejected: refused("rejected", "paint_conflict", "replace"),
    }
    review = _reviewed(client, listing_id)

    for ids in (
        [reference, interior],
        [reference, interior, interior],
        [reference, interior, str(uuid.uuid4())],
    ):
        bad = reorder(client, listing_id, review, ids)
        assert (bad.status_code, bad.json()["code"]) == (422, "validation_error")
    cover = reorder(client, listing_id, review, [interior, reference, rejected])
    assert (cover.status_code, cover.json()["code"]) == (409, "photo_replacement_required")
    assert cover.json()["photo_ids"] == [interior]

    moved = reorder(client, listing_id, review, [reference, rejected, interior])
    assert moved.status_code == 200, moved.text
    body = moved.json()
    assert [item["id"] for item in body["items"]] == [reference, rejected, interior]
    assert body["revision"] == review["revision"]
    assert body["order_revision"] == review["order_revision"] + 1
    stale = reorder(client, listing_id, review, [reference, interior, rejected])
    assert (stale.status_code, stale.json()["code"]) == (409, "gallery_changed")
    other = make_client()
    sign_up(other)
    assert reorder(other, listing_id, body, [reference, interior, rejected]).status_code == 403
    assert len(reviewer.calls) == 1  # a reorder never forces fresh inference


def test_j22_review_landing_during_reorder_keeps_the_new_order(client, add_vehicle, reviewer):
    listing_id = _draft(client, add_vehicle)
    first, second = _photos(client, listing_id, 2)
    reviewer.decisions[second] = accepted_reference()
    review = gallery(client, listing_id)
    seen: list[dict] = []

    def reorder_meanwhile(_body) -> None:
        # The review is in flight and nothing is decided yet: only the order changes.
        row = client.get(f"/api/v1/listings/{listing_id}").json()["gallery_review"]
        seen.append(row)

    reviewer.during = reorder_meanwhile
    assert run_review(client, listing_id).json()["ready"] is True
    assert seen[0]["revision"] == review["revision"]
    review = gallery(client, listing_id)
    swapped = reorder(client, listing_id, review, [second, first])
    assert swapped.status_code == 200
    assert [item["id"] for item in gallery(client, listing_id)["items"]] == [second, first]


# ---------- J2.3: live edits, closure, legacy, rollback ----------


def test_j23_live_edit_success_promotes_atomically_without_a_publication(
    client, add_vehicle, reviewer, app, db
):
    listing_id, (cover, detail) = _live_with(client, add_vehicle, reviewer)
    db.expire_all()
    publications_before = db.scalars(select(PublicEvent)).all()
    photo_events_before = len(_events(db, "listing.photos_changed"))
    added = upload_photo(client, listing_id, 30)["id"]
    reviewer.decisions[added] = accepted_detail(cover)
    owner = client.get(f"/api/v1/listings/{listing_id}").json()
    assert [p["id"] for p in owner["photos"]] == [cover, detail]
    assert [item["id"] for item in owner["gallery_review"]["items"]] == [cover, detail, added]
    assert _public_ids(app, listing_id) == [cover, detail]
    with TestClient(app) as visitor:
        assert visitor.get(f"/api/v1/listings/{listing_id}/photos/{added}").status_code == 404

    assert _reviewed(client, listing_id)["ready"] is True
    assert _public_ids(app, listing_id) == [cover, detail, added]
    assert _card_cover(app, listing_id)[0]["id"] == cover
    with TestClient(app) as visitor:
        image = visitor.get(f"/api/v1/listings/{listing_id}/photos/{added}")
        assert image.status_code == 200 and image.headers["cache-control"].startswith("public")
    db.expire_all()
    assert len(db.scalars(select(PublicEvent)).all()) == len(publications_before)
    assert len(_events(db, "listing.photos_changed")) == photo_events_before + 1
    assert db.scalars(select(StagedPhoto)).all() == []


def test_j23_live_edit_failure_stays_seller_only(client, add_vehicle, reviewer, app):
    listing_id, ids = _live_with(client, add_vehicle, reviewer)
    added = upload_photo(client, listing_id, 31)["id"]
    reviewer.decisions[added] = refused("rejected", "model_conflict", "replace")
    review = _reviewed(client, listing_id)
    assert statuses(review)[added] == "rejected" and review["ready"] is False
    assert _public_ids(app, listing_id) == ids
    with TestClient(app) as visitor:
        assert visitor.get(f"/api/v1/listings/{listing_id}/photos/{added}").status_code == 404
    assert client.get(f"/api/v1/listings/{listing_id}/photos/{added}").status_code == 200


def test_j23_removing_a_public_photo_keeps_it_public_until_promotion(
    client, add_vehicle, reviewer, app, aws
):
    listing_id, (cover, detail) = _live_with(client, add_vehicle, reviewer)
    assert client.delete(f"/api/v1/listings/{listing_id}/photos/{detail}").status_code == 204
    with TestClient(app) as visitor:
        assert visitor.get(f"/api/v1/listings/{listing_id}/photos/{detail}").status_code == 200
    assert _public_ids(app, listing_id) == [cover, detail]
    assert [i["id"] for i in gallery(client, listing_id)["items"]] == [cover]
    _reviewed(client, listing_id)
    assert _public_ids(app, listing_id) == [cover]
    with TestClient(app) as visitor:
        assert visitor.get(f"/api/v1/listings/{listing_id}/photos/{detail}").status_code == 404
    assert not any(detail in key for key in object_keys(aws.s3, f"listings/{listing_id}/"))
    last = client.delete(f"/api/v1/listings/{listing_id}/photos/{cover}")
    assert (last.status_code, last.json()["code"]) == (409, "photo_required")


def test_j23_last_accepted_exterior_needs_a_valid_replacement(client, add_vehicle, reviewer, app):
    listing_id, (cover, detail) = _live_with(client, add_vehicle, reviewer)
    interior = upload_photo(client, listing_id, 40)["id"]
    reviewer.decisions[interior] = accepted_detail(cover)
    assert client.delete(f"/api/v1/listings/{listing_id}/photos/{cover}").status_code == 204
    reviewer.decisions[detail] = refused("needs_reference", "reference_required", "add_reference")
    reviewer.decisions[interior] = refused("needs_reference", "reference_required", "add_reference")
    review = _reviewed(client, listing_id)
    assert review["ready"] is False
    assert _public_ids(app, listing_id) == [cover, detail]


def test_j23_pending_proposal_at_closure_is_never_promoted(
    client, add_vehicle, reviewer, app, engine, aws, db
):
    listing_id, ids = _live_with(client, add_vehicle, reviewer)
    staged = upload_photo(client, listing_id, 41)["id"]
    close_now(client, engine, listing_id)
    late = run_review(client, listing_id)
    assert late.status_code == 409 and late.json()["code"] == "listing_not_editable"
    assert reviewer.calls and len(reviewer.calls) == 1  # only the pre-live review
    assert _public_ids(app, listing_id) == ids
    db.expire_all()
    assert db.scalars(select(StagedPhoto)).all() == []
    assert not any(staged in key for key in object_keys(aws.s3, f"listings/{listing_id}/"))
    assert client.get(f"/api/v1/listings/{listing_id}/photos/{staged}").status_code == 404


def test_j23_legacy_live_gallery_stays_legacy_until_changed(client, add_vehicle, app, reviewer):
    original = app.state.settings
    app.state.settings = replace(original, gallery_review_enabled=False)
    add_vehicle(PLATE)
    sign_up(client)
    listing = create_listing(client, PLATE)
    old_photo = client.get(f"/api/v1/listings/{listing['id']}").json()["photos"][0]["id"]
    assert client.post(f"/api/v1/listings/{listing['id']}/submit").status_code == 202
    assert transition(client, listing["id"], "live").status_code == 200
    app.state.settings = replace(original, gallery_review_enabled=True)

    review = gallery(client, listing["id"])
    assert (review["legacy"], review["items"], review["ready"]) == (True, [], False)
    assert reviewer.calls == []  # no automatic historical scan
    added = upload_photo(client, listing["id"], 60)["id"]
    review = gallery(client, listing["id"])
    assert review["legacy"] is False
    assert statuses(review) == {old_photo: "queued", added: "queued"}
    reviewer.decisions[old_photo] = refused("rejected", "non_vehicle_content", "replace")
    reviewer.decisions[added] = accepted_reference()
    _reviewed(client, listing["id"])
    assert len(reviewer.calls[0].photos) == 2  # the proposed set includes the legacy photo
    assert _public_ids(app, listing["id"]) == [old_photo]


def test_j23_rollback_switch_keeps_the_public_set_and_refuses_unsafe_writes(
    client, add_vehicle, reviewer, app, db
):
    listing_id, ids = _live_with(client, add_vehicle, reviewer)
    staged = upload_photo(client, listing_id, 70)["id"]
    reviewer.decisions[staged] = accepted_detail(ids[0])
    app.state.settings = replace(app.state.settings, gallery_review_enabled=False)
    assert "gallery_review" not in client.get(f"/api/v1/listings/{listing_id}").json()
    for response in (
        add_photo(client, listing_id, png_bytes(71)),
        client.delete(f"/api/v1/listings/{listing_id}/photos/{staged}"),
    ):
        assert (response.status_code, response.json()["code"]) == (409, "photo_review_unavailable")
    held = run_review(client, listing_id)
    assert held.status_code == 200 and held.json()["ready"] is False
    assert reviewer.calls and len(reviewer.calls) == 1
    assert _public_ids(app, listing_id) == ids
    # What a reader from before 0039 selects: the photos table holds the public set only.
    db.expire_all()
    old_reader = db.scalars(
        select(Photo.id).where(Photo.listing_id == uuid.UUID(listing_id)).order_by(Photo.position)
    ).all()
    assert [str(pid) for pid in old_reader] == ids
    with TestClient(app) as visitor:
        assert visitor.get(f"/api/v1/listings/{listing_id}/photos/{staged}").status_code == 404

    app.state.settings = replace(app.state.settings, gallery_review_enabled=True)
    assert _reviewed(client, listing_id)["ready"] is True
    assert _public_ids(app, listing_id) == [*ids, staged]


def test_j23_rollback_switch_refuses_submit_of_an_unreviewed_draft(
    client, add_vehicle, reviewer, app
):
    listing_id = _draft(client, add_vehicle)
    _photos(client, listing_id, 1)
    app.state.settings = replace(app.state.settings, gallery_review_enabled=False)
    response = client.post(f"/api/v1/listings/{listing_id}/submit")
    assert (response.status_code, response.json()["code"]) == (409, "photo_review_unavailable")


def test_j23_event_cover_and_recent_publications_lose_bytes_of_withdrawn_photos(
    client, add_vehicle, reviewer, app
):
    listing_id, (cover, detail) = _live_with(client, add_vehicle, reviewer)
    with TestClient(app) as visitor:
        recent = visitor.get("/api/v1/live/publications").json()
    published = json.dumps(recent)
    assert cover in published and detail not in published
    new_cover = upload_photo(client, listing_id, 80)["id"]
    reviewer.decisions[new_cover] = accepted_reference()
    reviewer.decisions[detail] = accepted_detail(new_cover)
    assert client.delete(f"/api/v1/listings/{listing_id}/photos/{cover}").status_code == 204
    review = gallery(client, listing_id)
    _reviewed(client, listing_id)
    review = gallery(client, listing_id)
    assert reorder(client, listing_id, review, [new_cover, detail]).status_code == 200
    assert _card_cover(app, listing_id)[0]["id"] == new_cover
    with TestClient(app) as visitor:
        again = visitor.get("/api/v1/live/publications").json()
        assert json.dumps(again).count(listing_id) == json.dumps(recent).count(listing_id)
        assert visitor.get(f"/api/v1/listings/{listing_id}/photos/{cover}").status_code == 404


# ---------- J2.4: outages, retries, timing and cleanup ----------


def test_j24_outage_is_recoverable_and_retry_makes_one_accepted_revision(
    client, add_vehicle, reviewer, db
):
    listing_id = _draft(client, add_vehicle)
    photo = _photos(client, listing_id, 1)[0]
    reviewer.fail = True
    review = _reviewed(client, listing_id)
    assert review["items"][0] | {"url": None} == {
        "id": photo,
        "url": None,
        "status": "unavailable",
        "role": "none",
        "reasons": [],
        "action": "retry",
    }
    # A redelivered request does not call the provider again inside the cooldown.
    run_review(client, listing_id)
    assert len(reviewer.calls) == 1
    reviewer.fail = False
    events_before = len(_events(db, REVIEW_REQUESTED))
    first = retry(client, listing_id, review["revision"])
    second = retry(client, listing_id, review["revision"])
    assert first.status_code == second.status_code == 200
    assert statuses(first.json()) == {photo: "queued"} == statuses(second.json())
    assert len(_events(db, REVIEW_REQUESTED)) == events_before + 1
    stale = retry(client, listing_id, "0" * 32)
    assert (stale.status_code, stale.json()["code"]) == (409, "gallery_changed")
    for _ in range(3):
        run_review(client, listing_id)
    assert len(reviewer.calls) == 2
    done = retry(client, listing_id, review["revision"])
    assert done.json()["ready"] is True and len(_events(db, REVIEW_REQUESTED)) == events_before + 1


def test_j24_queue_delay_model_calls_and_terminal_time(client, add_vehicle, reviewer, db, app):
    """Report: the review of a five-photo multi-select may start within 2 s of the last file
    and makes one model call; the evidence is printed with -s."""
    listing_id = _draft(client, add_vehicle)
    reviewer.during = lambda _body: time.sleep(0.2)
    finished: list[datetime] = []
    for seed in range(5):
        upload_photo(client, listing_id, seed)
        finished.append(datetime.now().astimezone())
    events = _events(db, REVIEW_REQUESTED)
    last = max(events, key=lambda e: e.created_at)
    not_before = datetime.fromisoformat(last.payload["not_before"])
    delay = (not_before - finished[-1]).total_seconds()
    settle = app.state.settings.gallery_review_settle_ms / 1000
    assert delay <= settle <= 2.0
    started = time.monotonic()
    for event in events:
        run_review(client, listing_id, event.payload["revision"])
    terminal = time.monotonic() - started
    assert gallery(client, listing_id)["ready"] is True
    print(
        f"\nJ2.4 queue delay {delay:.3f}s (settle {settle}s), events {len(events)}, "
        f"model calls {len(reviewer.calls)}, terminal {terminal:.3f}s"
    )
    assert len(reviewer.calls) == 1 and terminal < 5


def test_j24_failed_and_removed_uploads_leave_no_objects(
    client, add_vehicle, reviewer, aws, monkeypatch, db
):
    listing_id = _draft(client, add_vehicle)
    original_commit = Session.commit

    def failing_commit(self):
        raise RuntimeError("database went away")

    monkeypatch.setattr(Session, "commit", failing_commit)
    failed = upload(client, listing_id, "photos", jpeg_bytes(1), "c.jpg", "image/jpeg")
    monkeypatch.setattr(Session, "commit", original_commit)
    assert failed.status_code == 500
    assert object_keys(aws.s3, f"listings/{listing_id}/photos/") == []
    staged = upload_photo(client, listing_id, 2)["id"]
    assert client.delete(f"/api/v1/listings/{listing_id}/photos/{staged}").status_code == 204
    assert object_keys(aws.s3, f"listings/{listing_id}/photos/") == []
    upload_photo(client, listing_id, 3)
    assert client.delete(f"/api/v1/listings/{listing_id}").status_code == 204
    assert object_keys(aws.s3, f"listings/{listing_id}/") == []
    db.expire_all()
    assert db.scalars(select(StagedPhoto)).all() == []
    assert db.scalars(select(GalleryReview)).all() == []


def test_j24_colour_check_reuses_the_gallery_review(
    client, add_vehicle, reviewer, app, monkeypatch
):
    def no_second_call(_body):
        raise AssertionError("C-20 must reuse the gallery review")

    monkeypatch.setattr(app.state.agent_client, "review_colour", no_second_call)
    reviewer.paint = {
        "outcome": "usable",
        "paint": "white",
        "photo_indices": [1],
        "pairs": {
            "photos_licence": "uncertain",
            "photos_registry": "compatible",
            "licence_registry": "uncertain",
        },
    }
    listing_id = _draft(client, add_vehicle)
    photo = _photos(client, listing_id, 1)[0]
    _reviewed(client, listing_id)
    assert client.post(f"/api/v1/listings/{listing_id}/submit").status_code == 202
    run_review(client, listing_id)
    evaluated = client.post(
        f"/internal/v1/listings/{listing_id}/evaluate", params={"review_colour": True}
    )
    assert evaluated.status_code == 200, evaluated.text
    assert transition(client, listing_id, "live").status_code == 200
    colour = client.get(f"/api/v1/listings/{listing_id}").json()["colour_check"]
    assert colour["photos"] == {"label": "white", "photo_ids": [photo]}
    assert len(reviewer.calls) == 1


def test_j2_disabled_by_default_keeps_the_existing_contract(client, add_vehicle, app, db):
    assert app.state.settings.gallery_review_enabled is False
    listing_id = _draft(client, add_vehicle)
    response = add_photo(client, listing_id)
    assert response.status_code == 201 and "gallery_review" not in response.json()
    assert "gallery_review" not in client.get(f"/api/v1/listings/{listing_id}").json()
    assert client.post(f"/api/v1/listings/{listing_id}/submit").status_code == 202
    assert _events(db, REVIEW_REQUESTED) == []
    gate = run_review(client, listing_id).json()
    assert gate == {"revision": None, "ready": True, "code": None, "photo_ids": []}
    assert db.execute(text("SELECT count(*) FROM listing.staged_photos")).scalar() == 0


def test_j2_upload_response_carries_the_owner_review(client, add_vehicle, reviewer):
    listing_id = _draft(client, add_vehicle)
    body = upload_photo(client, listing_id, 1)
    assert {"id", "url", "content_type", "size_bytes", "created_at"} <= set(body)
    assert body["gallery_review"]["items"][0]["id"] == body["id"]
    assert body["gallery_review"]["items"][0]["status"] == "queued"
    empty = _draft(client, add_vehicle, "7654321")
    assert gallery(client, empty) | {"revision": "x"} == {
        "revision": "x",
        "order_revision": 0,
        "ready": False,
        "legacy": False,
        "items": [],
    }
