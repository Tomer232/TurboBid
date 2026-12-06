"""find_requests (spec 015b)

Adds listing.find_requests: one "find me a car" request, its filters, language and results
(FB-2), with the indexes the rate limit counts on (FB-1). A new table only, so the previous
release keeps working (spec 011 D-5).

Revision ID: 0008
Revises: 0007
Create Date: 2026-12-06 14:00:00
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision: str = "0008"
down_revision: str | None = "0007"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.create_table(
        "find_requests",
        sa.Column("id", sa.UUID(), nullable=False),
        sa.Column("user_id", sa.UUID(), nullable=True),
        sa.Column("address_hash", sa.String(length=64), nullable=True),
        sa.Column("text", sa.Text(), nullable=False),
        sa.Column("filters", postgresql.JSONB(astext_type=sa.Text()), nullable=True),
        sa.Column("language", sa.String(length=2), nullable=True),
        sa.Column("result_ids", postgresql.JSONB(astext_type=sa.Text()), nullable=True),
        sa.Column("ranking", sa.String(length=16), nullable=True),
        sa.Column("status", sa.String(length=8), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.CheckConstraint("status IN ('ok', 'failed')", name=op.f("ck_find_requests_status")),
        sa.CheckConstraint(
            "ranking IS NULL OR ranking IN ('blended', 'trust_only')", name=op.f("ck_find_requests_ranking")
        ),
        sa.CheckConstraint("language IS NULL OR language IN ('he', 'en')", name=op.f("ck_find_requests_language")),
        sa.ForeignKeyConstraint(["user_id"], ["listing.users.id"], name=op.f("fk_find_requests_user_id_users")),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_find_requests")),
        schema="listing",
    )
    op.create_index("ix_find_requests_user", "find_requests", ["user_id", "created_at"], unique=False, schema="listing")
    op.create_index(
        "ix_find_requests_address", "find_requests", ["address_hash", "created_at"], unique=False, schema="listing"
    )


def downgrade() -> None:
    op.drop_index("ix_find_requests_address", table_name="find_requests", schema="listing")
    op.drop_index("ix_find_requests_user", table_name="find_requests", schema="listing")
    op.drop_table("find_requests", schema="listing")
