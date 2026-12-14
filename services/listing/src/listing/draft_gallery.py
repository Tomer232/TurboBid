"""059G DF-4: a seller draft's gallery and its review before the draft is a listing.

The draft's gallery files are reviewed by the same J1 call and job rules as a listing's
(056 J2). The review identity is the same too: the set of file IDs plus the car evidence,
which for a draft is its registry snapshot with no licence, as for the listing it becomes
while its documents are unread. So a decision for an unchanged set moves to the listing and
needs no second model call, and any change of set or vehicle needs a new review.

A review is announced as `listing.gallery_review_requested` under the draft's ID, which the
listing keeps, so the worker needs nothing new and a delivery that arrives after the
conversion reviews the listing's gallery instead.
"""

from __future__ import annotations

import logging
import uuid
from dataclasses import dataclass
from datetime import datetime

from fastapi import Request
from sqlalchemy import select
from sqlalchemy.orm import Session
from tb_common.errors import ProblemError

from listing.clock import ClockFn
from listing.gallery_decisions import PhotoDecision
from listing.gallery_gate import (
    GalleryState,
    car_review_inputs,
    evidence_revision,
    gate_reply,
    item_decisions,
    owns_job,
    request_review,
    review_needed,
    start_attempt,
    store_result,
)
from listing.gallery_review_contract import (
    GALLERY_REVIEW_VERSION,
    GalleryPhoto,
    GalleryReviewIn,
)
from listing.gallery_review_contract import GalleryReviewOut as J1Reply
from listing.models import (
    DraftFilePurpose,
    GalleryJobState,
    SellerDraft,
    SellerDraftFile,
    SellerDraftGallery,
    SellerDraftState,
)
from listing.schemas import DraftFileOut, GalleryGateOut, GalleryRunIn

log = logging.getLogger("listing.draft_gallery")

GALLERY = DraftFilePurpose.gallery.value
STORED = "stored"


def draft_files(db: Session, draft_id: uuid.UUID) -> list[SellerDraftFile]:
    """Every file of the draft: the gallery in display order, then the evidence."""
    rows = db.scalars(
        select(SellerDraftFile)
        .where(SellerDraftFile.draft_id == draft_id)
        .order_by(SellerDraftFile.position, SellerDraftFile.created_at, SellerDraftFile.id)
    ).all()
    return [f for f in rows if f.purpose == GALLERY] + [f for f in rows if f.purpose != GALLERY]


def attached_purposes(db: Session, draft_ids: list[uuid.UUID]) -> dict[uuid.UUID, frozenset[str]]:
    """The purposes of each draft's files, for the next step of a page of drafts."""
    rows = db.execute(
        select(SellerDraftFile.draft_id, SellerDraftFile.purpose)
        .where(SellerDraftFile.draft_id.in_(draft_ids))
        .distinct()
    ).all()
    found: dict[uuid.UUID, set[str]] = {}
    for draft_id, purpose in rows:
        found.setdefault(draft_id, set()).add(purpose)
    return {draft_id: frozenset(purposes) for draft_id, purposes in found.items()}


def gallery_files(db: Session, draft_id: uuid.UUID) -> list[SellerDraftFile]:
    return [f for f in draft_files(db, draft_id) if f.purpose == GALLERY]


def gallery_row(db: Session, draft_id: uuid.UUID) -> SellerDraftGallery | None:
    return db.get(SellerDraftGallery, draft_id, populate_existing=True)


def draft_gallery_state(
    draft: SellerDraft,
    files: list[SellerDraftFile],
    row: SellerDraftGallery | None,
    now: datetime,
) -> GalleryState:
    ids = [f.id for f in files if f.purpose == GALLERY]
    inputs = car_review_inputs(draft.car, None)
    revision = evidence_revision(ids, inputs)
    return GalleryState(ids, inputs, revision, item_decisions(row, revision, ids, now))


def ensure_gallery_row(db: Session, draft: SellerDraft, now: datetime) -> SellerDraftGallery:
    row = gallery_row(db, draft.id)
    if row is None:
        row = SellerDraftGallery(
            draft_id=draft.id, state=GalleryJobState.idle.value, attempts=0, updated_at=now
        )
        db.add(row)
    return row


def follow_gallery_change(db: Session, draft: SellerDraft, request: Request, now: datetime) -> None:
    """A gallery file was added or removed: queue one review of the new set, after the
    usual settle time so a multi-select is reviewed once. Nothing is queued while the
    review is switched off; the conversion leaves such a set private until it is reviewed."""
    settings = request.app.state.settings
    if not settings.gallery_review_enabled:
        return
    db.flush()
    row = ensure_gallery_row(db, draft, now)
    row.updated_at = now
    state = draft_gallery_state(draft, draft_files(db, draft.id), row, now)
    if not state.ids:
        row.requested_revision, row.state = None, GalleryJobState.idle.value
        return
    request_review(db, draft, row, state.revision, now, settings.gallery_review_settle_ms)


def files_out(
    db: Session, draft: SellerDraft, now: datetime, files: list[SellerDraftFile] | None = None
) -> list[DraftFileOut]:
    """The owner's view of the draft's files. A gallery file carries its review; evidence
    is `stored` until a submitted listing reads it."""
    files = draft_files(db, draft.id) if files is None else files
    state = draft_gallery_state(draft, files, gallery_row(db, draft.id), now)
    decisions = {item.photo_id: item.decision for item in state.items}
    return [file_out(f, decisions.get(f.id)) for f in files]


