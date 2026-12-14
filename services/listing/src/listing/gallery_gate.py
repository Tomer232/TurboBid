"""056 J2: the seller's proposed gallery, its revision-bound review and the accepted set.

`photos` holds only the accepted gallery: public once the listing is live, and the only
table any reader before 0039 knows. Every new upload waits in `staged_photos`, readable by
its seller alone, until a review accepts the complete proposed set; promotion then moves
it into `photos` with the same ID and object, in one transaction.

The review identity (`revision`) is the set of photo IDs plus the exact vehicle evidence
sent to J1, so a reorder never changes it and one model call serves each distinct set.
"""

from __future__ import annotations

import hashlib
import json
import re
import uuid
from dataclasses import dataclass
from datetime import datetime, timedelta
from typing import Any

from sqlalchemy import select, update
from sqlalchemy.orm import Session
from tb_common.colour_review import MAX_COLOUR_LABEL
from tb_common.request_id import get_request_id

from listing.auction_rules import accepts_bids
from listing.badge_rules import canonical_paint
from listing.colour_checks import load_colour_evidence
from listing.events import add_event, announce_photo_change
from listing.gallery import photo_url
from listing.gallery_decisions import (
    GalleryItem,
    PhotoDecision,
    blocking,
    decide_photos,
    reply_is_consistent,
    reusable_paint,
)
from listing.gallery_review_contract import (
    GALLERY_REVIEW_VERSION,
    ExpectedVehicle,
    GalleryPhoto,
    GalleryReviewIn,
)
from listing.gallery_review_contract import GalleryReviewOut as J1Reply
from listing.models import (
    GalleryJobState,
    GalleryReview,
    Listing,
    ListingStatus,
    Photo,
    SellerDraft,
    SellerDraftGallery,
    StagedPhoto,
)
from listing.registry_makes import MAKE_EN
from listing.schemas import GalleryGateOut, GalleryReviewItem, GalleryReviewOut
from listing.settings import Settings

REVIEW_REQUESTED = "listing.gallery_review_requested"
# Bump when the inputs that define a review change, so old decisions stop matching.
REVISION_SCHEME = "056j2.1"
# A delivery that finds a review started this recently leaves it to its owner. After it,
# the review counts as lost: a new attempt may start, and the old one can no longer write.
REVIEW_LEASE = timedelta(seconds=60)
# A queued review that no delivery started this long after it was due is lost too.
QUEUE_LEASE = timedelta(minutes=5)
# Spec 029's cooldown: an automatic redelivery does not call the model again sooner.
RETRY_AFTER = timedelta(minutes=5)

PUBLIC_STATUSES = {ListingStatus.live.value, ListingStatus.closed.value}
GALLERY_EDITABLE = {
    ListingStatus.draft.value,
    ListingStatus.check_failed.value,
    ListingStatus.live.value,
}
UNAVAILABLE = PhotoDecision(status="unavailable", role="none", reasons=(), action="retry")


@dataclass(frozen=True)
class ReviewInputs:
    """Exactly what J1 receives about the car, besides the photos."""

    vehicle: ExpectedVehicle
    licence: str | None
    registry: str | None


def gallery_open(listing: Listing, now: datetime) -> bool:
    """A live auction takes gallery changes only before its end, whether or not the close
    job has run yet."""
    if listing.status == ListingStatus.live.value:
        return accepts_bids(listing, now)
    return listing.status in GALLERY_EDITABLE


def gate_applies(settings: Settings, row: GalleryReview | None) -> bool:
    """The gate holds when it is on, and for any listing it has already started on."""
    return settings.gallery_review_enabled or row is not None


def current_row(db: Session, listing_id: uuid.UUID) -> GalleryReview | None:
    return db.get(GalleryReview, listing_id, populate_existing=True)


def accepted_photos(db: Session, listing_id: uuid.UUID) -> list[Photo]:
    return list(
        db.scalars(select(Photo).where(Photo.listing_id == listing_id).order_by(Photo.position))
    )


def staged_photos(db: Session, listing_id: uuid.UUID) -> list[StagedPhoto]:
    return list(db.scalars(select(StagedPhoto).where(StagedPhoto.listing_id == listing_id)))


