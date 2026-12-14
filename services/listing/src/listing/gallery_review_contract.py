"""Version 2 of agent-service's `POST /internal/v1/photos/review` (056 J1), as listing-service
sends and reads it. The shapes match agent-service's OpenAPI and its versioned example
(`services/agent/tests/fixtures/gallery_review_v2_example.json`); a test keeps them equal.

The request never carries the expected plate. The reply may carry the digits of a fully
legible main-vehicle plate, which listing-service compares in memory and never stores.
"""

from __future__ import annotations

import uuid
from typing import Annotated, Literal

from pydantic import Field, StrictInt
from tb_common.colour_review import (
    MAX_REVIEW_PHOTOS,
    ColourLabel,
    ColourReviewOut,
    ReviewModel,
    ReviewPhoto,
)

GALLERY_REVIEW_VERSION = 2

Decision = Literal["accepted", "needs_reference", "unclear", "rejected"]
Role = Literal["reference", "exterior", "detail", "none"]
ShotType = Literal[
    "exterior", "vehicle_detail", "interior", "non_vehicle", "document_or_screenshot", "unclear"
]
FieldResult = Literal["match", "conflict", "unknown", "not_visible"]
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
    "plate_conflict",
]
Limitation = Literal[
    "registry_make_missing",
    "registry_model_missing",
    "registry_paint_missing",
    "colour_change_recorded",
]
ReviewRevision = Annotated[str, Field(pattern=r"^[A-Za-z0-9._:\-]{1,128}$")]
CanonicalName = Annotated[str, Field(pattern=r"^[a-z0-9][a-z0-9 \-]{0,39}$")]


class GalleryPhoto(ReviewPhoto):
    photo_id: uuid.UUID


class ExpectedVehicle(ReviewModel):
    make: CanonicalName | None
    model_family: CanonicalName | None
    year: Annotated[StrictInt, Field(ge=1900, le=2100)] | None
    paint: ColourLabel | None
    official_colour_change: bool | None
    licence_paint: ColourLabel | None = None


class GalleryReviewIn(ReviewModel):
    version: Literal[2]
    review_revision: ReviewRevision
    bucket: Annotated[str, Field(min_length=1, max_length=63)]
    photos: Annotated[list[GalleryPhoto], Field(min_length=1, max_length=MAX_REVIEW_PHOTOS)]
    vehicle: ExpectedVehicle
    licence: ColourLabel | None
    registry: ColourLabel | None


class ObservedVehicle(ReviewModel):
    make: Annotated[str, Field(max_length=40)] | None
    model_family: Annotated[str, Field(max_length=40)] | None
    paint: ColourLabel | None


class FieldChecks(ReviewModel):
    make: FieldResult
    model: FieldResult
    paint: FieldResult


class PlateReading(ReviewModel):
    visibility: Literal["readable", "partial", "not_visible"]
    digits: Annotated[str, Field(pattern=r"^\d{5,8}$")] | None


class PhotoReview(ReviewModel):
    photo_id: uuid.UUID
    decision: Decision
    role: Role
    shot_type: ShotType
    main_vehicle_count: Annotated[StrictInt, Field(ge=0, le=2)]
    observed: ObservedVehicle
    fields: FieldChecks
    plate: PlateReading
    plate_required: bool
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
