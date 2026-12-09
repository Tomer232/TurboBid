"""Prepare the whole file for Bedrock and keep PDF text for quote checks only (037a RD-1)."""

from __future__ import annotations

import base64
import io
import logging
from dataclasses import dataclass, field
from typing import Any

from pypdf import PdfReader
from pypdf.errors import PyPdfError

from agent.image_scaling import fit_image
from agent.schemas import ContentType, ReadMethod

# Parser diagnostics can include uploaded bytes before the file has been checked.
logging.getLogger("pypdf").setLevel(logging.CRITICAL + 1)

# A scan can carry just a stamp or a page number. One such page calls for a transcript.
MIN_TEXT_CHARACTERS_PER_PAGE = 40
PDF_ERRORS = (PyPdfError, ValueError, KeyError, IndexError, TypeError, AttributeError)


class PdfCannotBeOpened(ValueError):
    """pypdf cannot parse the file."""


@dataclass(frozen=True)
class DocumentSource:
    read_method: ReadMethod
    page_count: int
    file_block: dict[str, Any]
    page_texts: dict[int, str] = field(default_factory=dict)


def prepare_source(data: bytes, content_type: ContentType) -> DocumentSource:
    """Raises PdfCannotBeOpened or image_scaling.ImageCannotBeOpened for a broken file."""
    if content_type in (ContentType.jpeg, ContentType.png):
        image = fit_image(data, content_type.value)
        block = file_block("image", image.media_type, image.data)
        return DocumentSource(ReadMethod.image, page_count=1, file_block=block)
    page_texts = pdf_page_texts(data)
    # A PDF is sent whole: 10 MB (D-1) is 13.4 MB in base64, inside Bedrock's 20 MB request.
    block = file_block("document", ContentType.pdf.value, data)
    if page_texts and all(has_text_layer(text) for text in page_texts.values()):
        return DocumentSource(ReadMethod.text, len(page_texts), block, page_texts)
    return DocumentSource(ReadMethod.image, len(page_texts), file_block=block)


def file_block(block_type: str, media_type: str, data: bytes) -> dict[str, Any]:
    """No name travels with the file: the seller's file name never reaches the model
    (AC-14)."""
    source = {"type": "base64", "media_type": media_type, "data": base64.b64encode(data).decode()}
    return {"type": block_type, "source": source}


def pdf_page_texts(data: bytes) -> dict[int, str]:
    try:
        pages = list(PdfReader(io.BytesIO(data)).pages)
    # pypdf raises its own errors for most broken files, and plain ones for the rest.
    except PDF_ERRORS as exc:
        raise PdfCannotBeOpened from exc
    texts: dict[int, str] = {}
    for number, page in enumerate(pages, 1):
        try:
            texts[number] = page.extract_text()
        except PDF_ERRORS:
            # The page can still be read from its image if its text layer is corrupt.
            texts[number] = ""
    return texts


def has_text_layer(page_text: str) -> bool:
    return len("".join(page_text.split())) >= MIN_TEXT_CHARACTERS_PER_PAGE
