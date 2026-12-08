"""Tables owned by agent-service: schema `agent`."""

from __future__ import annotations

import enum
import uuid
from datetime import datetime

from pgvector.sqlalchemy import VECTOR
from sqlalchemy import (
    CheckConstraint,
    Computed,
    DateTime,
    Index,
    Integer,
    MetaData,
    SmallInteger,
    String,
    Text,
    func,
)
from sqlalchemy import (
    text as sql_text,
)
from sqlalchemy.dialects.postgresql import TSVECTOR, UUID
from sqlalchemy.orm import DeclarativeBase, Mapped, mapped_column

AGENT_SCHEMA = "agent"
# Titan Embed v2 and Cohere Embed v4 both give 1024 dimensions (R-3.a, R-3.c).
VECTOR_DIMENSION = 1024

NAMING = {
    "ix": "ix_%(table_name)s_%(column_0_N_name)s",
    "uq": "uq_%(table_name)s_%(column_0_N_name)s",
    "ck": "ck_%(table_name)s_%(constraint_name)s",
    "fk": "fk_%(table_name)s_%(column_0_name)s_%(referred_table_name)s",
    "pk": "pk_%(table_name)s",
}


class Base(DeclarativeBase):
    metadata = MetaData(naming_convention=NAMING, schema=AGENT_SCHEMA)


class ChunkKind(enum.StrEnum):
    document = "document"
    listing_card = "listing_card"
    model_stats = "model_stats"


class Chunk(Base):
    """R-1: one retrievable piece of text, of one of three kinds."""

    __tablename__ = "chunks"

    id: Mapped[uuid.UUID] = mapped_column(UUID, primary_key=True, default=uuid.uuid4)
    kind: Mapped[str] = mapped_column(String(16))
    listing_id: Mapped[uuid.UUID | None] = mapped_column(UUID)
    document_id: Mapped[uuid.UUID | None] = mapped_column(UUID)
    document_check_attempt: Mapped[int | None] = mapped_column(Integer)
    document_revision: Mapped[uuid.UUID | None] = mapped_column(UUID)
    page: Mapped[int | None] = mapped_column(Integer)
    position: Mapped[int | None] = mapped_column(Integer)
    make_code: Mapped[str | None] = mapped_column(String(20))
    model_code: Mapped[str | None] = mapped_column(String(20))
    year: Mapped[int | None] = mapped_column(SmallInteger)
    text: Mapped[str] = mapped_column(Text)
    embedded_text: Mapped[str] = mapped_column(Text)
    # No vector index on purpose: every search ranks one listing's chunks or at most 200
    # cards by an exact scan. An approximate index (HNSW, IVFFlat) filters after its scan
    # and can silently return fewer candidates than exist.
    embedding: Mapped[list[float]] = mapped_column(VECTOR(VECTOR_DIMENSION))
    # The model that produced `embedding`, so an interrupted re-embed resumes where it
    # stopped (R-3.c).
    embedding_model_id: Mapped[str] = mapped_column(String(200))
    search_vector: Mapped[str] = mapped_column(
        TSVECTOR, Computed("to_tsvector('simple'::regconfig, embedded_text)", persisted=True)
    )
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())

    __table_args__ = (
        CheckConstraint("kind IN ('document', 'listing_card', 'model_stats')", name="kind"),
        CheckConstraint(
            "kind <> 'document' OR (listing_id IS NOT NULL AND document_id IS NOT NULL "
            "AND page IS NOT NULL AND position IS NOT NULL)",
            name="document_has_listing_and_document",
        ),
        CheckConstraint(
            "kind <> 'listing_card' OR listing_id IS NOT NULL", name="card_has_listing"
        ),
        CheckConstraint(
            "kind <> 'model_stats' OR (listing_id IS NULL AND make_code IS NOT NULL "
            "AND model_code IS NOT NULL AND year IS NOT NULL)",
            name="model_stats_has_key_and_no_listing",
        ),
        Index(
            "uq_chunks_one_card_per_listing",
            "listing_id",
            unique=True,
            postgresql_where=sql_text("kind = 'listing_card'"),
        ),
        Index(
            "uq_chunks_one_stats_per_model",
            "make_code",
            "model_code",
            "year",
            unique=True,
            postgresql_where=sql_text("kind = 'model_stats'"),
        ),
        Index("ix_chunks_listing_id_kind", "listing_id", "kind"),
        Index("ix_chunks_document_id", "document_id"),
        Index("ix_chunks_search_vector", "search_vector", postgresql_using="gin"),
    )


class CorpusEmbedding(Base):
    """R-3.b: the one model id and dimension the whole corpus is embedded with."""

    __tablename__ = "corpus_embedding"

    id: Mapped[int] = mapped_column(SmallInteger, primary_key=True, default=1)
    model_id: Mapped[str] = mapped_column(String(200))
    dimension: Mapped[int] = mapped_column(Integer)
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), onupdate=func.now()
    )

    __table_args__ = (CheckConstraint("id = 1", name="single_row"),)


class DocumentChunkState(Base):
    """Fence revisions whose listing acceptance has been cleaned up, or a removed document."""

    __tablename__ = "document_chunk_state"

    document_id: Mapped[uuid.UUID] = mapped_column(UUID, primary_key=True)
    # A row with no attempt is a tombstone for a removed document.
    pruned_through_attempt: Mapped[int | None] = mapped_column(Integer)
