"""What the model is given for one file (RD-2, D-8): the page texts of a PDF with a text
layer, or the file itself for a scan or a photo, as a Messages API content block (BR-1)."""

from __future__ import annotations

import base64
import io
from dataclasses import dataclass, field
from typing import Any

from pypdf import PdfReader
from pypdf.errors import PyPdfError

from agent.image_scaling import fit_image
from agent.schemas import ContentType, ReadMethod

# A page with fewer visible characters than this has no usable text layer: a scan with a
# stamp or a page number on it. One such page sends the whole file as a file, so no page
# of a partly scanned PDF goes unread.
MIN_TEXT_CHARACTERS_PER_PAGE = 40


class PdfCannotBeOpened(ValueError):
    """pypdf cannot parse the file."""


@dataclass(frozen=True)
class DocumentSource:
    read_method: ReadMethod
    page_count: int
    # Page number to text; only for read_method `text`.
    page_texts: dict[int, str] = field(default_factory=dict)
    # The content block carrying the file; only for read_method `image`.
    file_block: dict[str, Any] | None = None


def prepare_source(data: bytes, content_type: ContentType) -> DocumentSource:
    """Raises PdfCannotBeOpened or image_scaling.ImageCannotBeOpened for a broken file."""
    if content_type in (ContentType.jpeg, ContentType.png):
        image = fit_image(data, content_type.value)
        block = file_block("image", image.media_type, image.data)
        return DocumentSource(ReadMethod.image, page_count=1, file_block=block)
    page_texts = pdf_page_texts(data)
    if page_texts and all(has_text_layer(text) for text in page_texts.values()):
        return DocumentSource(ReadMethod.text, len(page_texts), page_texts=page_texts)
    # A PDF is sent whole: 10 MB (D-1) is 13.4 MB in base64, inside Bedrock's 20 MB request.
    block = file_block("document", ContentType.pdf.value, data)
    return DocumentSource(ReadMethod.image, len(page_texts), file_block=block)


def file_block(block_type: str, media_type: str, data: bytes) -> dict[str, Any]:
    """No name travels with the file: the seller's file name never reaches the model
    (AC-14)."""
    source = {"type": "base64", "media_type": media_type, "data": base64.b64encode(data).decode()}
    return {"type": block_type, "source": source}


def pdf_page_texts(data: bytes) -> dict[int, str]:
    try:
        reader = PdfReader(io.BytesIO(data))
        return {number: page.extract_text() for number, page in enumerate(reader.pages, 1)}
    # pypdf raises its own errors for most broken files, and plain ones for the rest.
    except (PyPdfError, ValueError, KeyError, IndexError, TypeError, AttributeError) as exc:
        raise PdfCannotBeOpened from exc


def has_text_layer(page_text: str) -> bool:
    return len("".join(page_text.split())) >= MIN_TEXT_CHARACTERS_PER_PAGE