def proposal_ids(db: Session, listing: Listing, row: GalleryReview | None) -> list[uuid.UUID]:
    """The proposed gallery in display order. A published gallery with no row is legacy and
    proposes nothing; an unpublished one proposes its photos as they are."""
    if row is not None:
        return list(row.photo_ids)
    if listing.status in PUBLIC_STATUSES:
        return []
    return [photo.id for photo in accepted_photos(db, listing.id)]


def _label(value: Any) -> str | None:
    return value if isinstance(value, str) and 0 < len(value.strip()) <= MAX_COLOUR_LABEL else None


def _canonical_name(value: Any) -> str | None:
    """ "Mercedes-Benz" is "mercedes-benz" and "Q3 Sportback" is "q3 sportback"."""
    if not isinstance(value, str):
        return None
    words = re.sub(r"[^a-z0-9 \-]+", " ", value.lower()).split()
    name = " ".join(words)[:40].strip(" -")
    return name if name and name[0].isalnum() else None


def review_inputs(db: Session, listing: Listing, now: datetime) -> ReviewInputs:
    """Registry facts from the listing's car snapshot; the licence colour only from an
    accepted licence (028), and null when absent, unread or not one recognised colour."""
    evidence, _ = load_colour_evidence(db, listing.id, now.date(), photo_ids=())
    return car_review_inputs(listing.car or {}, evidence.licence)


def car_review_inputs(car: dict[str, Any], licence_label: Any) -> ReviewInputs:
    """The inputs for a car snapshot and a licence colour. 059G: a seller draft has no read
    licence, so its inputs equal those of the listing it becomes, with its documents unread."""
    registry = _label(car.get("colour_he"))
    licence = _label(licence_label)
    flags = car.get("change_flags") or {}
    year = car.get("year")
    vehicle = ExpectedVehicle(
        make=_canonical_name(car.get("make_en") or MAKE_EN.get(str(car.get("make_code")))),
        model_family=_canonical_name(car.get("commercial_name")),
        year=year if isinstance(year, int) and 1900 <= year <= 2100 else None,
        paint=canonical_paint(registry) if registry else None,
        official_colour_change=flags.get("colour_changed"),
        licence_paint=canonical_paint(licence) if licence else None,
    )
    return ReviewInputs(vehicle=vehicle, licence=licence, registry=registry)


def evidence_revision(photo_ids: list[uuid.UUID], inputs: ReviewInputs) -> str:
    material = {
        "scheme": REVISION_SCHEME,
        "photo_ids": sorted(str(photo_id) for photo_id in photo_ids),
        "vehicle": inputs.vehicle.model_dump(mode="json"),
        "licence": inputs.licence,
        "registry": inputs.registry,
    }
    encoded = json.dumps(material, sort_keys=True, ensure_ascii=False).encode("utf-8")
    return hashlib.sha256(encoded).hexdigest()[:32]


def paint_inputs(photo_ids: list[uuid.UUID], inputs: ReviewInputs) -> dict[str, Any]:
    """The part of the colour check's evidence key (spec 029) a gallery review answers."""
    return {
        "photo_ids": sorted(str(photo_id) for photo_id in photo_ids),
        "licence": inputs.licence,
        "registry": inputs.registry,
    }


def job_lost(row: GalleryReview | SellerDraftGallery, now: datetime) -> bool:
    """A queued review no delivery started in time, or a running one past its lease: nobody
    will finish it, so the seller may retry."""
    if row.state == GalleryJobState.queued.value:
        return row.not_before is not None and now - row.not_before >= QUEUE_LEASE
    if row.state == GalleryJobState.reviewing.value:
        return row.attempted_at is None or now - row.attempted_at >= REVIEW_LEASE
    return False


def job_running(row: GalleryReview | SellerDraftGallery, revision: str, now: datetime) -> bool:
    """A queued or running review of `revision` that is still expected to finish."""
    return (
        row.requested_revision == revision
        and row.state in (GalleryJobState.queued.value, GalleryJobState.reviewing.value)
        and not job_lost(row, now)
    )


