"""Cut a guarded page transcript into searchable chunks (spec 043 TC-1, TC-2)."""

from __future__ import annotations

from datetime import date

from agent.chunking import DOCUMENT_TYPE_NAMES, DocumentPiece
from agent.schemas import DocumentType

MAX_CHUNK_CHARACTERS = 1200
MAX_TRANSCRIPT_CHUNKS = 250

# Every document type is transcribed (TX-1), so these two have names here as well.
TRANSCRIPT_TYPE_NAMES = DOCUMENT_TYPE_NAMES | {
    DocumentType.vehicle_licence: "Vehicle licence / רישיון רכב",
    DocumentType.odometer_photo: "Odometer photo / צילום מד מרחק",
}


def page_prefix(
    document_type: DocumentType, issue_date: date | None, issuer: str | None, page: int
) -> str:
    """R-2's prefix with the page: type, issue date, issuer, page."""
    parts = [TRANSCRIPT_TYPE_NAMES[document_type]]
    if issue_date is not None:
        parts.append(issue_date.isoformat())
    if issuer:
        parts.append(issuer)
    parts.append(f"page {page} / עמוד {page}")
    return " | ".join(parts)


def transcript_pieces(
    guarded_pages: dict[int, str],
    document_type: DocumentType,
    issue_date: date | None,
    issuer: str | None,
) -> list[DocumentPiece]:
    """TC-1: each page cut on line breaks, at most 250 pieces for the document."""
    pieces: list[DocumentPiece] = []
    for page in sorted(guarded_pages):
        prefix = page_prefix(document_type, issue_date, issuer, page)
        for text in page_chunks(guarded_pages[page]):
            if len(pieces) == MAX_TRANSCRIPT_CHUNKS:
                return pieces
            pieces.append(DocumentPiece(page, len(pieces), text, f"{prefix}\n{text}"))
    return pieces


def page_chunks(page_text: str) -> list[str]:
    """Chunks of at most 1,200 characters, cut on line breaks. Each chunk after the first
    starts with the previous chunk's last line, so a fact split across the cut is still
    whole in one chunk. A line longer than a chunk is cut where it reaches the limit."""
    lines = [piece for line in page_text.splitlines() for piece in split_long(line.rstrip())]
    lines = [line for line in lines if line.strip()]
    chunks: list[list[str]] = []
    current: list[str] = []
    for line in lines:
        if current and len("\n".join([*current, line])) > MAX_CHUNK_CHARACTERS:
            chunks.append(current)
            overlap = current[-1]
            current = [overlap] if len(overlap) + 1 + len(line) <= MAX_CHUNK_CHARACTERS else []
        current.append(line)
    if current:
        chunks.append(current)
    return ["\n".join(chunk) for chunk in chunks]


def split_long(line: str) -> list[str]:
    return [
        line[start : start + MAX_CHUNK_CHARACTERS]
        for start in range(0, max(len(line), 1), MAX_CHUNK_CHARACTERS)
    ]
