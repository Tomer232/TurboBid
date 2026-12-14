"""056 J2: turn one J1 version 2 reply into a status per photo ID, and judge a gallery.

listing-service does three things J1 cannot: it compares each legible main-vehicle plate
with the listing's plate (the digits live only in this function's arguments), it drops the
references that comparison vetoes, and it then holds every accepted photo whose explicit
support no longer survives. Everything else is J1's decision, unchanged.
"""

from __future__ import annotations

import uuid
from collections.abc import Sequence
from dataclasses import dataclass

from tb_common.colour_review import ColourReviewOut

from listing.gallery_review_contract import GALLERY_REVIEW_VERSION, GalleryReviewOut, PhotoReview
from listing.registry import normalize_plate

PENDING = ("queued", "reviewing")
REPLACE = ("rejected", "unclear")
EXTERIOR_ROLES = ("reference", "exterior")


@dataclass(frozen=True)
class PhotoDecision:
    status: str
    role: str
    reasons: tuple[str, ...]
    action: str

    def as_json(self) -> dict[str, object]:
        return {
            "status": self.status,
            "role": self.role,
            "reasons": list(self.reasons),
            "action": self.action,
        }


@dataclass(frozen=True)
class GalleryItem:
    photo_id: uuid.UUID
    decision: PhotoDecision


# The shot types each accepted role can have, by J1's output rules.
ROLE_SHOTS: dict[str, tuple[str, ...]] = {
    "reference": ("exterior",),
    "exterior": ("exterior",),
    "detail": ("vehicle_detail", "interior"),
}
PLATE_SHOTS = ("exterior", "vehicle_detail")
# The only reasons J1 attaches to an accepted photo; any other reason is a refusal's.
ADVISORY_REASONS = frozenset({"plate_check_required", "colour_change_review"})


def reply_is_consistent(reply: GalleryReviewOut, revision: str, sent: Sequence[uuid.UUID]) -> bool:
    """Version, exact revision, one record per sent ID, a reference list that is exactly the
    accepted references, and records that keep J1's output rules. Anything else is a failed
    review, never a partial verdict."""
    ids = [photo.photo_id for photo in reply.photos]
    if reply.version != GALLERY_REVIEW_VERSION or reply.review_revision != revision:
        return False
    if len(ids) != len(set(ids)) or set(ids) != set(sent) or len(ids) != len(sent):
        return False
    references = {
        photo.photo_id
        for photo in reply.photos
        if photo.decision == "accepted" and photo.role == "reference"
    }
    if len(reply.reference_ids) != len(references) or set(reply.reference_ids) != references:
        return False
    return all(
        _record_is_consistent(photo, references) and _reading_is_consistent(photo)
        for photo in reply.photos
    )


def _record_is_consistent(photo: PhotoReview, references: set[uuid.UUID]) -> bool:
    """An accepted photo has a role that fits its shot and subject; a reference stands alone
    and any other accepted photo names distinct references; a refusal has no role, support
    or plate requirement."""
    support = photo.supported_by
    if len(support) != len(set(support)) or not set(support) <= references - {photo.photo_id}:
        return False
    if photo.decision != "accepted":
        return photo.role == "none" and not support and not photo.plate_required
    if photo.role == "none" or photo.action != "none" or _contradicts_acceptance(photo):
        return False
    if photo.shot_type not in ROLE_SHOTS[photo.role]:
        return False
    if photo.role == "detail":
        return photo.main_vehicle_count <= 1 and bool(support) and not photo.plate_required
    if photo.main_vehicle_count != 1:
        return False
    return not support if photo.role == "reference" else bool(support)


def _contradicts_acceptance(photo: PhotoReview) -> bool:
    """J1 never accepts a photo whose own field checks report a conflict or whose reasons
    disqualify it, so such a record cannot be trusted as a verdict."""
    fields = photo.fields
    has_conflict = "conflict" in (fields.make, fields.model, fields.paint)
    return has_conflict or not set(photo.reasons) <= ADVISORY_REASONS