def item_decisions(
    row: GalleryReview | SellerDraftGallery | None,
    revision: str,
    ids: list[uuid.UUID],
    now: datetime,
) -> list[GalleryItem]:
    """Decisions count only for the revision they were made on."""
    decided = row is not None and row.decided_revision == revision and row.decisions is not None
    job = row.state if row is not None and job_running(row, revision, now) else None
    items = []
    for photo_id in ids:
        if decided and str(photo_id) in row.decisions:
            stored = row.decisions[str(photo_id)]
            decision = PhotoDecision(
                status=stored["status"],
                role=stored["role"],
                reasons=tuple(stored["reasons"]),
                action=stored["action"],
            )
        elif job is not None:
            decision = PhotoDecision(status=job, role="none", reasons=(), action="none")
        else:
            decision = UNAVAILABLE
        items.append(GalleryItem(photo_id, decision))
    return items


@dataclass(frozen=True)
class GalleryState:
    ids: list[uuid.UUID]
    inputs: ReviewInputs
    revision: str
    items: list[GalleryItem]

    @property
    def block(self) -> tuple[str, list[uuid.UUID]] | None:
        return blocking(self.items)


def gallery_state(
    db: Session, listing: Listing, row: GalleryReview | None, now: datetime
) -> GalleryState:
    ids = proposal_ids(db, listing, row)
    revision_ids = ids
    if row is None and listing.status in PUBLIC_STATUSES:
        revision_ids = [photo.id for photo in accepted_photos(db, listing.id)]
    inputs = review_inputs(db, listing, now)
    revision = evidence_revision(revision_ids, inputs)
    return GalleryState(ids, inputs, revision, item_decisions(row, revision, ids, now))


# ---------- one review attempt (056 J2), for a listing's row or a draft's ----------

ReviewRow = GalleryReview | SellerDraftGallery


def gate_reply(state: GalleryState, enabled: bool) -> GalleryGateOut:
    block = state.block
    code = block[0] if block else None
    if code is not None and not enabled:
        code = "photo_review_unavailable"
    return GalleryGateOut(
        revision=state.revision, ready=block is None, code=code, photo_ids=block[1] if block else []
    )


def review_needed(row: ReviewRow, revision: str, now: datetime) -> bool:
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


def start_attempt(row: ReviewRow, revision: str, now: datetime) -> int:
    row.requested_revision, row.state = revision, GalleryJobState.reviewing.value
    row.attempted_at, row.attempts = now, row.attempts + 1
    return row.attempts


def owns_job(row: ReviewRow, revision: str, attempt: int) -> bool:
    """False once a newer attempt started, a retry queued the job again, or another
    delivery finished it: only the current attempt writes a result or a failure."""
    return (
        row.requested_revision == revision
        and row.state == GalleryJobState.reviewing.value
        and row.attempts == attempt
    )


def store_result(row: ReviewRow, state: GalleryState, plate: str, reply: J1Reply | None) -> bool:
    """Decisions for exactly `state.revision`; False when the reply is not usable."""
    sent = sorted(state.ids)
    if reply is None or not reply_is_consistent(reply, state.revision, sent):
        row.state = GalleryJobState.failed.value
        return False
    decisions = decide_photos(reply, plate)
    paint = reusable_paint(reply, sent, decisions)
    row.decisions = {str(photo_id): d.as_json() for photo_id, d in decisions.items()}
    row.decided_revision = state.revision
    row.state = GalleryJobState.decided.value
    row.paint_inputs = paint_inputs(state.ids, state.inputs) if paint else None
    row.paint_review = paint.model_dump(mode="json") if paint else None
    return True


def owner_view(db: Session, listing: Listing, now: datetime) -> GalleryReviewOut:
    row = current_row(db, listing.id)
    state = gallery_state(db, listing, row, now)
    return GalleryReviewOut(
        revision=state.revision,
        order_revision=row.order_revision if row is not None else 0,
        ready=bool(state.items) and state.block is None,
        legacy=row is None and listing.status in PUBLIC_STATUSES,
        items=[
            GalleryReviewItem(
                id=item.photo_id,
                url=photo_url(listing.id, item.photo_id),
                status=item.decision.status,
                role=item.decision.role,
                reasons=list(item.decision.reasons),
                action=item.decision.action,
            )
            for item in state.items
        ],
    )


def start_proposal(db: Session, listing: Listing, now: datetime) -> GalleryReview:
    """The listing's row, created from its current photos on the first change."""
    row = current_row(db, listing.id)
    if row is None:
        row = GalleryReview(
            listing_id=listing.id,
            photo_ids=[photo.id for photo in accepted_photos(db, listing.id)],
            order_revision=0,
            state=GalleryJobState.idle.value,
            attempts=0,
            updated_at=now,
        )
        db.add(row)
    return row


