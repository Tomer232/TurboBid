"""questions (spec 008a)

Adds listing.questions: a buyer's question on a listing, its answer and the seller's reply.

Revision ID: 0006
Revises: 0005
Create Date: 2026-12-04 12:00:00
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision: str = "0006"
down_revision: str | None = "0005"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

STATUSES = "'pending', 'answered', 'not_provided', 'declined', 'failed', 'answered_by_seller'"
DOCUMENT_TYPES = (
    "'vehicle_licence', 'claims_report', 'lien_report', 'inspection_report', "
    "'garage_invoice', 'odometer_photo', 'other'"
)


def upgrade() -> None:
    op.create_table(
        "questions",
        sa.Column("id", sa.UUID(), nullable=False),
        sa.Column("listing_id", sa.UUID(), nullable=False),
        sa.Column("asker_id", sa.UUID(), nullable=False),
        sa.Column("text", sa.Text(), nullable=False),
        sa.Column("language", sa.String(length=2), nullable=False),
        sa.Column("status", sa.String(length=24), nullable=False),
        sa.Column("sentences", postgresql.JSONB(astext_type=sa.Text()), server_default=sa.text("'[]'::jsonb"), nullable=False),
        sa.Column("suggested_document_type", sa.String(length=24), nullable=True),
        sa.Column("seller_reply", sa.Text(), nullable=True),
        sa.Column("seller_replied_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.text("now()"), nullable=False),
        sa.Column("answered_at", sa.DateTime(timezone=True), nullable=True),
        sa.CheckConstraint(f"status IN ({STATUSES})", name=op.f("ck_questions_status")),
        sa.CheckConstraint("language IN ('he', 'en')", name=op.f("ck_questions_language")),
        sa.CheckConstraint(
            f"suggested_document_type IS NULL OR suggested_document_type IN ({DOCUMENT_TYPES})",
            name=op.f("ck_questions_suggested_document_type"),
        ),
        sa.ForeignKeyConstraint(["listing_id"], ["listing.listings.id"], name=op.f("fk_questions_listing_id_listings")),
        sa.ForeignKeyConstraint(["asker_id"], ["listing.users.id"], name=op.f("fk_questions_asker_id_users")),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_questions")),
        schema="listing",
    )
    op.create_index("ix_questions_listing", "questions", ["listing_id", "created_at"], unique=False, schema="listing")
    op.create_index(
        "ix_questions_asker", "questions", ["asker_id", "listing_id", "created_at"], unique=False, schema="listing"
    )


def downgrade() -> None:
    op.drop_index("ix_questions_asker", table_name="questions", schema="listing")
    op.drop_index("ix_questions_listing", table_name="questions", schema="listing")
    op.drop_table("questions", schema="listing")
