"""Document chunks (R-2): store and delete the chunks of one document."""

from __future__ import annotations

import uuid
from collections import defaultdict
from dataclasses import dataclass
from typing import Annotated

from fastapi import APIRouter, Query, Response
from sqlalchemy import delete, or_, select
from sqlalchemy.orm import Session
from tb_common.errors import ProblemError
from tb_common.openapi import errors

from agent.bedrock import BedrockClient
from agent.chunking import DocumentPiece
from agent.corpus import check_corpus_model, record_corpus_model
from agent.db import DB, lock_for_transaction
from agent.models import Chunk, ChunkKind, DocumentChunkState, DocumentText

router = APIRouter(tags=["chunks"])


@dataclass(frozen=True)
class DocumentRevision:
    attempt: int
    revision: uuid.UUID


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
    """Remove a document (with its text and transcript chunks, 043 RT-1), or retain the
    accepted revision and any later attempts of its fact chunks."""
    if document_check_attempt is None and revision is None:
        remove_document(db, document_id)
    elif document_check_attempt is not None and revision is not None:
        prune_document(db, document_id, DocumentRevision(document_check_attempt, revision))
    else:
        raise ProblemError(422, "validation_error", "Supply both the check attempt and revision.")
    return Response(status_code=204)


def remove_document(db: Session, document_id: uuid.UUID) -> None:
    """RT-1: a removed document loses every chunk, its text and its private terms."""
    with db.begin():
        lock_for_transaction(db, f"document:{document_id}")
        db.merge(DocumentChunkState(document_id=document_id, pruned_through_attempt=None))
        db.execute(delete(Chunk).where(Chunk.document_id == document_id))
        db.execute(delete(DocumentText).where(DocumentText.document_id == document_id))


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
                Chunk.kind == ChunkKind.document,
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
            delete(Chunk).where(
                Chunk.document_id == document_id,
                Chunk.kind == ChunkKind.document,
                Chunk.document_revision.is_(None),
            )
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
    listing_id: uuid.UUID,
    pieces: list[DocumentPiece],
    revision: DocumentRevision | None = None,
) -> None:
    """Reuse unchanged embeddings and stage managed revisions without mutating prior chunks."""
    trace_metadata = {"listing_id": str(listing_id), "document_id": str(document_id)}
    with db.begin():
        lock_for_transaction(db, f"document:{document_id}")
        if revision_was_pruned(db, document_id, revision):
            return
        check_corpus_model(db, bedrock.model)
        unused_rows: defaultdict[str, list[Chunk]] = defaultdict(list)
        existing_vectors: dict[str, list[float]] = {}
        for row in db.scalars(
            select(Chunk)
            .where(Chunk.document_id == document_id, Chunk.kind == ChunkKind.document)
            .order_by(Chunk.position)
        ):
            if revision is None and row.document_revision is None:
                unused_rows[row.embedded_text].append(row)
            existing_vectors[row.embedded_text] = row.embedding
        for piece in pieces:
            if unused_rows[piece.embedded_text]:
                row = unused_rows[piece.embedded_text].pop(0)
                row.listing_id = listing_id
                row.page = piece.page
                row.position = piece.position
                continue
            if piece.embedded_text not in existing_vectors:
                existing_vectors[piece.embedded_text] = bedrock.embed(
                    piece.embedded_text, trace_metadata
                ).vector
            db.add(
                Chunk(
                    kind=ChunkKind.document,
                    listing_id=listing_id,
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
