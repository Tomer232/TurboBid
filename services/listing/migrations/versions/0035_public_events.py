"""The committed public change feed: events in commit order and their cursor (056 Demo F)."""

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects.postgresql import JSONB

revision = "0035"
down_revision = "0034"


def upgrade() -> None:
    op.create_table(
        "public_event_cursor",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column("position", sa.BigInteger(), nullable=False),
        sa.Column("pruned_through", sa.BigInteger(), nullable=False),
        sa.CheckConstraint("id = 1", name=op.f("ck_public_event_cursor_single_row")),
        schema="listing",
    )
    op.execute(
        "INSERT INTO listing.public_event_cursor (id, position, pruned_through) VALUES (1, 0, 0)"
    )
    op.create_table(
        "public_events",
        sa.Column("position", sa.BigInteger(), primary_key=True, autoincrement=False),
        sa.Column("event_type", sa.String(16), nullable=False),
        sa.Column(
            "listing_id",
            sa.UUID(),
            sa.ForeignKey("listing.listings.id", name="fk_public_events_listing_id_listings"),
            nullable=False,
        ),
        sa.Column("source_id", sa.UUID(), nullable=False),
        sa.Column("payload", JSONB(), nullable=False),
        sa.Column("committed_at", sa.DateTime(timezone=True), nullable=False),
        sa.UniqueConstraint(
            "event_type", "source_id", name="uq_public_events_event_type_source_id"
        ),
        sa.CheckConstraint(
            "event_type IN ('listing.live', 'bid.accepted', 'auction.closed')",
            name=op.f("ck_public_events_event_type"),
        ),
        schema="listing",
    )
    op.create_index("ix_public_events_listing", "public_events", ["listing_id"], schema="listing")
    op.create_index(
        "ix_public_events_committed", "public_events", ["committed_at"], schema="listing"
    )


def downgrade() -> None:
    op.drop_table("public_events", schema="listing")
    op.drop_table("public_event_cursor", schema="listing")
