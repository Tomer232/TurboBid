"""chunks and corpus_embedding (spec 004)

Creates agent.chunks (three kinds, vector and full-text columns and indexes) and
agent.corpus_embedding. Needs the `vector` extension: where the role running this may not
create extensions, a superuser creates it once per database first (NF-41, see the README).

Revision ID: 0001
Revises:
Create Date: 2026-12-03 12:00:00
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op
from pgvector.sqlalchemy import VECTOR
from sqlalchemy.dialects import postgresql

revision: str = "0001"
down_revision: str | None = None
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.execute("CREATE EXTENSION IF NOT EXISTS vector")
    op.create_table(
        "chunks",
        sa.Column("id", sa.UUID(), nullable=False),
        sa.Column("kind", sa.String(length=16), nullable=False),
        sa.Column("listing_id", sa.UUID(), nullable=True),
        sa.Column("document_id", sa.UUID(), nullable=True),
        sa.Column("page", sa.Integer(), nullable=True),
        sa.Column("position", sa.Integer(), nullable=True),
        sa.Column("make_code", sa.String(length=20), nullable=True),
        sa.Column("model_code", sa.String(length=20), nullable=True),
        sa.Column("year", sa.SmallInteger(), nullable=True),
        sa.Column("text", sa.Text(), nullable=False),
        sa.Column("embedded_text", sa.Text(), nullable=False),
        sa.Column("embedding", VECTOR(1024), nullable=False),
        sa.Column("embedding_model_id", sa.String(length=200), nullable=False),
        sa.Column(
            "search_vector",
            postgresql.TSVECTOR(),
            sa.Computed("to_tsvector('simple'::regconfig, embedded_text)", persisted=True),
            nullable=False,
        ),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.text("now()"), nullable=False),
        sa.CheckConstraint("kind IN ('document', 'listing_card', 'model_stats')", name=op.f("ck_chunks_kind")),
        sa.CheckConstraint(
            "kind <> 'document' OR (listing_id IS NOT NULL AND document_id IS NOT NULL AND page IS NOT NULL AND position IS NOT NULL)",
            name=op.f("ck_chunks_document_has_listing_and_document"),
        ),
        sa.CheckConstraint("kind <> 'listing_card' OR listing_id IS NOT NULL", name=op.f("ck_chunks_card_has_listing")),
        sa.CheckConstraint(
            "kind <> 'model_stats' OR (listing_id IS NULL AND make_code IS NOT NULL AND model_code IS NOT NULL AND year IS NOT NULL)",
            name=op.f("ck_chunks_model_stats_has_key_and_no_listing"),
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_chunks")),
        schema="agent",
    )
    op.create_index(
        "uq_chunks_one_card_per_listing",
        "chunks",
        ["listing_id"],
        unique=True,
        schema="agent",
        postgresql_where=sa.text("kind = 'listing_card'"),
    )
    op.create_index(
        "uq_chunks_one_stats_per_model",
        "chunks",
        ["make_code", "model_code", "year"],
        unique=True,
        schema="agent",
        postgresql_where=sa.text("kind = 'model_stats'"),
    )
    op.create_index("ix_chunks_listing_id_kind", "chunks", ["listing_id", "kind"], schema="agent")
    op.create_index("ix_chunks_document_id", "chunks", ["document_id"], schema="agent")
    op.create_index(
        "ix_chunks_embedding",
        "chunks",
        ["embedding"],
        schema="agent",
        postgresql_using="hnsw",
        postgresql_with={"m": 16, "ef_construction": 64},
        postgresql_ops={"embedding": "vector_cosine_ops"},
    )
    op.create_index("ix_chunks_search_vector", "chunks", ["search_vector"], schema="agent", postgresql_using="gin")
    op.create_table(
        "corpus_embedding",
        sa.Column("id", sa.SmallInteger(), nullable=False),
        sa.Column("model_id", sa.String(length=200), nullable=False),
        sa.Column("dimension", sa.Integer(), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), server_default=sa.text("now()"), nullable=False),
        sa.CheckConstraint("id = 1", name=op.f("ck_corpus_embedding_single_row")),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_corpus_embedding")),
        schema="agent",
    )


def downgrade() -> None:
    # The `vector` extension stays: it belongs to the database, not to this service.
    op.drop_table("corpus_embedding", schema="agent")
    op.drop_table("chunks", schema="agent")
