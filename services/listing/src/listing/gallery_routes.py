"""056 J2 routes: the worker's review run, and the seller's retry and reorder.

A review run reads the gallery under the listing lock, marks the revision `reviewing` as a
numbered attempt and commits, calls J1 with no lock held, then locks again and stores the
decisions only if the gallery is still that revision and the attempt still owns the job. A
late, duplicate or superseded result changes nothing.
"""

from __future__ import annotations

import logging
import uuid
from datetime import datetime

from fastapi import APIRouter, Request, Response
from sqlalchemy.orm import Session
from tb_common.errors import ProblemError
from tb_common.openapi import errors

from listing.agent_client import AgentUnavailable
from listing.auth import DB, CurrentUser
from listing.check_attempts import CheckAttempt, require_current_attempt
from listing.clock import Clock, ClockFn
from listing.draft_gallery import begin_draft_review, finish_draft_review
from listing.gallery_gate import (
    current_row,
    gallery_open,
    gallery_state,
    gate_reply,
    owner_view,
    owns_job,
    promote,
    publish_decision,
    request_review,
    review_needed,
    review_request,
    start_attempt,
    start_proposal,
    store_result,
)
from listing.gallery_review_contract import GalleryReviewIn
from listing.gallery_review_contract import GalleryReviewOut as J1Reply
from listing.listings import load_for_update, owned_for_update
from listing.models import GalleryJobState, Listing, ListingStatus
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
# Owner responses carry the private review: never kept by a browser or a proxy.
OWNER_CACHE = "private, no-store"


def _open_for_review(listing: Listing, now: datetime) -> bool:
    return listing.status == CHECKING or gallery_open(listing, now)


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
    (its revision) or a listing check (null). Repeats and late results make no extra call.
    059G: an ID with no listing yet is a seller draft's, reviewed before it becomes one."""
    if check_attempt is None and db.get(Listing, listing_id) is None:
        return _review_draft(listing_id, body, db, clock, request)
    enabled = request.app.state.settings.gallery_review_enabled
    listing = load_for_update(db, listing_id)
    now = clock()  # after the lock: waiting for it can take the auction past its end
    require_current_attempt(listing, check_attempt)
    row = current_row(db, listing.id)
    if row is None and not enabled:
        db.rollback()
        return GalleryGateOut(revision=None, ready=True, code=None, photo_ids=[])
    if not _open_for_review(listing, now):
        raise _not_editable(listing)
    if row is None:
        row = start_proposal(db, listing, now)
    state = gallery_state(db, listing, row, now)
    if body.revision is not None and body.revision != state.revision:
        raise _gallery_changed()
    if not state.ids or not enabled or not review_needed(row, state.revision, now):
        keys = promote(db, listing, row, now) if enabled and state.block is None else []
        db.commit()
        _delete_objects(request, keys)
        return gate_reply(state, enabled)
    gallery = review_request(db, listing, state, request.app.state.file_store.bucket)
    attempt = start_attempt(row, state.revision, now)
    db.commit()
    reply = _ask_reviewer(request, gallery)
    return finish_listing_review(
        listing_id, state.revision, attempt, reply, now, db, clock, request, check_attempt
    )


def _ask_reviewer(request: Request, gallery: GalleryReviewIn) -> J1Reply | None:
    """J1's reply, or None for an outage. Called with no lock held."""
    try:
        return request.app.state.agent_client.review_gallery(gallery)
    except AgentUnavailable:
        return None


def _review_draft(
    draft_id: uuid.UUID, body: GalleryRunIn, db: Session, clock: ClockFn, request: Request
) -> GalleryGateOut:
    """059G DF-4: a draft's gallery is reviewed while the seller carries on. A draft that
    becomes a listing during the call hands the attempt over: the listing stores it."""
    begun = begin_draft_review(draft_id, body, db, clock, request)
    if begun is None:  # converted since the listing was looked up
        return run_gallery_review(draft_id, body, db, clock, request)
    if isinstance(begun, GalleryGateOut):
        return begun
    reply = _ask_reviewer(request, begun.gallery)
    done = finish_draft_review(draft_id, begun, reply, db, clock, request)
    if done is not None:
        return done
    return finish_listing_review(
        draft_id, begun.revision, begun.attempt, reply, begun.started, db, clock, request
    )


def finish_listing_review(
    listing_id: uuid.UUID,
    revision: str,
    attempt: int,
    reply: J1Reply | None,
    started: datetime,
    db: Session,
    clock: ClockFn,
    request: Request,
    check_attempt: int | None = None,
) -> GalleryGateOut:
    """Store an attempt's reply if the gallery is still `revision` and the attempt still
    owns the job. 059G: an attempt a draft started finishes here once the draft is a listing,
    since the conversion carries the job over, so its result has exactly one destination."""
    listing = load_for_update(db, listing_id)
    finished = clock()
    require_current_attempt(listing, check_attempt)
    row = current_row(db, listing.id)
    latest = gallery_state(db, listing, row, finished)
    if latest.revision != revision:
        db.rollback()
        log.info("late gallery review discarded", extra={"listing_id": str(listing_id)})
        raise _gallery_changed()
    if row is None or not owns_job(row, revision, attempt):
        db.rollback()
        log.info("superseded gallery review discarded", extra={"listing_id": str(listing_id)})
        return gate_reply(latest, request.app.state.settings.gallery_review_enabled)
    if not _open_for_review(listing, finished):
        db.rollback()
        raise _not_editable(listing)
    enabled = request.app.state.settings.gallery_review_enabled
    keys: list[str] = []
    stored = False
    if not enabled:
        # Switched off during the call: nothing is applied, and the seller can retry later.
        row.state = GalleryJobState.failed.value
    else:
        stored = store_result(row, latest, listing.plate, reply)
    # The reply reports what this attempt committed: a failure reads as unavailable at once.
    latest = gallery_state(db, listing, row, finished)
    if stored:
        keys = publish_decision(db, listing, row, latest.block is None, finished)
    db.commit()
    _delete_objects(request, keys)
    log.info(
        "gallery reviewed",
        extra={
            "listing_id": str(listing_id),
            "photos": len(latest.ids),
            "outcome": row.state,
            "seconds": round((finished - started).total_seconds(), 3),
        },
    )
    return gate_reply(latest, enabled)


def _owned_gallery(
    db: Session, listing_id: uuid.UUID, user, request: Request, clock: ClockFn
) -> tuple[Listing, datetime]:
    """The seller's listing, locked, and the time read after the lock."""
    if not request.app.state.settings.gallery_review_enabled:
        raise ProblemError(409, "photo_review_unavailable", "Photo review is switched off.")
    listing = owned_for_update(db, listing_id, user)
    now = clock()
    if not gallery_open(listing, now):
        raise _not_editable(listing)
    return listing, now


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
    response: Response,
) -> GalleryReviewOut:
    """Ask again for the review of this revision. Idempotent: an outstanding or finished
    review of the same revision is answered as it is, with no second job."""
    # A review nobody will finish (`job_lost`) is queued again by `request_review`, once.
    response.headers["Cache-Control"] = OWNER_CACHE
    listing, now = _owned_gallery(db, listing_id, user, request, clock)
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
    response: Response,
) -> GalleryReviewOut:
    """Set the display order of the whole proposed gallery. The order is versioned apart
    from the evidence: it never changes an image or asks for a review. An accepted gallery
    takes the new order at once, publicly too for a live listing."""
    response.headers["Cache-Control"] = OWNER_CACHE
    listing, now = _owned_gallery(db, listing_id, user, request, clock)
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
