"""Forget a listing its seller deleted: every chunk and document text stored for it."""

from __future__ import annotations

import uuid

from fastapi import APIRouter, Response
from sqlalchemy import delete, select, union
from sqlalchemy.orm import Session

from agent.db import DB
from agent.documents import remove_document
from agent.models import Chunk, DocumentText

router = APIRouter(tags=["listings"])


@router.delete("/listings/{listing_id}", status_code=204)
def delete_listing_data(listing_id: uuid.UUID, db: DB) -> Response:
    """Each document goes as on a document delete, leaving the tombstone that stops a read
    still in flight from storing it again (RT-1); then the card and anything left. Twice is
    harmless."""
    for document_id in listing_document_ids(db, listing_id):
        remove_document(db, document_id)
    with db.begin():
        db.execute(delete(Chunk).where(Chunk.listing_id == listing_id))
        db.execute(delete(DocumentText).where(DocumentText.listing_id == listing_id))
    return Response(status_code=204)


def listing_document_ids(db: Session, listing_id: uuid.UUID) -> list[uuid.UUID]:
    with db.begin():
        chunk_documents = select(Chunk.document_id).where(
            Chunk.listing_id == listing_id, Chunk.document_id.is_not(None)
        )
        text_documents = select(DocumentText.document_id).where(
            DocumentText.listing_id == listing_id
        )
        return list(db.scalars(union(chunk_documents, text_documents)))
