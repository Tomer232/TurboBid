"""Document chunks (R-2): store and delete the chunks of one document."""

from __future__ import annotations

import uuid
from collections import defaultdict

from fastapi import APIRouter, Request, Response
from sqlalchemy import delete, select
from sqlalchemy.orm import Session
from tb_common.errors import ProblemError
from tb_common.openapi import errors

from agent.bedrock import BedrockClient
from agent.chunking import cut_document
from agent.corpus import check_corpus_model, record_corpus_model
from agent.db import DB, lock_for_transaction
from agent.models import Chunk, ChunkKind
from agent.problems import EMBEDDING_ERROR_CODES
from agent.schemas import DocumentIn, DocumentStored, DocumentType

router = APIRouter(tags=["chunks"])


@router.put(
    "/chunks/documents/{document_id}",
    response_model=DocumentStored,
    responses=errors(*EMBEDDING_ERROR_CODES, (422, "document_type_not_chunked")),
)
def put_document_chunks(
    document_id: uuid.UUID, body: DocumentIn, request: Request, db: DB
) -> DocumentStored:
    """R-2: replace all chunks of this document. Safe to repeat (NF-6)."""
    if body.document_type == DocumentType.vehicle_licence:
        raise ProblemError(
            422,
            "document_type_not_chunked",
            "The vehicle licence is stored as facts, not as chunks.",
        )
    return store_document(db, request.app.state.bedrock, document_id, body)


@router.delete("/chunks/documents/{document_id}", status_code=204)
def delete_document_chunks(document_id: uuid.UUID, db: DB) -> Response:
    """R-2.e: remove every chunk of this document; none stored is not an error."""
    remove_document(db, document_id)
    return Response(status_code=204)


def remove_document(db: Session, document_id: uuid.UUID) -> None:
    with db.begin():
        db.execute(delete(Chunk).where(Chunk.document_id == document_id))


def store_document(
    db: Session, bedrock: BedrockClient, document_id: uuid.UUID, document: DocumentIn
) -> DocumentStored:
    """R-2.d: in one transaction, keep the rows whose embedded text is unchanged, embed only
    the new pieces and delete the rest. A failed embedding leaves the old chunks as they
    were (NF-3)."""
    pieces = cut_document(document)
    trace_metadata = {"listing_id": str(document.listing_id), "document_id": str(document_id)}
    with db.begin():
        lock_for_transaction(db, f"document:{document_id}")
        check_corpus_model(db, bedrock.model)
        unused_rows: defaultdict[str, list[Chunk]] = defaultdict(list)
        for row in db.scalars(
            select(Chunk).where(Chunk.document_id == document_id).order_by(Chunk.position)
        ):
            unused_rows[row.embedded_text].append(row)
        new_vectors: dict[str, list[float]] = {}
        for piece in pieces:
            if unused_rows[piece.embedded_text]:
                row = unused_rows[piece.embedded_text].pop(0)
                row.listing_id = document.listing_id
                row.page = piece.page
                row.position = piece.position
                continue
            if piece.embedded_text not in new_vectors:
                new_vectors[piece.embedded_text] = bedrock.embed(
                    piece.embedded_text, trace_metadata
                ).vector
            db.add(
                Chunk(
                    kind=ChunkKind.document,
                    listing_id=document.listing_id,
                    document_id=document_id,
                    page=piece.page,
                    position=piece.position,
                    text=piece.text,
                    embedded_text=piece.embedded_text,
                    embedding=new_vectors[piece.embedded_text],
                    embedding_model_id=bedrock.model.model_id,
                )
            )
        for rows in unused_rows.values():
            for row in rows:
                db.delete(row)
        if pieces:
            record_corpus_model(db, bedrock.model)
    return DocumentStored(chunks=len(pieces), embedded=len(new_vectors))
