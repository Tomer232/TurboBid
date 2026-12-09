"""removed questions and edited replies (spec 033)

QM-2: a removed question keeps its row, marked with when and by whom. QM-7: an edited reply
keeps its first reply time and records the last edit. Only nullable columns are added, so
existing questions stay as they are; the downgrade drops them.

Revision ID: 0019
Revises: 0018
Create Date: 2026-12-09 10:00:00
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0019"
down_revision: str | None = "0018"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column(
        "questions",
        sa.Column("removed_at", sa.DateTime(timezone=True), nullable=True),
        schema="listing",
    )
    op.add_column(
        "questions",
        sa.Column("removed_by", sa.UUID(), nullable=True),
        schema="listing",
    )
    op.create_foreign_key(
        op.f("fk_questions_removed_by_users"),
        "questions",
        "users",
        ["removed_by"],
        ["id"],
        source_schema="listing",
        referent_schema="listing",
    )
    op.add_column(
        "questions",
        sa.Column("seller_reply_edited_at", sa.DateTime(timezone=True), nullable=True),
        schema="listing",
    )


def downgrade() -> None:
    op.drop_column("questions", "seller_reply_edited_at", schema="listing")
    op.drop_constraint(
        op.f("fk_questions_removed_by_users"), "questions", schema="listing", type_="foreignkey"
    )
    op.drop_column("questions", "removed_by", schema="listing")
    op.drop_column("questions", "removed_at", schema="listing")
