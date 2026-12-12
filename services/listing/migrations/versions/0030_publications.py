"""Add a shadow order and one atomic pair of public badges per listing."""

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects.postgresql import JSONB

revision = "0030"
down_revision = "0029"


def upgrade() -> None:
    op.create_table(
        "publications",
        sa.Column("listing_id", sa.UUID(), sa.ForeignKey("listing.listings.id"), primary_key=True),
        sa.Column("revision", sa.Integer(), nullable=False),
        sa.Column("badges", JSONB(), nullable=False),
        sa.Column("rank_key", sa.BigInteger(), nullable=False),
        sa.Column("fingerprint", sa.String(64), nullable=False),
        sa.Column("semantic_key", sa.String(64), nullable=False),
        sa.CheckConstraint(
            "jsonb_array_length(badges) = 2 AND "
            "jsonb_array_length(badges->0->'reasons') > 0 AND "
            "jsonb_array_length(badges->1->'reasons') > 0",
            name=op.f("ck_publications_pair"),
        ),
        schema="listing",
    )
    op.create_index("ix_publications_order", "publications",
                    [sa.text("rank_key DESC"), "listing_id"], schema="listing")


def downgrade() -> None:
    op.drop_table("publications", schema="listing")
