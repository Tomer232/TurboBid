"""056 J2: listing-service accepts a J1 version 2 reply only when it is internally consistent.

The reply validation must hold the J1 output rules: the reference list is exactly the
accepted references, each role fits its shot type, subject count and support links, and a
plate reading carries digits exactly when it is readable on one main vehicle, and an
accepted record reports no field conflict and no reason that disqualifies it. Anything else
is a failed review: every photo unavailable, nothing stored, nothing public. The plate veto
and the per-photo holds that listing-service adds stay as they were.
"""

from __future__ import annotations

import json
import uuid
from pathlib import Path
from typing import Any

import pytest
from fastapi.testclient import TestClient
from gallery_testkit import (
    FakeReviewer,
    accepted_detail,
    accepted_reference,
    enable_gallery_review,
    gallery,
    refused,
    retry,
    run_review,
    statuses,
    upload_photo,
)
from listing.gallery_decisions import decide_photos, reply_is_consistent
from listing.gallery_review_contract import GalleryReviewOut
from listing.models import GalleryReview
from listing_testkit import create_listing, sign_up, transition

PLATE = "1234567"
REVISION = "listing-1:gallery-1"
EXAMPLE = Path(__file__).parents[3] / "services/agent/tests/fixtures/gallery_review_v2_example.json"
USABLE_PAINT = {
    "outcome": "usable",
    "paint": "white",
    "photo_indices": [1],
    "pairs": {
        "photos_licence": "compatible",
        "photos_registry": "compatible",
        "licence_registry": "compatible",
    },
}


@pytest.fixture
def reviewer(app, monkeypatch) -> FakeReviewer:
    fake = FakeReviewer()
    original = enable_gallery_review(app)
    monkeypatch.setattr(app.state.agent_client, "review_gallery", fake, raising=False)
    yield fake
    app.state.settings = original


def _draft(client: TestClient, add_vehicle) -> str:
    add_vehicle(PLATE)
    sign_up(client)
    return create_listing(client, PLATE, with_photo=False)["id"]


def _photos(client: TestClient, listing_id: str, count: int, first_seed: int = 0) -> list[str]:
    return [upload_photo(client, listing_id, first_seed + n)["id"] for n in range(count)]


def _reviewed(client: TestClient, listing_id: str) -> dict:
    response = run_review(client, listing_id)
    assert response.status_code == 200, response.text
    return gallery(client, listing_id)


def _public_ids(app, listing_id: str) -> list[str]:
    with TestClient(app) as visitor:
        return [p["id"] for p in visitor.get(f"/api/v1/listings/{listing_id}").json()["photos"]]


def _assert_failed_review(client: TestClient, db, listing_id: str, ids: list[str]) -> None:
    """An inconsistent reply leaves a recoverable unavailable review and stores nothing."""
    review = gallery(client, listing_id)
    assert statuses(review) == dict.fromkeys(ids, "unavailable")
    assert {item["action"] for item in review["items"]} == {"retry"}
    assert review["ready"] is False
    blocked = client.post(f"/api/v1/listings/{listing_id}/submit")
    assert blocked.status_code == 409, blocked.text
    assert blocked.json()["code"] == "photo_review_unavailable"
    db.expire_all()
    row = db.get(GalleryReview, uuid.UUID(listing_id))
    assert row.decided_revision != review["revision"]
    assert row.paint_review is None and row.paint_inputs is None
    assert not row.decisions


# ---------- direct validation of one reply ----------


def _record(photo_id: uuid.UUID, **spec: Any) -> dict[str, Any]:
    return {
        "photo_id": str(photo_id),
        "decision": spec.get("decision", "accepted"),
        "role": spec.get("role", "reference"),
        "shot_type": spec.get("shot_type", "exterior"),
        "main_vehicle_count": spec.get("main_vehicle_count", 1),
        "observed": {"make": None, "model_family": None, "paint": None},
        "fields": spec.get("fields", {"make": "match", "model": "match", "paint": "match"}),
        "plate": spec.get("plate", {"visibility": "not_visible", "digits": None}),
        "plate_required": spec.get("plate_required", False),
        "supported_by": [str(s) for s in spec.get("supported_by", [])],
        "reasons": spec.get("reasons", []),
        "action": spec.get("action", "none"),
    }


