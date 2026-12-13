"""`POST /internal/v1/photos/review`: version 1 (spec 029) or version 2 (056 J1) by body."""

from __future__ import annotations

from fastapi import APIRouter, Request
from tb_common.colour_review import ColourReviewIn, ColourReviewOut
from tb_common.errors import ProblemError
from tb_common.openapi import errors

from agent.colour_review import review_paint
from agent.file_store import StorageUnavailable
from agent.gallery_review import review_gallery
from agent.photo_evidence import GalleryReviewIn, GalleryReviewOut

router = APIRouter(tags=["photos"])


@router.post(
    "/photos/review",
    response_model=ColourReviewOut | GalleryReviewOut,
    responses=errors((502, "photo_review_invalid"), (503, "photo_review_unavailable")),
)
def review_colour(
    body: ColourReviewIn | GalleryReviewIn, request: Request
) -> ColourReviewOut | GalleryReviewOut:
    """Version 1: one aggregate paint observation. Version 2 (`"version": 2`): the same
    observation plus one decision per photo ID, from the same single generation."""
    state = request.app.state
    try:
        if isinstance(body, GalleryReviewIn):
            return review_gallery(body, state.file_store, state.bedrock, state.find_model_id)
        return review_paint(body, state.file_store, state.bedrock, state.find_model_id)
    except StorageUnavailable as exc:
        raise ProblemError(
            503, "photo_review_unavailable", "Photos are temporarily unavailable."
        ) from exc
