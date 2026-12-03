"""What the model is given for one file (RD-2, D-8): the page texts of a PDF with a text
layer, or the file itself for a scan or a photo."""

from __future__ import annotations

import io
from dataclasses import dataclass, field
from typing import Any

from pypdf import PdfReader
from pypdf.errors import PyPdfError

from agent.schemas import ContentType, ReadMethod

# A page with fewer visible characters than this has no usable text layer: a scan with a
# stamp or a page number on it. One such page sends the whole file as a file, so no page
# of a partly scanned PDF goes unread.
MIN_TEXT_CHARACTERS_PER_PAGE = 40

IMAGE_FORMATS = {ContentType.jpeg: "jpeg", ContentType.png: "png"}


class PdfCannotBeOpened(ValueError):
    """pypdf cannot parse the file."""


@dataclass(frozen=True)
class DocumentSource:
    read_method: ReadMethod
    page_count: int
    # Page number to text; only for read_method `text`.
    page_texts: dict[int, str] = field(default_factory=dict)
    # The Converse content block carrying the file; only for read_method `image`.
    file_block: dict[str, Any] | None = None


def prepare_source(data: bytes, content_type: ContentType) -> DocumentSource:
    if content_type in IMAGE_FORMATS:
        block = {"image": {"format": IMAGE_FORMATS[content_type], "source": {"bytes": data}}}
        return DocumentSource(ReadMethod.image, page_count=1, file_block=block)
    page_texts = pdf_page_texts(data)
    if page_texts and all(has_text_layer(text) for text in page_texts.values()):
        return DocumentSource(ReadMethod.text, len(page_texts), page_texts=page_texts)
    # The document name is fixed and neutral: the seller's file name never reaches the
    # model (AC-14), and Bedrock warns that a name can carry an injection.
    block = {"document": {"format": "pdf", "name": "document", "source": {"bytes": data}}}
    return DocumentSource(ReadMethod.image, len(page_texts), file_block=block)


def pdf_page_texts(data: bytes) -> dict[int, str]:
    try:
        reader = PdfReader(io.BytesIO(data))
        return {number: page.extract_text() for number, page in enumerate(reader.pages, 1)}
    # pypdf raises its own errors for most broken files, and plain ones for the rest.
    except (PyPdfError, ValueError, KeyError, IndexError, TypeError, AttributeError) as exc:
        raise PdfCannotBeOpened from exc


def has_text_layer(page_text: str) -> bool:
    return len("".join(page_text.split())) >= MIN_TEXT_CHARACTERS_PER_PAGE