def _reply(records: list[dict[str, Any]], reference_ids: list[uuid.UUID] | None = None) -> Any:
    if reference_ids is None:
        reference_ids = [
            uuid.UUID(r["photo_id"])
            for r in records
            if r["decision"] == "accepted" and r["role"] == "reference"
        ]
    return GalleryReviewOut.model_validate(
        {
            "version": 2,
            "review_revision": REVISION,
            "reference_ids": [str(r) for r in reference_ids],
            "photos": records,
            "limitations": [],
            "paint_evidence": USABLE_PAINT,
        }
    )


REF, SECOND, THIRD = (uuid.UUID(int=n) for n in (1, 2, 3))
GHOST = uuid.UUID(int=99)
READABLE = {"visibility": "readable", "digits": PLATE}
MATCHING = {"make": "match", "model": "match", "paint": "match"}
FIELD_NAMES = ("make", "model", "paint")
# J1 emits only these two reasons on an accepted record; every other code disqualifies it.
ADVISORY_REASONS = ("plate_check_required", "colour_change_review")
DISQUALIFYING_REASONS = (
    "non_vehicle_content",
    "screenshot_or_document",
    "unclear_subject",
    "poor_image",
    "multiple_vehicles",
    "make_conflict",
    "model_conflict",
    "paint_conflict",
    "insufficient_support",
    "reference_required",
    "no_connecting_evidence",
    "contradictory_cues",
    "image_unreadable",
    "plate_conflict",
)


def _accepted_records(accepted_role: str, **spec: Any) -> list[dict[str, Any]]:
    """A valid reference and one accepted record, the reference itself or a dependant of
    it, carrying `spec`."""
    if accepted_role == "reference":
        return [_record(REF, **spec)]
    shot = "exterior" if accepted_role == "exterior" else "interior"
    return [
        _record(REF),
        _record(SECOND, role=accepted_role, shot_type=shot, supported_by=[REF], **spec),
    ]


