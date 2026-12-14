"""056 J2 routes: the worker's review run, and the seller's retry and reorder.

A review run reads the gallery under the listing lock, marks the revision `reviewing` and
commits, calls J1 with no lock held, then locks again and stores the decisions only if the
gallery is still that revision. A late or duplicate result changes nothing.
"""

from __future__ import annotations

import logging
import uuid
from datetime import datetime

from fastapi import APIRouter, Request
from sqlalchemy.orm import Session
from tb_common.errors import ProblemError
from tb_common.openapi import errors

from listing.agent_client import AgentUnavailable
from listing.auth import DB, CurrentUser
from listing.check_attempts import CheckAttempt, require_current_attempt
from listing.clock import Clock
from listing.gallery_decisions import decide_photos, reply_is_consistent, reusable_paint
from listing.gallery_gate import (
    GALLERY_EDITABLE,
    RETRY_AFTER,
    REVIEW_LEASE,
    GalleryState,
    current_row,
    gallery_state,
    owner_view,
    paint_inputs,
    promote,
    request_review,
    review_request,
    start_proposal,
)
from listing.gallery_review_contract import GalleryReviewOut as J1Reply
from listing.listings import load_for_update, owned_for_update
from listing.models import GalleryJobState, GalleryReview, Listing, ListingStatus
from listing.schemas import (
    GalleryGateOut,
    GalleryOrderIn,
    GalleryRetryIn,
    GalleryReviewOut,
    GalleryRunIn,
)

router = APIRouter(tags=["photos"])
internal_router = APIRouter(tags=["internal"])

log = logging.getLogger("listing.gallery_routes")

PHOTOS_PATH = "/listings/{listing_id}/photos"
CHECKING = ListingStatus.checking.value


def _gate_out(state: GalleryState, enabled: bool) -> GalleryGateOut:
    block = state.block
    code = block[0] if block else None
    if code is not None and not enabled:
        code = "photo_review_unavailable"
    return GalleryGateOut(
        revision=state.revision, ready=block is None, code=code, photo_ids=block[1] if block else []
    )


def _gallery_changed() -> ProblemError:
    return ProblemError(409, "gallery_changed", "The gallery changed; read it again.")


def _not_editable(listing: Listing) -> ProblemError:
    return ProblemError(
        409, "listing_not_editable", f"A listing in {listing.status} cannot change its gallery."
    )


def _delete_objects(request: Request, keys: list[str]) -> None:
    """After the commit: a failure leaves an orphan object, never a row without its file."""
    for key in keys:
        request.app.state.file_store.delete_or_log(key)


def _review_needed(row: GalleryReview, revision: str, now: datetime) -> bool:
    """False when this revision is decided, owned by a running review, or failed so
    recently that a redelivery must not call the model again."""
    if row.decided_revision == revision:
        return False
    if row.requested_revision != revision or row.attempted_at is None:
        return True
    if row.state == GalleryJobState.reviewing.value:
        return now - row.attempted_at >= REVIEW_LEASE
    if row.state == GalleryJobState.failed.value:
        return now - row.attempted_at >= RETRY_AFTER
    return True


def _store_result(
    db: Session, listing: Listing, row: GalleryReview, state: GalleryState, reply: J1Reply | None
) -> bool:
    """Decisions for exactly `state.revision`; False when the reply is not usable."""
    sent = sorted(state.ids)
    if reply is None or not reply_is_consistent(reply, state.revision, sent):
        row.state = GalleryJobState.failed.value
        return False
    decisions = decide_photos(reply, listing.plate)
    paint = reusable_paint(reply, sent, decisions)
    row.decisions = {str(photo_id): d.as_json() for photo_id, d in decisions.items()}
    row.decided_revision = state.revision
    row.state = GalleryJobState.decided.value
    row.paint_inputs = paint_inputs(state.ids, state.inputs) if paint else None
    row.paint_review = paint.model_dump(mode="json") if paint else None
    return True


