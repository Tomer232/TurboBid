"""Scaling a photo down to what the model accepts (RD-4). Only the copy sent to the model
is scaled; the stored file is never changed.

Limits of an image block in the Messages API on Bedrock
(https://platform.claude.com/docs/en/build-with-claude/vision): at most 5 MB base64-encoded
and 8000x8000 px. Claude Sonnet 5.5 reads images up to a long edge of 2576 px without
downscaling them itself, so a scaled photo keeps that long edge: small print stays legible.
"""

from __future__ import annotations

import io
import math
from dataclasses import dataclass

from PIL import Image, ImageOps, UnidentifiedImageError

MAX_BASE64_BYTES = 5 * 1024 * 1024
MAX_EDGE_PIXELS = 8000
SCALED_LONG_EDGE_PIXELS = 2576
# Tried in order until the encoded photo fits. A photo fits at the first; even random noise
# at 2576 px, the worst case for JPEG, fits by the last (tested).
JPEG_QUALITIES = (85, 75, 65, 50)


class ImageCannotBeOpened(ValueError):
    """Pillow cannot decode the file."""


@dataclass(frozen=True)
class ModelImage:
    data: bytes
    media_type: str


def fit_image(data: bytes, media_type: str, *, long_edge: int | None = None) -> ModelImage:
    """The image as it is when it is inside the limits, otherwise a JPEG scaled down to a
    long edge of SCALED_LONG_EDGE_PIXELS."""
    try:
        image = Image.open(io.BytesIO(data))
        width, height = image.size
    except (UnidentifiedImageError, OSError, Image.DecompressionBombError) as exc:
        raise ImageCannotBeOpened from exc
    if (
        not image.info.get("exif")
        and long_edge is None
        and fits(data)
        and max(width, height) <= MAX_EDGE_PIXELS
    ):
        return ModelImage(data, media_type)
    try:
        # Phone photos store their rotation as EXIF; apply it before the pixels are resampled.
        scaled = ImageOps.exif_transpose(image).convert("RGB")
    except OSError as exc:
        raise ImageCannotBeOpened from exc
    edge = long_edge or SCALED_LONG_EDGE_PIXELS
    scaled.thumbnail((edge, edge), Image.Resampling.LANCZOS)
    for quality in JPEG_QUALITIES:
        buffer = io.BytesIO()
        scaled.save(buffer, format="JPEG", quality=quality)
        if fits(buffer.getvalue()):
            break
    return ModelImage(buffer.getvalue(), "image/jpeg")


def fits(data: bytes) -> bool:
    return base64_length(data) <= MAX_BASE64_BYTES


def base64_length(data: bytes) -> int:
    return 4 * math.ceil(len(data) / 3)