def request_review(
    db: Session,
    listing: Listing | SellerDraft,
    row: GalleryReview | SellerDraftGallery,
    revision: str,
    now: datetime,
    settle_ms: int,
) -> None:
    """Queue one review of `revision`, unless it is decided or a live job will decide it.
    The worker starts it at `not_before`, so a multi-select settles into one review.
    `attempts` only grows: it names the attempt that may write a result. 059G: a draft's
    review is announced under the draft's ID, which its listing keeps."""
    if row.decided_revision == revision:
        row.requested_revision, row.state = revision, GalleryJobState.decided.value
        return
    if job_running(row, revision, now):
        return
    not_before = now + timedelta(milliseconds=settle_ms)
    row.requested_revision, row.state = revision, GalleryJobState.queued.value
    row.not_before = not_before
    add_event(
        db,
        REVIEW_REQUESTED,
        {
            "listing_id": str(listing.id),
            "revision": revision,
            "not_before": not_before.isoformat(),
            "request_id": get_request_id(),
        },
        now,
    )


def after_change(
    db: Session, listing: Listing, row: GalleryReview, now: datetime, settle_ms: int
) -> None:
    """A photo was added or removed: a new order version and, for a new set, a review."""
    row.order_revision += 1
    row.updated_at = now
    if not row.photo_ids:
        row.requested_revision, row.state = None, GalleryJobState.idle.value
        return
    revision = evidence_revision(list(row.photo_ids), review_inputs(db, listing, now))
    request_review(db, listing, row, revision, now, settle_ms)


def review_request(
    db: Session, listing: Listing, state: GalleryState, bucket: str
) -> GalleryReviewIn:
    """Photos go in ID order, so the paint indices of the reply refer to a fixed order."""
    files: dict[uuid.UUID, Photo | StagedPhoto] = {
        photo.id: photo for photo in accepted_photos(db, listing.id)
    }
    files.update({photo.id: photo for photo in staged_photos(db, listing.id)})
    return GalleryReviewIn(
        version=GALLERY_REVIEW_VERSION,
        review_revision=state.revision,
        bucket=bucket,
        photos=[
            GalleryPhoto(
                photo_id=photo_id,
                key=files[photo_id].s3_key,
                content_type=files[photo_id].content_type,
            )
            for photo_id in sorted(state.ids)
        ],
        vehicle=state.inputs.vehicle,
        licence=state.inputs.licence,
        registry=state.inputs.registry,
    )


def promote(db: Session, listing: Listing, row: GalleryReview, now: datetime) -> list[str]:
    """Make the accepted proposal the gallery `photos` holds, atomically, in its order.
    Returns the object keys of photos it dropped, to delete after the commit."""
    ids = list(row.photo_ids)
    current = accepted_photos(db, listing.id)
    staged = {photo.id: photo for photo in staged_photos(db, listing.id)}
    if [photo.id for photo in current] == ids and not staged.keys() & set(ids):
        return []
    kept = {photo.id: photo for photo in current if photo.id in ids}
    dropped = [photo for photo in current if photo.id not in ids]
    for photo in dropped:
        db.delete(photo)
    db.flush()
    # Clear the positions first: (listing_id, position) is unique at every statement.
    db.execute(
        update(Photo)
        .where(Photo.listing_id == listing.id)
        .values(position=-Photo.position - 1)
        .execution_options(synchronize_session=False)
    )
    for position, photo_id in enumerate(ids, start=1):
        if photo_id in kept:
            db.execute(
                update(Photo)
                .where(Photo.id == photo_id)
                .values(position=position)
                .execution_options(synchronize_session=False)
            )
            db.expire(kept[photo_id])
            continue
        upload = staged[photo_id]
        db.delete(upload)
        db.flush()
        db.add(
            Photo(
                id=photo_id,
                listing_id=listing.id,
                s3_key=upload.s3_key,
                content_type=upload.content_type,
                size_bytes=upload.size_bytes,
                position=position,
                created_at=upload.created_at,
            )
        )
    db.flush()
    announce_photo_change(db, listing, now)
    return [photo.s3_key for photo in dropped]


