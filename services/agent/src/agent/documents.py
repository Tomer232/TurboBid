"""Document chunks (R-2): store and delete the chunks of one document."""

from __future__ import annotations

import uuid
from collections import defaultdict
from dataclasses import dataclass
from typing import Annotated

from fastapi import APIRouter, Query, Request, Response
from sqlalchemy import delete, or_, select
from sqlalchemy.orm import Session
from tb_common.errors import ProblemError
from tb_common.openapi import errors

from agent.bedrock import BedrockClient
from agent.chunking import cut_document
from agent.corpus import check_corpus_model, record_corpus_model
from agent.db import DB, lock_for_transaction
from agent.models import Chunk, ChunkKind, DocumentChunkState
from agent.problems import EMBEDDING_ERROR_CODES
from agent.schemas import DocumentIn, DocumentStored, DocumentType

router = APIRouter(tags=["chunks"])


@dataclass(frozen=True)
class DocumentRevision:
    attempt: int
    revision: uuid.UUID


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


@router.delete(
    "/chunks/documents/{document_id}",
    status_code=204,
    responses=errors((422, "validation_error")),
)
def delete_document_chunks(
    document_id: uuid.UUID,
    db: DB,
    document_check_attempt: Annotated[int | None, Query(ge=1, le=2_147_483_647)] = None,
    revision: uuid.UUID | None = None,
) -> Response:
    """Remove a document or retain the accepted revision and any later attempts."""
    if document_check_attempt is None and revision is None:
        remove_document(db, document_id)
    elif document_check_attempt is not None and revision is not None:
        prune_document(db, document_id, DocumentRevision(document_check_attempt, revision))
    else:
        raise ProblemError(422, "validation_error", "Supply both the check attempt and revision.")
    return Response(status_code=204)


def remove_document(db: Session, document_id: uuid.UUID) -> None:
    with db.begin():
        lock_for_transaction(db, f"document:{document_id}")
        db.merge(DocumentChunkState(document_id=document_id, pruned_through_attempt=None))
        db.execute(delete(Chunk).where(Chunk.document_id == document_id))


def prune_document(db: Session, document_id: uuid.UUID, accepted: DocumentRevision) -> None:
    with db.begin():
        lock_for_transaction(db, f"document:{document_id}")
        if revision_was_pruned(db, document_id, accepted):
            return
        db.merge(
            DocumentChunkState(document_id=document_id, pruned_through_attempt=accepted.attempt)
        )
        db.execute(
            delete(Chunk).where(
                Chunk.document_id == document_id,
                or_(
                    Chunk.document_check_attempt.is_(None),
                    Chunk.document_check_attempt <= accepted.attempt,
                ),
                Chunk.document_revision.is_distinct_from(accepted.revision),
            )
        )


def clear_legacy_chunks(db: Session, document_id: uuid.UUID) -> None:
    """Legacy reads can clear their own chunks while a replacement is being staged."""
    with db.begin():
        lock_for_transaction(db, f"document:{document_id}")
        db.execute(
            delete(Chunk).where(Chunk.document_id == document_id, Chunk.document_revision.is_(None))
        )


def revision_was_pruned(
    db: Session, document_id: uuid.UUID, revision: DocumentRevision | None
) -> bool:
    state = db.get(DocumentChunkState, document_id)
    return state is not None and (
        state.pruned_through_attempt is None
        or revision is None
        or revision.attempt <= state.pruned_through_attempt
    )


def store_document(
    db: Session,
    bedrock: BedrockClient,
    document_id: uuid.UUID,
    document: DocumentIn,
    revision: DocumentRevision | None = None,
) -> DocumentStored:
    """Reuse unchanged embeddings and stage managed revisions without mutating prior chunks."""
    pieces = cut_document(document)
    trace_metadata = {"listing_id": str(document.listing_id), "document_id": str(document_id)}
    with db.begin():
        lock_for_transaction(db, f"document:{document_id}")
        if revision_was_pruned(db, document_id, revision):
            return DocumentStored(chunks=0, embedded=0)
        check_corpus_model(db, bedrock.model)
        unused_rows: defaultdict[str, list[Chunk]] = defaultdict(list)
        existing_vectors: dict[str, list[float]] = {}
        for row in db.scalars(
            select(Chunk).where(Chunk.document_id == document_id).order_by(Chunk.position)
        ):
            if revision is None and row.document_revision is None:
                unused_rows[row.embedded_text].append(row)
            existing_vectors[row.embedded_text] = row.embedding
        embedded = 0
        for piece in pieces:
            if unused_rows[piece.embedded_text]:
                row = unused_rows[piece.embedded_text].pop(0)
                row.listing_id = document.listing_id
                row.page = piece.page
                row.position = piece.position
                continue
            if piece.embedded_text not in existing_vectors:
                existing_vectors[piece.embedded_text] = bedrock.embed(
                    piece.embedded_text, trace_metadata
                ).vector
                embedded += 1
            db.add(
                Chunk(
                    kind=ChunkKind.document,
                    listing_id=document.listing_id,
                    document_id=document_id,
                    document_check_attempt=revision.attempt if revision else None,
                    document_revision=revision.revision if revision else None,
                    page=piece.page,
                    position=piece.position,
                    text=piece.text,
                    embedded_text=piece.embedded_text,
                    embedding=existing_vectors[piece.embedded_text],
                    embedding_model_id=bedrock.model.model_id,
                )
            )
        for rows in unused_rows.values():
            for row in rows:
                db.delete(row)
        if pieces:
            record_corpus_model(db, bedrock.model)
    return DocumentStored(chunks=len(pieces), embedded=embedded)
