"""documents.check_status (spec 016a CP-1)

Adds listing.documents.check_status: where each document is in the current check
(`pending`, `reading`, `done`, `failed`). Existing rows get `done`, so a live listing reads
as finished. A new column with a server default only, so the previous release keeps
working (spec 011 D-5).

Revision ID: 0009
Revises: 0008
Create Date: 2026-12-06 18:00:00
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0009"
down_revision: str | None = "0008"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column(
        "documents",
        sa.Column("check_status", sa.String(length=8), server_default="done", nullable=False),
        schema="listing",
    )
    op.create_check_constraint(
        op.f("ck_documents_check_status"),
        "documents",
        "check_status IN ('pending', 'reading', 'done', 'failed')",
        schema="listing",
    )


def downgrade() -> None:
    op.drop_constraint(op.f("ck_documents_check_status"), "documents", schema="listing")
    op.drop_column("documents", "check_status", schema="listing")
