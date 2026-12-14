"""Version 2 of `POST /internal/v1/photos/review`: one decision per gallery photo (056 J1).

A version 1 body (no `version` field) keeps the spec 029 contract and response. A body with
`"version": 2` names every photo by its immutable ID and receives exactly one decision per
ID, plus the same aggregate paint evidence version 1 returns, so one generation serves both
the gallery gate and the colour check. The expected plate is never part of the request: the
reply carries the main vehicle's plate digits only when fully legible, for listing-service to
compare and discard.
"""

from __future__ import annotations

import re
import uuid
from typing import Annotated, Literal

from pydantic import AfterValidator, Field, StrictInt, model_validator
from tb_common.colour_review import (
    MAX_REVIEW_PHOTOS,
    PAINT_LABELS,
    ColourLabel,
    ColourReviewOut,
    ReviewModel,
    ReviewPhoto,
)

GALLERY_REVIEW_VERSION = 2


def _known_paint(label: str) -> str:
    if label not in PAINT_LABELS:
        raise ValueError("not a paint label")
    return label


PaintLabel = Annotated[
    str,
    AfterValidator(_known_paint),
    Field(json_schema_extra={"enum": sorted(PAINT_LABELS)}),
]
# Lower-case canonical names as listing-service normalises them ("audi", "q3").
CanonicalName = Annotated[str, Field(pattern=r"^[a-z0-9][a-z0-9 \-]{0,39}$")]


# Digit groups joined by any mix of spaces, dots and hyphens, as a plate is written
# ("12-345-67", "12 - 345 - 67").
DIGIT_RUN = re.compile(r"\d+(?:[ .\-]+\d+)*")


# What the model saw, in its own words but bounded: no run of five or more digits, however
# it is split, so plate digits cannot travel in these fields.
def _bounded_name(name: str) -> str:
    if any(sum(char.isdigit() for char in run) >= 5 for run in DIGIT_RUN.findall(name)):
        raise ValueError("not a vehicle name")
    return name


ObservedName = Annotated[
    str, Field(pattern=r"^[A-Za-z0-9 .\-]{1,40}$"), AfterValidator(_bounded_name)
]
PlateDigits = Annotated[str, Field(pattern=r"^\d{5,8}$")]

Decision = Literal["accepted", "needs_reference", "unclear", "rejected"]
Role = Literal["reference", "exterior", "detail", "none"]
ShotType = Literal[
    "exterior", "vehicle_detail", "interior", "non_vehicle", "document_or_screenshot", "unclear"
]
FieldResult = Literal["match", "conflict", "unknown", "not_visible"]
PlateVisibility = Literal["readable", "partial", "not_visible"]
Action = Literal["none", "replace", "retake", "add_reference"]
Reason = Literal[
    "non_vehicle_content",
    "screenshot_or_document",
    "unclear_subject",
    "poor_image",
    "multiple_vehicles",
    "make_conflict",
    "model_conflict",
    "paint_conflict",
    "colour_change_review",
    "insufficient_support",
    "reference_required",
    "no_connecting_evidence",
    "contradictory_cues",
    "plate_check_required",
    "image_unreadable",
    # Set by listing-service after its own plate comparison; never by agent-service.
    "plate_conflict",
]
Limitation = Literal[
    "registry_make_missing",
    "registry_model_missing",
    "registry_paint_missing",
    "colour_change_recorded",
]
ReviewRevision = Annotated[str, Field(pattern=r"^[A-Za-z0-9._:\-]{1,128}$")]


class GalleryPhoto(ReviewPhoto):
    photo_id: uuid.UUID


class ExpectedVehicle(ReviewModel):
    """Registry facts, normalised by listing-service. A missing fact is null, never guessed."""

    make: CanonicalName | None
    model_family: CanonicalName | None
    year: Annotated[StrictInt, Field(ge=1900, le=2100)] | None
    paint: PaintLabel | None
    official_colour_change: bool | None
    # The verified licence colour, the only colour that can explain a recorded change.
    licence_paint: PaintLabel | None = None


class GalleryReviewIn(ReviewModel):
    version: Literal[2]
    review_revision: ReviewRevision
    bucket: Annotated[str, Field(min_length=1, max_length=63)]
    photos: Annotated[list[GalleryPhoto], Field(min_length=1, max_length=MAX_REVIEW_PHOTOS)]
    vehicle: ExpectedVehicle
    # The two raw labels of the spec 029 colour check, compared as in version 1.
    licence: ColourLabel | None
    registry: ColourLabel | None

    @model_validator(mode="after")
    def _distinct_photos(self) -> GalleryReviewIn:
        if len({photo.photo_id for photo in self.photos}) != len(self.photos):
            raise ValueError("duplicate photo_id")
        if len({photo.key for photo in self.photos}) != len(self.photos):
            raise ValueError("duplicate photo key")
        return self


class ObservedVehicle(ReviewModel):
    make: ObservedName | None
    model_family: ObservedName | None
    paint: PaintLabel | None


class FieldChecks(ReviewModel):
    make: FieldResult
    model: FieldResult
    paint: FieldResult


class PlateReading(ReviewModel):
    visibility: PlateVisibility
    # Present only for a fully legible plate on the photo's single main vehicle.
    digits: PlateDigits | None


class PhotoReview(ReviewModel):
    photo_id: uuid.UUID
    decision: Decision
    role: Role
    shot_type: ShotType
    # 2 means two or more vehicles compete for the main subject.
    main_vehicle_count: Annotated[StrictInt, Field(ge=0, le=2)]
    observed: ObservedVehicle
    fields: FieldChecks
    plate: PlateReading
    # True when this photo stands on a legible plate (registry make or model family missing)
    # that listing-service must confirm before accepting it.
    plate_required: bool
    # The reference photos this photo is explicitly linked to; empty for a reference or a
    # refusal.
    supported_by: list[uuid.UUID]
    reasons: Annotated[list[Reason], Field(max_length=4)]
    action: Action


class GalleryReviewOut(ReviewModel):
    version: Literal[2]
    review_revision: ReviewRevision
    reference_ids: list[uuid.UUID]
    photos: Annotated[list[PhotoReview], Field(min_length=1, max_length=MAX_REVIEW_PHOTOS)]
    limitations: list[Limitation]
    paint_evidence: ColourReviewOut