ACCEPTED_ROLES = ("reference", "exterior", "detail")
CONTRADICTORY_ACCEPTED = {
    **{
        f"{role} accepted with a {name} conflict": _accepted_records(
            role, fields={**MATCHING, name: "conflict"}
        )
        for role in ACCEPTED_ROLES
        for name in FIELD_NAMES
    },
    **{
        f"{role} accepted with reason {reason}": _accepted_records(role, reasons=[reason])
        for role in ACCEPTED_ROLES
        for reason in DISQUALIFYING_REASONS
    },
    "accepted with an advisory and a disqualifying reason": _accepted_records(
        "reference", reasons=["plate_check_required", "non_vehicle_content"]
    ),
}
INCONSISTENT_REPLIES = {
    # References
    "unrelated id listed as a reference": (
        [_record(REF), _record(SECOND, role="detail", shot_type="interior", supported_by=[GHOST])],
        [REF, GHOST],
    ),
    "accepted reference missing from the list": (
        [_record(REF), _record(SECOND)],
        [REF],
    ),
    "duplicate reference id": ([_record(REF)], [REF, REF]),
    "refused photo listed as a reference": (
        [_record(REF), _record(SECOND, **refused("unclear", "poor_image", "retake"))],
        [REF, SECOND],
    ),
    # Roles against decision, shot type and subject count
    "accepted with no role": ([_record(REF), _record(SECOND, role="none")], None),
    "refusal with a role": (
        [_record(REF), _record(SECOND, decision="rejected", role="detail", action="replace")],
        None,
    ),
    "reference that is an interior": ([_record(REF, shot_type="interior")], None),
    "reference with no main vehicle": ([_record(REF, main_vehicle_count=0)], None),
    "reference with competing vehicles": ([_record(REF, main_vehicle_count=2)], None),
    "secondary exterior that is an interior": (
        [_record(REF), _record(SECOND, role="exterior", shot_type="interior", supported_by=[REF])],
        None,
    ),
    "detail that is an exterior": (
        [_record(REF), _record(SECOND, role="detail", shot_type="exterior", supported_by=[REF])],
        None,
    ),
    "detail of a non-vehicle": (
        [
            _record(REF),
            _record(SECOND, role="detail", shot_type="non_vehicle", supported_by=[REF]),
        ],
        None,
    ),
    "accepted with an action": ([_record(REF, action="replace")], None),
    # Support links
    "reference that claims support": (
        [_record(REF), _record(SECOND, supported_by=[REF])],
        None,
    ),
    "dependent with no support": (
        [_record(REF), _record(SECOND, role="detail", shot_type="interior")],
        None,
    ),
    "duplicate support": (
        [
            _record(REF),
            _record(SECOND, role="detail", shot_type="interior", supported_by=[REF, REF]),
        ],
        None,
    ),
    "support from a non-reference": (
        [
            _record(REF),
            _record(SECOND, role="detail", shot_type="interior", supported_by=[REF]),
            _record(THIRD, role="detail", shot_type="interior", supported_by=[SECOND]),
        ],
        None,
    ),
    "self support": (
        [_record(REF), _record(SECOND, role="detail", shot_type="interior", supported_by=[SECOND])],
        None,
    ),
    "refusal that claims support": (
        [
            _record(REF),
            _record(SECOND, **refused("unclear", "poor_image", "retake"), supported_by=[REF]),
        ],
        None,
    ),
    # Plate requirement
    "plate required on a detail": (
        [
            _record(REF),
            _record(
                SECOND,
                role="detail",
                shot_type="interior",
                supported_by=[REF],
                plate_required=True,
            ),
        ],
        None,
    ),
    "plate required on a refusal": (
        [
            _record(REF),
            _record(SECOND, **refused("unclear", "poor_image", "retake"), plate_required=True),
        ],
        None,
    ),
    # Readings
    "readable with no digits": (
        [_record(REF, plate={"visibility": "readable", "digits": None})],
        None,
    ),
    "partial with digits": (
        [_record(REF, plate={"visibility": "partial", "digits": "7654321"})],
        None,
    ),
    "not visible with digits": (
        [_record(REF, plate={"visibility": "not_visible", "digits": PLATE})],
        None,
    ),
    "readable on an interior": (
        [
            _record(REF),
            _record(
                SECOND, role="detail", shot_type="interior", supported_by=[REF], plate=READABLE
            ),
        ],
        None,
    ),
    "readable on a refused screenshot": (
        [
            _record(REF),
            _record(
                SECOND,
                **refused("rejected", "screenshot_or_document", "replace"),
                plate=READABLE,
            ),
        ],
        None,
    ),
    "readable with competing vehicles": (
        [
            _record(REF),
            _record(
                SECOND,
                **refused("unclear", "multiple_vehicles", "retake", shot_type="exterior"),
                main_vehicle_count=2,
                plate=READABLE,
            ),
        ],
        None,
    ),
}


@pytest.mark.parametrize("case", sorted(INCONSISTENT_REPLIES))
def test_an_inconsistent_reply_is_refused(case: str) -> None:
    records, reference_ids = INCONSISTENT_REPLIES[case]
    reply = _reply(records, reference_ids)
    sent = [uuid.UUID(r["photo_id"]) for r in records]
    assert reply_is_consistent(reply, REVISION, sent) is False


@pytest.mark.parametrize("case", sorted(CONTRADICTORY_ACCEPTED))
def test_an_accepted_record_that_contradicts_its_fields_or_reasons_is_refused(case: str) -> None:
    records = CONTRADICTORY_ACCEPTED[case]
    reply = _reply(records)
    sent = [uuid.UUID(r["photo_id"]) for r in records]
    assert reply_is_consistent(reply, REVISION, sent) is False


