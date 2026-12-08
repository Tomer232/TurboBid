"""sell_requests (spec 024b)

Adds listing.sell_requests: one row per sell chat turn or plate photo, for the hourly limit
(SL-7). A new table only, so the previous release keeps working (spec 011 D-5).

Revision ID: 0013
Revises: 0012
Create Date: 2026-12-08 12:00:00
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0013"
down_revision: str | None = "0012"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.create_table(
        "sell_requests",
        sa.Column("id", sa.UUID(), nullable=False),
        sa.Column("user_id", sa.UUID(), nullable=False),
        sa.Column("kind", sa.String(length=8), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.CheckConstraint("kind IN ('turn', 'photo')", name=op.f("ck_sell_requests_kind")),
        sa.ForeignKeyConstraint(
            ["user_id"], ["listing.users.id"], name=op.f("fk_sell_requests_user_id_users")
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_sell_requests")),
        schema="listing",
    )
    op.create_index(
        "ix_sell_requests_user",
        "sell_requests",
        ["user_id", "created_at"],
        unique=False,
        schema="listing",
    )


def downgrade() -> None:
    op.drop_index("ix_sell_requests_user", table_name="sell_requests", schema="listing")
    op.drop_table("sell_requests", schema="listing")
