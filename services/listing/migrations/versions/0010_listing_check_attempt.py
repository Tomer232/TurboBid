"""listings.check_attempt (spec 017 CA-1)

Adds listing.listings.check_attempt: which submission the running check belongs to. Submit
adds one, so a check of an earlier submission can be refused. Existing rows get 0. A new
column with a server default only, so the previous release keeps working (spec 011 D-5).

Revision ID: 0010
Revises: 0009
Create Date: 2026-12-06 21:00:00
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0010"
down_revision: str | None = "0009"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column(
        "listings",
        sa.Column("check_attempt", sa.Integer(), server_default="0", nullable=False),
        schema="listing",
    )


def downgrade() -> None:
    op.drop_column("listings", "check_attempt", schema="listing")