@pytest.mark.parametrize("role", ACCEPTED_ROLES)
def test_accepted_records_keep_advisory_reasons_and_unknown_or_hidden_fields(role: str) -> None:
    unsure = {"make": "unknown", "model": "not_visible", "paint": "unknown"}
    for spec in (
        {"reasons": []},
        {"reasons": ["colour_change_review"]},
        {"reasons": list(ADVISORY_REASONS)},
        {"fields": unsure},
        {"fields": {"make": "not_visible", "model": "unknown", "paint": "not_visible"}},
    ):
        records = _accepted_records(role, **spec)
        reply = _reply(records)
        sent = [uuid.UUID(r["photo_id"]) for r in records]
        assert reply_is_consistent(reply, REVISION, sent) is True, spec


def test_refusals_may_report_conflicts_and_any_reason() -> None:
    records = [
        _record(REF),
        _record(
            SECOND,
            **refused("rejected", "make_conflict", "replace", shot_type="exterior"),
            fields={"make": "conflict", "model": "conflict", "paint": "conflict"},
        ),
        _record(THIRD, **refused("rejected", "non_vehicle_content", "replace")),
        _record(GHOST, **refused("unclear", "colour_change_review", "retake")),
    ]
    reply = _reply(records)
    assert reply_is_consistent(reply, REVISION, [REF, SECOND, THIRD, GHOST]) is True


def test_consistent_replies_still_pass_including_the_j1_example() -> None:
    example = json.loads(EXAMPLE.read_text("utf-8"))
    reply = GalleryReviewOut.model_validate(example["response"])
    sent = [photo.photo_id for photo in reply.photos]
    assert reply_is_consistent(reply, reply.review_revision, sent) is True

    secondary_records = [
        _record(THIRD, role="detail", shot_type="vehicle_detail", supported_by=[REF, SECOND]),
        _record(SECOND, plate={"visibility": "partial", "digits": None}),
        _record(REF, plate=READABLE),
        _record(
            GHOST,
            role="exterior",
            shot_type="exterior",
            supported_by=[SECOND],
            plate={"visibility": "readable", "digits": "7654321"},
        ),
    ]
    plate_bound = [
        _record(REF, plate_required=True, reasons=["plate_check_required"]),
        _record(
            SECOND,
            role="exterior",
            supported_by=[REF],
            plate_required=True,
            plate=READABLE,
            reasons=["plate_check_required"],
        ),
    ]
    refusals = [
        _record(REF),
        _record(SECOND, **refused("rejected", "make_conflict", "replace", shot_type="exterior")),
        _record(THIRD, **refused("needs_reference", "reference_required", "add_reference")),
        _record(GHOST, **refused("unclear", "image_unreadable", "replace"), main_vehicle_count=0),
    ]
    for records in (secondary_records, plate_bound, refusals, list(reversed(refusals))):
        reply = _reply(records)
        sent = [uuid.UUID(r["photo_id"]) for r in records]
        assert reply_is_consistent(reply, REVISION, list(reversed(sent))) is True, records


def test_listing_side_veto_and_holds_are_unchanged_on_a_consistent_reply() -> None:
    reply = _reply(
        [
            _record(REF, plate={"visibility": "readable", "digits": "7654321"}),
            _record(SECOND, plate_required=True, plate={"visibility": "partial", "digits": None}),
            _record(THIRD, plate=READABLE),
            _record(GHOST, role="detail", shot_type="interior", supported_by=[REF]),
        ]
    )
    assert reply_is_consistent(reply, REVISION, [REF, SECOND, THIRD, GHOST])
    decisions = decide_photos(reply, PLATE)
    assert {pid: d.status for pid, d in decisions.items()} == {
        REF: "rejected",
        SECOND: "unclear",
        THIRD: "accepted",
        GHOST: "needs_reference",
    }
    assert decisions[REF].reasons == ("plate_conflict",)
    assert decisions[SECOND].reasons == ("plate_check_required",)


