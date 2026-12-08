"""Cache current exterior paint review evidence (C-20, spec 029)."""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects.postgresql import JSONB

revision: str = "0016"
down_revision: str | None = "0015"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.create_table(
        "listing_colour_reviews",
        sa.Column("listing_id", sa.UUID(), nullable=False),
        sa.Column("evidence", JSONB(), nullable=False),
        sa.Column("review", JSONB(), nullable=True),
        sa.Column("attempted_at", sa.DateTime(timezone=True), nullable=False),
        sa.ForeignKeyConstraint(
            ["listing_id"], ["listing.listings.id"], ondelete="CASCADE",
            name=op.f("fk_listing_colour_reviews_listing_id_listings"),
        ),
        sa.PrimaryKeyConstraint("listing_id", name=op.f("pk_listing_colour_reviews")),
        schema="listing",
    )


def downgrade() -> None:
    op.drop_table("listing_colour_reviews", schema="listing")