def _reading_is_consistent(photo: PhotoReview) -> bool:
    """Digits come exactly with a readable plate, and only one main vehicle in an exterior or
    a vehicle detail can have one."""
    readable = photo.plate.visibility == "readable"
    if readable != (photo.plate.digits is not None):
        return False
    return not readable or (photo.shot_type in PLATE_SHOTS and photo.main_vehicle_count == 1)


def _plate_matches(photo: PhotoReview, plate: str) -> bool | None:
    """True or False for a legible main-vehicle plate, None when there is no reading."""
    if photo.plate.visibility != "readable" or photo.plate.digits is None:
        return None
    return normalize_plate(photo.plate.digits) == plate


def _held(status: str, reason: str, action: str) -> PhotoDecision:
    return PhotoDecision(status=status, role="none", reasons=(reason,), action=action)


def _j1_refusal(photo: PhotoReview) -> PhotoDecision:
    default_action = "add_reference" if photo.decision == "needs_reference" else "replace"
    return PhotoDecision(
        status=photo.decision,
        role="none",
        reasons=tuple(photo.reasons),
        action=photo.action if photo.action != "none" else default_action,
    )


def decide_photos(reply: GalleryReviewOut, plate: str) -> dict[uuid.UUID, PhotoDecision]:
    """One decision per photo ID. A conflicting plate vetoes any photo; a plate-bound
    reference needs a positive match; a dependant needs a surviving explicit reference."""
    vetoed: set[uuid.UUID] = set()
    unconfirmed: set[uuid.UUID] = set()
    for photo in reply.photos:
        match = _plate_matches(photo, plate)
        if match is False:
            vetoed.add(photo.photo_id)
        elif photo.plate_required and match is not True:
            unconfirmed.add(photo.photo_id)
    surviving = set(reply.reference_ids) - vetoed - unconfirmed

    decisions: dict[uuid.UUID, PhotoDecision] = {}
    for photo in reply.photos:
        if photo.photo_id in vetoed:
            decision = _held("rejected", "plate_conflict", "replace")
        elif photo.decision != "accepted":
            decision = _j1_refusal(photo)
        elif photo.photo_id in unconfirmed:
            decision = _held("unclear", "plate_check_required", "retake")
        elif photo.role != "reference" and not surviving & set(photo.supported_by):
            decision = _held("needs_reference", "reference_required", "add_reference")
        else:
            decision = PhotoDecision(status="accepted", role=photo.role, reasons=(), action="none")
        decisions[photo.photo_id] = decision
    return decisions


def reusable_paint(
    reply: GalleryReviewOut, sent: Sequence[uuid.UUID], decisions: dict[uuid.UUID, PhotoDecision]
) -> ColourReviewOut | None:
    """The aggregate paint for the colour check (C-20), unless it cites a photo that is not
    accepted here: a vetoed observation never becomes paint evidence. Indices refer to the
    order the photos were sent in."""
    paint = reply.paint_evidence
    for index in paint.photo_indices:
        if not 1 <= index <= len(sent) or decisions[sent[index - 1]].status != "accepted":
            return None
    return paint


def blocking(items: Sequence[GalleryItem]) -> tuple[str, list[uuid.UUID]] | None:
    """The submit error for a proposed gallery in display order, or None when it may go
    public. Pending and unavailable come first: nothing else is known about such a set."""
    if not items:
        return "photo_required", []

    def having(*found: str) -> list[uuid.UUID]:
        return [item.photo_id for item in items if item.decision.status in found]

    if pending := having(*PENDING):
        return "photo_review_pending", pending
    if unavailable := having("unavailable"):
        return "photo_review_unavailable", unavailable
    if replace := having(*REPLACE):
        return "photo_replacement_required", replace
    has_reference = any(item.decision.role == "reference" for item in items)
    if (needs := having("needs_reference")) or not has_reference:
        return "photo_reference_required", needs or [item.photo_id for item in items]
    cover = items[0].decision
    if cover.status != "accepted" or cover.role not in EXTERIOR_ROLES:
        return "photo_replacement_required", [items[0].photo_id]
    return None
