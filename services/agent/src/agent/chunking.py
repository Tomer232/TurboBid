"""Cutting document pages into chunks (R-2.a, R-2.b).

Tokens are estimated, not counted with the model's tokenizer: one token per two bytes of
UTF-8. A Hebrew letter is two bytes, so it counts as one token; English counts as one token
per two characters. Both are above what embedding tokenizers produce, so a piece within the
estimate is within the real limit.
"""

from __future__ import annotations

import math
import re
from dataclasses import dataclass
from datetime import date

from agent.schemas import DocumentIn, DocumentType

TOKEN_LIMIT = 400
BYTES_PER_TOKEN = 2

# Where a long page may be cut, best first: paragraphs, then lines, then words.
_BREAKS = (re.compile(r"\n[ \t]*\n\s*"), re.compile(r"\n\s*"), re.compile(r"\s+"))

# Both languages, so a query in either one finds the document type (R-2.b).
DOCUMENT_TYPE_NAMES = {
    DocumentType.claims_report: "Insurance claims report / דוח תביעות ביטוח",
    DocumentType.lien_report: "Lien report / דוח שעבודים",
    DocumentType.inspection_report: "Vehicle inspection report / דוח בדיקת רכב",
    DocumentType.garage_invoice: "Garage invoice / חשבונית מוסך",
    DocumentType.odometer_photo: "Odometer photo / צילום מונה קילומטרים",
    DocumentType.other: "Document / מסמך",
}


@dataclass(frozen=True)
class DocumentPiece:
    page: int
    position: int
    text: str
    embedded_text: str


def count_tokens(text: str) -> int:
    return math.ceil(len(text.encode("utf-8")) / BYTES_PER_TOKEN)


def document_prefix(
    document_type: DocumentType, issue_date: date | None, issuer: str | None
) -> str:
    """The one line that lets a retrieved chunk be read on its own."""
    parts = [DOCUMENT_TYPE_NAMES[document_type]]
    if issue_date is not None:
        parts.append(issue_date.isoformat())
    if issuer and issuer.strip():
        parts.append(issuer.strip())
    return " | ".join(parts)


def cut_document(document: DocumentIn) -> list[DocumentPiece]:
    """Every page cut in order. A piece never spans two pages; blank pages give none."""
    prefix = document_prefix(document.document_type, document.issue_date, document.issuer)
    pieces: list[DocumentPiece] = []
    for page in document.pages:
        for text in split_page(page.text):
            pieces.append(
                DocumentPiece(
                    page=page.page,
                    position=len(pieces),
                    text=text,
                    embedded_text=f"{prefix}\n{text}",
                )
            )
    return pieces


def split_page(text: str, limit: int = TOKEN_LIMIT) -> list[str]:
    """Cut one page into pieces within `limit` tokens. Each piece is a stretch of the page
    exactly as received, without the whitespace at its two ends (Q-3 checks quotes
    against it)."""
    return [piece.strip() for piece in _split(text, limit, level=0) if piece.strip()]


def _split(text: str, limit: int, level: int) -> list[str]:
    if count_tokens(text) <= limit:
        return [text]
    if level == len(_BREAKS):
        return _cut_characters(text, limit)
    pieces: list[str] = []
    current = ""
    for unit in _units(text, _BREAKS[level]):
        if count_tokens(current + unit) <= limit:
            current += unit
            continue
        if current:
            pieces.append(current)
            current = ""
        if count_tokens(unit) <= limit:
            current = unit
        else:
            pieces.extend(_split(unit, limit, level + 1))
    if current:
        pieces.append(current)
    return pieces


def _units(text: str, separator: re.Pattern[str]) -> list[str]:
    """`text` cut after every separator; joined back together they give `text`."""
    units: list[str] = []
    start = 0
    for match in separator.finditer(text):
        units.append(text[start : match.end()])
        start = match.end()
    if start < len(text):
        units.append(text[start:])
    return units


def _cut_characters(text: str, limit: int) -> list[str]:
    """Last resort for a single word longer than the limit."""
    max_bytes = limit * BYTES_PER_TOKEN
    pieces: list[str] = []
    current = ""
    size = 0
    for char in text:
        char_size = len(char.encode("utf-8"))
        if size + char_size > max_bytes:
            pieces.append(current)
            current, size = "", 0
        current += char
        size += char_size
    if current:
        pieces.append(current)
    return pieces
