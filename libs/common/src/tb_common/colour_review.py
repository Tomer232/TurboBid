"""Spec 029 contracts shared by the listing and agent services."""

from __future__ import annotations

import uuid
from typing import Annotated, Literal

from pydantic import BaseModel, ConfigDict, Field, StrictInt

MAX_REVIEW_PHOTOS = 8
MAX_COLOUR_LABEL = 120
REVIEW_TIMEOUT_SECONDS = 25

ColourLabel = Annotated[str, Field(min_length=1, max_length=MAX_COLOUR_LABEL)]
Comparison = Literal["compatible", "conflict", "uncertain"]
PhotoOutcome = Literal[
    "usable",
    "missing",
    "unreadable",
    "insufficient_light",
    "no_exterior",
    "ambiguous_vehicle",
    "multiple_colours",
    "uncertain",
    "unavailable",
    "pending",
]
Source = Literal["photos", "licence", "registry"]

# The visible observation is constrained to paint words so neither a plate nor
# text visible in a photo can be copied into the model response.
BASES = (
    "black",
    "white",
    "grey",
    "silver",
    "blue",
    "red",
    "green",
    "yellow",
    "orange",
    "brown",
    "beige",
    "gold",
    "bronze",
    "purple",
    "pink",
    "turquoise",
)
PAINT_LABELS = frozenset(
    (*BASES, "ivory white", *(f"{shade} {base}" for base in BASES for shade in ("light", "dark")))
)


class ReviewModel(BaseModel):
    model_config = ConfigDict(extra="forbid")


class ReviewPhoto(ReviewModel):
    key: Annotated[str, Field(min_length=1, max_length=300)]
    content_type: Literal["image/jpeg", "image/png"]


class ColourReviewIn(ReviewModel):
    bucket: Annotated[str, Field(min_length=1, max_length=63)]
    photos: Annotated[list[ReviewPhoto], Field(min_length=1, max_length=MAX_REVIEW_PHOTOS)]
    licence: ColourLabel | None
    registry: ColourLabel | None


class PairJudgements(ReviewModel):
    photos_licence: Comparison
    photos_registry: Comparison
    licence_registry: Comparison


class ColourReviewOut(ReviewModel):
    outcome: PhotoOutcome
    paint: ColourLabel | None
    photo_indices: Annotated[list[StrictInt], Field(max_length=MAX_REVIEW_PHOTOS)]
    pairs: PairJudgements


class ColourObservation(ReviewModel):
    label: str | None
    photo_ids: list[uuid.UUID] = Field(default_factory=list)


class ColourPair(ReviewModel):
    sources: tuple[Source, Source]
    result: Comparison


class ColourCheckOut(ReviewModel):
    status: Literal["clear", "discrepancy", "incomplete"]
    photos: ColourObservation
    licence: ColourObservation
    registry: ColourObservation
    photo_outcome: PhotoOutcome
    pairs: list[ColourPair]
    official_colour_change: bool
