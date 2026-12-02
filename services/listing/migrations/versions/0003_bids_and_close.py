"""bids and close (spec 002)

Adds listing.bids and the bid and close columns on listing.listings.

Revision ID: 0003
Revises: 0002
Create Date: 2026-12-02 16:00:00
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0003"
down_revision: str | None = "0002"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

OUTCOMES = "'sold', 'reserve_not_met', 'no_bids'"


def upgrade() -> None:
    op.add_column("listings", sa.Column("current_price", sa.BigInteger(), nullable=True), schema="listing")
    op.add_column(
        "listings",
        sa.Column("bid_count", sa.Integer(), server_default=sa.text("0"), nullable=False),
        schema="listing",
    )
    for column in ("highest_bidder_id", "winner_id"):
        op.add_column("listings", sa.Column(column, sa.UUID(), nullable=True), schema="listing")
        op.create_foreign_key(
            op.f(f"fk_listings_{column}_users"),
            "listings",
            "users",
            [column],
            ["id"],
            source_schema="listing",
            referent_schema="listing",
        )
    op.add_column("listings", sa.Column("final_price", sa.BigInteger(), nullable=True), schema="listing")
    op.add_column("listings", sa.Column("outcome", sa.String(length=16), nullable=True), schema="listing")
    op.add_column(
        "listings", sa.Column("closed_at", sa.DateTime(timezone=True), nullable=True), schema="listing"
    )
    op.create_check_constraint(
        op.f("ck_listings_outcome"), "listings", f"outcome IS NULL OR outcome IN ({OUTCOMES})", schema="listing"
    )
    op.create_check_constraint(
        op.f("ck_listings_bid_count"), "listings", "bid_count >= 0", schema="listing"
    )
    # GET /internal/v1/listings/due: live listings by end time.
    op.create_index(
        "ix_listings_live_ends_at",
        "listings",
        ["ends_at"],
        unique=False,
        schema="listing",
        postgresql_where=sa.text("status = 'live'"),
    )

    op.create_table(
        "bids",
        sa.Column("id", sa.UUID(), nullable=False),
        sa.Column("listing_id", sa.UUID(), nullable=False),
        sa.Column("bidder_id", sa.UUID(), nullable=False),
        sa.Column("amount", sa.BigInteger(), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.text("now()"), nullable=False),
        sa.CheckConstraint("amount >= 1", name=op.f("ck_bids_amount")),
        sa.ForeignKeyConstraint(["listing_id"], ["listing.listings.id"], name=op.f("fk_bids_listing_id_listings")),
        sa.ForeignKeyConstraint(["bidder_id"], ["listing.users.id"], name=op.f("fk_bids_bidder_id_users")),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_bids")),
        schema="listing",
    )
    op.create_index("ix_bids_listing", "bids", ["listing_id", "created_at"], unique=False, schema="listing")
    op.create_index("ix_bids_bidder", "bids", ["bidder_id", "listing_id"], unique=False, schema="listing")


def downgrade() -> None:
    op.drop_index("ix_bids_bidder", table_name="bids", schema="listing")
    op.drop_index("ix_bids_listing", table_name="bids", schema="listing")
    op.drop_table("bids", schema="listing")
    op.drop_index(
        "ix_listings_live_ends_at",
        table_name="listings",
        schema="listing",
        postgresql_where=sa.text("status = 'live'"),
    )
    op.drop_constraint(op.f("ck_listings_bid_count"), "listings", schema="listing", type_="check")
    op.drop_constraint(op.f("ck_listings_outcome"), "listings", schema="listing", type_="check")
    for column in ("closed_at", "outcome", "final_price"):
        op.drop_column("listings", column, schema="listing")
    for column in ("winner_id", "highest_bidder_id"):
        op.drop_constraint(op.f(f"fk_listings_{column}_users"), "listings", schema="listing", type_="foreignkey")
        op.drop_column("listings", column, schema="listing")
    op.drop_column("listings", "bid_count", schema="listing")
    op.drop_column("listings", "current_price", schema="listing")
