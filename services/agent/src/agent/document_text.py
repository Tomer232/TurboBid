"""Stored document text and private terms (spec 043 TX-5, RT-1, RT-2, ADR 009).

The raw pages never leave this service: no route returns them (GD-6). The private terms are
read only to feed the guard.
"""

from __future__ import annotations

import uuid
from collections.abc import Iterable

from fastapi import APIRouter, Response
from sqlalchemy import delete, select
from sqlalchemy.orm import Session
from tb_common.private_text import guard_text

from agent.db import DB, lock_for_transaction
from agent.models import Chunk, ChunkKind, DocumentText

router = APIRouter(tags=["documents"])


@router.delete("/listings/{listing_id}/document-text", status_code=204)
def delete_listing_text(listing_id: uuid.UUID, db: DB) -> Response:
    """RT-2: a closed listing keeps its facts, fact chunks and badges, but not its document
    text, private terms or transcript chunks."""
    with db.begin():
        db.execute(delete(DocumentText).where(DocumentText.listing_id == listing_id))
        db.execute(
            delete(Chunk).where(Chunk.listing_id == listing_id, Chunk.kind == ChunkKind.transcript)
        )
    return Response(status_code=204)


def store_reader_terms(
    db: Session, document_id: uuid.UUID, listing_id: uuid.UUID, terms: list[str]
) -> None:
    """TX-5: the reader's personal details join the document's private terms. Until the
    document is transcribed they are its only terms."""
    with db.begin():
        lock_for_transaction(db, f"document:{document_id}")
        row = db.get(DocumentText, document_id)
        if row is None:
            db.add(
                DocumentText(
                    document_id=document_id,
                    listing_id=listing_id,
                    pages=[],
                    private_terms=sorted(set(terms)),
                    reader_terms=sorted(set(terms)),
                )
            )
            return
        row.private_terms = sorted({*row.private_terms, *terms})
        row.reader_terms = sorted(set(terms))


def listing_private_terms(db: Session, listing_id: uuid.UUID) -> list[str]:
    """GD-2.1: every private term stored for the listing's documents."""
    rows = db.scalars(
        select(DocumentText.private_terms).where(DocumentText.listing_id == listing_id)
    )
    return sorted({term for terms in rows for term in terms})


class ListingGuard:
    """The guard bound to one listing's private terms and kept values (GD-4b, GD-4c, TR-2)."""

    def __init__(self, private_terms: Iterable[str], kept_values: Iterable[str]) -> None:
        self.private_terms = tuple(private_terms)
        self.kept_values = tuple(kept_values)

    def text(self, text: str) -> str:
        return guard_text(text, self.private_terms, self.kept_values)

    def chunk_text(self, kind: str, text: str) -> str:
        """GD-4b: document text is guarded; registry statistics and cards are not document
        text and are left as they are."""
        return self.text(text) if kind in DOCUMENT_CHUNK_KINDS else text


DOCUMENT_CHUNK_KINDS = {ChunkKind.document, ChunkKind.transcript}