def publish_decision(
    db: Session, listing: Listing, row: GalleryReview, ready: bool, now: datetime
) -> list[str]:
    """After a review is stored: an accepted proposal becomes the gallery. A proposal that
    already is the public set moves nothing, but the colour check may have waited for this
    review's paint (C-20), so a live listing announces it. Returns object keys to delete."""
    current = [photo.id for photo in accepted_photos(db, listing.id)]
    if ready and current != list(row.photo_ids):
        return promote(db, listing, row, now)
    if set(current) == set(row.photo_ids):
        announce_photo_change(db, listing, now)
    return []


def follow_evidence_change(db: Session, listing: Listing, now: datetime) -> None:
    """A document changed the vehicle evidence: a reviewed gallery queues one review of its
    new revision. An untouched legacy gallery, a switched-off gate and a closed gallery are
    left alone, and the public set stays until a review promotes a new one."""
    settings: Settings = db.info["settings"]
    row = current_row(db, listing.id)
    if row is None or not row.photo_ids or not settings.gallery_review_enabled:
        return
    if not gallery_open(listing, now):
        return
    db.flush()
    revision = evidence_revision(list(row.photo_ids), review_inputs(db, listing, now))
    if revision != row.requested_revision:
        row.updated_at = now
        request_review(db, listing, row, revision, now, settings.gallery_review_settle_ms)


def colour_waits_for_gallery(
    db: Session, listing: Listing, settings: Settings, key: dict[str, Any], now: datetime
) -> bool:
    """C-20: a gallery review queued or running on exactly this colour evidence will answer
    its paint, so the colour check makes no competing model call meanwhile."""
    row = current_row(db, listing.id)
    if row is None or not settings.gallery_review_enabled:
        return False
    ids = list(row.photo_ids)
    inputs = review_inputs(db, listing, now)
    wanted = {name: key[name] for name in ("photo_ids", "licence", "registry")}
    return (
        job_running(row, evidence_revision(ids, inputs), now)
        and paint_inputs(ids, inputs) == wanted
    )


def discard_proposal(db: Session, listing: Listing, now: datetime) -> list[str]:
    """A closed auction keeps its public photos and drops what was still under review.
    Returns the staged object keys, to delete after the commit."""
    row = current_row(db, listing.id)
    staged = staged_photos(db, listing.id)
    for upload in staged:
        db.delete(upload)
    if row is not None:
        row.photo_ids = [photo.id for photo in accepted_photos(db, listing.id)]
        row.requested_revision, row.state = None, GalleryJobState.idle.value
        row.updated_at = now
    return [upload.s3_key for upload in staged]


def submission_block(
    db: Session, listing: Listing, settings: Settings, now: datetime
) -> tuple[str, list[uuid.UUID]] | None:
    """Why the gallery stops a submission, or None. A gallery nobody asked to review yet is
    queued now, so the seller sees it move; a failed review waits for the seller's retry."""
    row = current_row(db, listing.id)
    if not gate_applies(settings, row):
        return None
    state = gallery_state(db, listing, row, now)
    block = state.block
    if block is None or block[0] == "photo_required":
        return block
    if not settings.gallery_review_enabled:
        return "photo_review_unavailable", block[1]
    if row is None or row.requested_revision != state.revision:
        row = start_proposal(db, listing, now)
        request_review(db, listing, row, state.revision, now, 0)
        return "photo_review_pending", list(state.ids)
    return block


def live_transition_block(
    db: Session, listing: Listing, settings: Settings, now: datetime
) -> tuple[str, list[uuid.UUID]] | None:
    """Revalidate the accepted revision as the listing goes live, and make sure `photos`
    is exactly that set. Returns the block, or None once the set is in place."""
    row = current_row(db, listing.id)
    if not gate_applies(settings, row):
        return None
    state = gallery_state(db, listing, row, now)
    block = state.block
    if block is not None:
        code = block[0] if settings.gallery_review_enabled else "photo_review_unavailable"
        return code, block[1]
    if row is not None:
        promote(db, listing, row, now)
    return None


def gallery_paint(db: Session, listing_id: uuid.UUID, key: dict[str, Any]) -> dict | None:
    """The gallery review's paint observation when it answered exactly this colour check's
    photos and labels (C-20), so the colour check needs no second model call."""
    row = current_row(db, listing_id)
    if row is None or row.paint_review is None or row.paint_inputs is None:
        return None
    wanted = {name: key[name] for name in ("photo_ids", "licence", "registry")}
    return row.paint_review if row.paint_inputs == wanted else None