# ---------- through the service ----------


def test_a_detail_borrowing_an_unrelated_listed_reference_fails_the_review(
    client, add_vehicle, reviewer, db
):
    listing_id = _draft(client, add_vehicle)
    a, b = _photos(client, listing_id, 2)
    ghost = str(uuid.uuid4())
    reviewer.decisions = {b: accepted_detail(ghost)}
    reviewer.paint = {**USABLE_PAINT, "photo_indices": [1]}
    reviewer.edit = lambda reply: reply["reference_ids"].append(ghost)
    response = run_review(client, listing_id)
    assert response.status_code == 200, response.text
    assert response.json()["ready"] is False
    _assert_failed_review(client, db, listing_id, [a, b])
    assert len(reviewer.calls) == 1


@pytest.mark.parametrize(
    "plate",
    [
        {"visibility": "readable", "digits": None},
        {"visibility": "partial", "digits": "7654321"},
        {"visibility": "partial", "digits": PLATE},
    ],
    ids=["readable-without-digits", "partial-mismatching-digits", "partial-matching-digits"],
)
def test_an_inconsistent_plate_reading_fails_the_review(client, add_vehicle, reviewer, db, plate):
    listing_id = _draft(client, add_vehicle)
    (only,) = _photos(client, listing_id, 1)
    reviewer.decisions = {only: accepted_reference(plate=plate)}
    reviewer.paint = USABLE_PAINT
    assert run_review(client, listing_id).status_code == 200
    _assert_failed_review(client, db, listing_id, [only])


def _contradict_first_record(field_name: str | None):
    """The scripted edit that keeps the first record accepted while its own fields or
    reasons disqualify it: a make conflict, or a non-vehicle reason."""

    def edit(reply: dict[str, Any]) -> None:
        first = reply["photos"][0]
        if field_name is None:
            first["reasons"] = ["non_vehicle_content"]
        else:
            first["fields"] = {**first["fields"], field_name: "conflict"}

    return edit


@pytest.mark.parametrize("field_name", ["make", None], ids=["make-conflict", "non-vehicle-reason"])
def test_a_contradictory_accepted_record_fails_the_review_and_recovers(
    client, add_vehicle, reviewer, db, field_name
):
    listing_id = _draft(client, add_vehicle)
    a, b = _photos(client, listing_id, 2)
    reviewer.decisions = {b: accepted_detail(a)}
    reviewer.paint = USABLE_PAINT
    reviewer.edit = _contradict_first_record(field_name)
    response = run_review(client, listing_id)
    assert response.status_code == 200, response.text
    assert response.json()["ready"] is False
    _assert_failed_review(client, db, listing_id, [a, b])

    reviewer.edit = None
    retried = retry(client, listing_id, gallery(client, listing_id)["revision"])
    assert retried.status_code == 200, retried.text
    review = _reviewed(client, listing_id)
    assert statuses(review) == {a: "accepted", b: "accepted"} and review["ready"] is True
    db.expire_all()
    assert db.get(GalleryReview, uuid.UUID(listing_id)).paint_review is not None
    assert client.post(f"/api/v1/listings/{listing_id}/submit").status_code == 202


def test_a_failed_review_recovers_on_retry_with_a_consistent_reply(
    client, add_vehicle, reviewer, db
):
    listing_id = _draft(client, add_vehicle)
    a, b = _photos(client, listing_id, 2)
    reviewer.decisions = {b: accepted_detail(a)}
    reviewer.decisions[a] = accepted_reference(plate={"visibility": "readable", "digits": None})
    first = _reviewed(client, listing_id)
    _assert_failed_review(client, db, listing_id, [a, b])

    reviewer.decisions[a] = accepted_reference(plate={"visibility": "readable", "digits": PLATE})
    retried = retry(client, listing_id, first["revision"])
    assert retried.status_code == 200, retried.text
    review = _reviewed(client, listing_id)
    assert statuses(review) == {a: "accepted", b: "accepted"} and review["ready"] is True
    assert client.post(f"/api/v1/listings/{listing_id}/submit").status_code == 202


