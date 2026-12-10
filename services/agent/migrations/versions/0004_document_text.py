"""Store each read document's full text and private terms (spec 043 TX-5, ADR 009).

Revision ID: 0004
Revises: 0003
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision: str = "0004"
down_revision: str | None = "0003"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

OLD_KINDS = "kind IN ('document', 'listing_card', 'model_stats')"
NEW_KINDS = "kind IN ('document', 'transcript', 'listing_card', 'model_stats')"
OLD_DOCUMENT = (
    "kind <> 'document' OR (listing_id IS NOT NULL AND document_id IS NOT NULL "
    "AND page IS NOT NULL AND position IS NOT NULL)"
)
NEW_DOCUMENT = (
    "kind NOT IN ('document', 'transcript') OR (listing_id IS NOT NULL "
    "AND document_id IS NOT NULL AND page IS NOT NULL AND position IS NOT NULL)"
)


def upgrade() -> None:
    op.create_table(
        "document_text",
        sa.Column("document_id", sa.UUID(), nullable=False),
        sa.Column("listing_id", sa.UUID(), nullable=False),
        sa.Column(
            "pages", postgresql.JSONB(), nullable=False, server_default=sa.text("'[]'::jsonb")
        ),
        sa.Column(
            "private_terms",
            postgresql.ARRAY(sa.Text()),
            nullable=False,
            server_default=sa.text("'{}'"),
        ),
        sa.Column(
            "reader_terms",
            postgresql.ARRAY(sa.Text()),
            nullable=False,
            server_default=sa.text("'{}'"),
        ),
        sa.Column("model_id", sa.String(200)),
        sa.Column(
            "created_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False
        ),
        sa.PrimaryKeyConstraint("document_id", name=op.f("pk_document_text")),
        schema="agent",
    )
    op.create_index(
        op.f("ix_document_text_listing_id"), "document_text", ["listing_id"], schema="agent"
    )
    op.drop_constraint("ck_chunks_kind", "chunks", schema="agent")
    op.create_check_constraint(op.f("ck_chunks_kind"), "chunks", NEW_KINDS, schema="agent")
    op.drop_constraint("ck_chunks_document_has_listing_and_document", "chunks", schema="agent")
    op.create_check_constraint(
        op.f("ck_chunks_document_has_listing_and_document"), "chunks", NEW_DOCUMENT, schema="agent"
    )


def downgrade() -> None:
    op.execute("DELETE FROM agent.chunks WHERE kind = 'transcript'")
    op.drop_constraint("ck_chunks_document_has_listing_and_document", "chunks", schema="agent")
    op.create_check_constraint(
        op.f("ck_chunks_document_has_listing_and_document"), "chunks", OLD_DOCUMENT, schema="agent"
    )
    op.drop_constraint("ck_chunks_kind", "chunks", schema="agent")
    op.create_check_constraint(op.f("ck_chunks_kind"), "chunks", OLD_KINDS, schema="agent")
    op.drop_index(op.f("ix_document_text_listing_id"), "document_text", schema="agent")
    op.drop_table("document_text", schema="agent")