def file_out(file: SellerDraftFile, decision: PhotoDecision | None = None) -> DraftFileOut:
    common = {
        "id": file.id,
        "purpose": file.purpose,
        "position": file.position,
        "original_filename": file.original_filename,
        "content_type": file.content_type,
        "size_bytes": file.size_bytes,
        "page_count": file.page_count,
        "received_at": file.created_at,
    }
    if decision is None:
        return DraftFileOut(**common, status=STORED, role="none", reasons=[], action="none")
    return DraftFileOut(
        **common,
        status=decision.status,
        role=decision.role,
        reasons=list(decision.reasons),
        action=decision.action,
    )


def reorder_gallery(db: Session, draft: SellerDraft, order: list[uuid.UUID], now: datetime) -> bool:
    """DF-2: the seller's display order for the whole gallery; the first is the cover. The
    order is not part of the review identity, so it never asks for a review. A cover the
    review has already refused is not eligible. True when the order changed."""
    files = gallery_files(db, draft.id)
    if len(order) != len(set(order)) or set(order) != {f.id for f in files}:
        raise ProblemError(
            422,
            "validation_error",
            "gallery_order must list every gallery file exactly once.",
            errors=[{"field": "gallery_order", "message": "not_the_gallery"}],
        )
    if not order or [f.id for f in files] == order:
        return False
    state = draft_gallery_state(draft, files, gallery_row(db, draft.id), now)
    cover = next(item.decision for item in state.items if item.photo_id == order[0])
    if cover.status in ("rejected", "unclear", "needs_reference") or (
        cover.status == "accepted" and cover.role not in ("reference", "exterior")
    ):
        raise ProblemError(
            409,
            "photo_replacement_required",
            "The first photo must be an exterior of this car.",
            extra={"photo_ids": [str(order[0])]},
        )
    by_id = {f.id: f for f in files}
    for position, file_id in enumerate(order, start=1):
        by_id[file_id].position = position
    return True


# ---------- the worker's review of a draft gallery ----------


@dataclass(frozen=True)
class DraftAttempt:
    gallery: GalleryReviewIn
    revision: str
    attempt: int
    started: datetime


def _locked_draft(db: Session, draft_id: uuid.UUID) -> SellerDraft:
    draft = db.scalar(
        select(SellerDraft)
        .where(SellerDraft.id == draft_id)
        .with_for_update()
        .execution_options(populate_existing=True)
    )
    if draft is None:
        raise ProblemError(404, "listing_not_found", "No such listing.")
    return draft


def _gallery_changed() -> ProblemError:
    return ProblemError(409, "gallery_changed", "The gallery changed; read it again.")


def begin_draft_review(
    draft_id: uuid.UUID, body: GalleryRunIn, db: Session, clock: ClockFn, request: Request
) -> GalleryGateOut | DraftAttempt | None:
    """Start one attempt on the draft's current gallery and commit it, or answer at once
    when no call is needed. None: the draft became a listing; review that instead."""
    enabled = request.app.state.settings.gallery_review_enabled
    draft = _locked_draft(db, draft_id)
    now = clock()
    if draft.state == SellerDraftState.converted.value:
        db.rollback()
        return None
    files = draft_files(db, draft.id)
    row = gallery_row(db, draft.id)
    state = draft_gallery_state(draft, files, row, now)
    if body.revision is not None and body.revision != state.revision:
        db.rollback()
        raise _gallery_changed()
    if row is None or not state.ids or not enabled or not review_needed(row, state.revision, now):
        db.rollback()
        return gate_reply(state, enabled)
    by_id = {f.id: f for f in files}
    gallery = GalleryReviewIn(
        version=GALLERY_REVIEW_VERSION,
        review_revision=state.revision,
        bucket=request.app.state.file_store.bucket,
        photos=[
            GalleryPhoto(
                photo_id=file_id,
                key=by_id[file_id].s3_key,
                content_type=by_id[file_id].content_type,
            )
            for file_id in sorted(state.ids)
        ],
        vehicle=state.inputs.vehicle,
        licence=state.inputs.licence,
        registry=state.inputs.registry,
    )
    attempt = start_attempt(row, state.revision, now)
    db.commit()
    return DraftAttempt(gallery, state.revision, attempt, now)


def finish_draft_review(
    draft_id: uuid.UUID,
    begun: DraftAttempt,
    reply: J1Reply | None,
    db: Session,
    clock: ClockFn,
    request: Request,
) -> GalleryGateOut | None:
    """Store the attempt's reply on the draft if it still owns the job. None: the draft
    became a listing during the call, and the listing now owns the job."""
    draft = _locked_draft(db, draft_id)
    finished = clock()
    if draft.state == SellerDraftState.converted.value:
        db.rollback()
        return None
    files = draft_files(db, draft.id)
    row = gallery_row(db, draft.id)
    latest = draft_gallery_state(draft, files, row, finished)
    if latest.revision != begun.revision:
        db.rollback()
        log.info("late draft gallery review discarded", extra={"draft_id": str(draft_id)})
        raise _gallery_changed()
    enabled = request.app.state.settings.gallery_review_enabled
    if row is None or not owns_job(row, begun.revision, begun.attempt):
        db.rollback()
        log.info("superseded draft gallery review discarded", extra={"draft_id": str(draft_id)})
        return gate_reply(latest, enabled)
    if not enabled:
        row.state = GalleryJobState.failed.value
    else:
        store_result(row, latest, draft.plate, reply)
    row.updated_at = finished
    latest = draft_gallery_state(draft, files, row, finished)
    db.commit()
    log.info(
        "draft gallery reviewed",
        extra={"draft_id": str(draft_id), "photos": len(latest.ids), "outcome": row.state},
    )
    return gate_reply(latest, enabled)
