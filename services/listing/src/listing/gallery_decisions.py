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


def reply_is_consistent(reply: GalleryReviewOut, revision: str, sent: Sequence[uuid.UUID]) -> bool:
    """Version, exact revision, one record per sent ID, and references that point at
    accepted references only. Anything else is a failed review, never a partial verdict."""
    ids = [photo.photo_id for photo in reply.photos]
    if reply.version != GALLERY_REVIEW_VERSION or reply.review_revision != revision:
        return False
    if len(ids) != len(set(ids)) or set(ids) != set(sent) or len(ids) != len(sent):
        return False
    references = set(reply.reference_ids)
    if len(references) != len(reply.reference_ids):
        return False
    for photo in reply.photos:
        is_reference = photo.decision == "accepted" and photo.role == "reference"
        if is_reference != (photo.photo_id in references):
            return False
        if not set(photo.supported_by) <= references:
            return False
    return True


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