@internal_router.post(
    "/listings/{listing_id}/gallery-review",
    response_model=GalleryGateOut,
    responses=errors(
        (404, "listing_not_found"),
        (409, "gallery_changed"),
        (409, "listing_not_editable"),
        (409, "stale_check"),
    ),
)
def run_gallery_review(
    listing_id: uuid.UUID,
    body: GalleryRunIn,
    db: DB,
    clock: Clock,
    request: Request,
    check_attempt: CheckAttempt = None,
) -> GalleryGateOut:
    """One review of the current gallery, for a `listing.gallery_review_requested` delivery
    (its revision) or a listing check (null). Repeats and late results make no extra call."""
    settings = request.app.state.settings
    enabled = settings.gallery_review_enabled
    now = clock()
    listing = load_for_update(db, listing_id)
    if check_attempt is not None:
        require_current_attempt(listing, check_attempt)
    row = current_row(db, listing.id)
    if row is None and not enabled:
        db.rollback()
        return GalleryGateOut(revision=None, ready=True, code=None, photo_ids=[])
    if listing.status not in (*GALLERY_EDITABLE, CHECKING):
        raise _not_editable(listing)
    if row is None:
        row = start_proposal(db, listing, now)
    state = gallery_state(db, listing, row, now)
    if body.revision is not None and body.revision != state.revision:
        raise _gallery_changed()
    if not state.ids or not enabled or not _review_needed(row, state.revision, now):
        keys = promote(db, listing, row, now) if enabled and state.block is None else []
        db.commit()
        _delete_objects(request, keys)
        return _gate_out(state, enabled)
    gallery = review_request(db, listing, state, request.app.state.file_store.bucket)
    row.requested_revision, row.state = state.revision, GalleryJobState.reviewing.value
    row.attempted_at, row.attempts = now, row.attempts + 1
    db.commit()

    try:
        reply: J1Reply | None = request.app.state.agent_client.review_gallery(gallery)
    except AgentUnavailable:
        reply = None
    finished = clock()

    listing = load_for_update(db, listing_id)
    row = current_row(db, listing.id)
    latest = gallery_state(db, listing, row, finished)
    if latest.revision != state.revision:
        db.rollback()
        log.info("late gallery review discarded", extra={"listing_id": str(listing_id)})
        raise _gallery_changed()
    if listing.status not in (*GALLERY_EDITABLE, CHECKING):
        db.rollback()
        raise _not_editable(listing)
    keys: list[str] = []
    if _store_result(db, listing, row, state, reply):
        latest = gallery_state(db, listing, row, finished)
        if latest.block is None:
            keys = promote(db, listing, row, finished)
    db.commit()
    _delete_objects(request, keys)
    log.info(
        "gallery reviewed",
        extra={
            "listing_id": str(listing_id),
            "photos": len(state.ids),
            "outcome": row.state,
            "seconds": round((finished - now).total_seconds(), 3),
        },
    )
    return _gate_out(latest, enabled)


def _owned_gallery(db: Session, listing_id: uuid.UUID, user, request: Request) -> Listing:
    if not request.app.state.settings.gallery_review_enabled:
        raise ProblemError(409, "photo_review_unavailable", "Photo review is switched off.")
    listing = owned_for_update(db, listing_id, user)
    if listing.status not in GALLERY_EDITABLE:
        raise _not_editable(listing)
    return listing


@router.post(
    PHOTOS_PATH + "/review-retry",
    response_model=GalleryReviewOut,
    responses=errors(
        (401, "not_authenticated"),
        (403, "not_owner"),
        (404, "listing_not_found"),
        (409, "gallery_changed"),
        (409, "listing_not_editable"),
        (409, "photo_review_unavailable"),
    ),
)
def retry_gallery_review(
    listing_id: uuid.UUID,
    body: GalleryRetryIn,
    user: CurrentUser,
    db: DB,
    clock: Clock,
    request: Request,
) -> GalleryReviewOut:
    """Ask again for the review of this revision. Idempotent: an outstanding or finished
    review of the same revision is answered as it is, with no second job."""
    listing = _owned_gallery(db, listing_id, user, request)
    now = clock()
    row = start_proposal(db, listing, now)
    state = gallery_state(db, listing, row, now)
    if body.revision != state.revision:
        raise _gallery_changed()
    if state.ids:
        request_review(db, listing, row, state.revision, now, 0)
    db.commit()
    return owner_view(db, listing, now)


@router.put(
    PHOTOS_PATH + "/order",
    response_model=GalleryReviewOut,
    responses=errors(
        (401, "not_authenticated"),
        (403, "not_owner"),
        (404, "listing_not_found"),
        (409, "gallery_changed"),
        (409, "listing_not_editable"),
        (409, "photo_review_unavailable"),
        (409, "photo_review_pending"),
        (409, "photo_reference_required"),
        (409, "photo_replacement_required"),
        (422, "validation_error"),
    ),
)
def reorder_gallery(
    listing_id: uuid.UUID,
    body: GalleryOrderIn,
    user: CurrentUser,
    db: DB,
    clock: Clock,
    request: Request,
) -> GalleryReviewOut:
    """Set the display order of the whole proposed gallery. The order is versioned apart
    from the evidence: it never changes an image or asks for a review. An accepted gallery
    takes the new order at once, publicly too for a live listing."""
    listing = _owned_gallery(db, listing_id, user, request)
    now = clock()
    row = start_proposal(db, listing, now)
    state = gallery_state(db, listing, row, now)
    if body.revision != state.revision or body.order_revision != row.order_revision:
        raise _gallery_changed()
    if len(body.photo_ids) != len(set(body.photo_ids)) or set(body.photo_ids) != set(state.ids):
        raise ProblemError(
            422,
            "validation_error",
            "photo_ids must list every proposed photo exactly once.",
            errors=[{"field": "photo_ids", "message": "not_the_proposed_set"}],
        )
    decisions = {item.photo_id: item.decision for item in state.items}
    cover = decisions[body.photo_ids[0]]
    if cover.status != "accepted" or cover.role not in ("reference", "exterior"):
        code = {
            "queued": "photo_review_pending",
            "reviewing": "photo_review_pending",
            "unavailable": "photo_review_unavailable",
            "needs_reference": "photo_reference_required",
        }.get(cover.status, "photo_replacement_required")
        raise ProblemError(
            409,
            code,
            "The first photo must be an accepted exterior.",
            extra={"photo_ids": [str(body.photo_ids[0])]},
        )
    row.photo_ids = list(body.photo_ids)
    row.order_revision += 1
    row.updated_at = now
    keys: list[str] = []
    if gallery_state(db, listing, row, now).block is None:
        keys = promote(db, listing, row, now)
    db.commit()
    _delete_objects(request, keys)
    return owner_view(db, listing, now)
