"""Count private auction answers toward question limits."""

import sqlalchemy as sa
from alembic import op

revision = "0032"
down_revision = "0031"


def upgrade() -> None:
    op.create_table(
        "auction_requests",
        sa.Column("id", sa.UUID(), primary_key=True),
        sa.Column("user_id", sa.UUID(), sa.ForeignKey("listing.users.id"), nullable=False),
        sa.Column("listing_id", sa.UUID(), sa.ForeignKey("listing.listings.id"), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        schema="listing",
    )
    op.create_index(
        "ix_auction_requests_user", "auction_requests", ["user_id", "created_at"], schema="listing"
    )


def downgrade() -> None:
    op.drop_table("auction_requests", schema="listing")