def test_legitimate_secondary_photos_and_hidden_readings_go_public(
    client, add_vehicle, reviewer, db, app
):
    listing_id = _draft(client, add_vehicle)
    reference, side, interior, partial_ref = _photos(client, listing_id, 4)
    reviewer.decisions = {
        reference: accepted_reference(plate={"visibility": "readable", "digits": PLATE}),
        side: accepted_reference(
            role="exterior",
            supported_by=[reference],
            plate={"visibility": "partial", "digits": None},
        ),
        interior: accepted_detail(reference, partial_ref),
        partial_ref: accepted_reference(plate={"visibility": "partial", "digits": None}),
    }
    reviewer.paint = {**USABLE_PAINT, "photo_indices": [1]}
    review = _reviewed(client, listing_id)
    assert set(statuses(review).values()) == {"accepted"} and review["ready"] is True
    db.expire_all()
    assert db.get(GalleryReview, uuid.UUID(listing_id)).paint_review is not None

    assert client.post(f"/api/v1/listings/{listing_id}/submit").status_code == 202
    assert run_review(client, listing_id).json()["ready"] is True
    assert transition(client, listing_id, "live").status_code == 200
    assert _public_ids(app, listing_id) == [reference, side, interior, partial_ref]


def test_an_inconsistent_reply_on_a_live_edit_keeps_the_public_gallery(
    client, add_vehicle, reviewer, app
):
    listing_id = _draft(client, add_vehicle)
    cover, detail = _photos(client, listing_id, 2)
    reviewer.decisions = {detail: accepted_detail(cover)}
    _reviewed(client, listing_id)
    assert client.post(f"/api/v1/listings/{listing_id}/submit").status_code == 202
    assert run_review(client, listing_id).json()["ready"] is True
    assert transition(client, listing_id, "live").status_code == 200

    (added,) = _photos(client, listing_id, 1, 20)
    ghost = str(uuid.uuid4())
    reviewer.decisions[added] = accepted_detail(ghost)
    reviewer.edit = lambda reply: reply["reference_ids"].append(ghost)
    assert run_review(client, listing_id).status_code == 200
    assert statuses(gallery(client, listing_id))[added] == "unavailable"
    assert _public_ids(app, listing_id) == [cover, detail]
    with TestClient(app) as visitor:
        assert visitor.get(f"/api/v1/listings/{listing_id}/photos/{added}").status_code == 404


@pytest.mark.parametrize("field_name", ["make", None], ids=["make-conflict", "non-vehicle-reason"])
def test_a_contradictory_accepted_record_on_a_live_edit_stages_nothing_public(
    client, add_vehicle, reviewer, app, field_name
):
    listing_id = _draft(client, add_vehicle)
    cover, detail = _photos(client, listing_id, 2)
    reviewer.decisions = {detail: accepted_detail(cover)}
    _reviewed(client, listing_id)
    assert client.post(f"/api/v1/listings/{listing_id}/submit").status_code == 202
    assert run_review(client, listing_id).json()["ready"] is True
    assert transition(client, listing_id, "live").status_code == 200

    (added,) = _photos(client, listing_id, 1, 20)
    reviewer.decisions[added] = accepted_detail(cover)
    reviewer.edit = _contradict_first_record(field_name)
    assert run_review(client, listing_id).status_code == 200
    assert set(statuses(gallery(client, listing_id)).values()) == {"unavailable"}
    assert _public_ids(app, listing_id) == [cover, detail]
    with TestClient(app) as visitor:
        assert visitor.get(f"/api/v1/listings/{listing_id}/photos/{added}").status_code == 404
