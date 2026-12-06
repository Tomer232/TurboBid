"""notifications (spec 009a)

Adds listing.notifications: one email to one user about one event, unique on
(event_id, user_id, kind). A new table only, so the previous release keeps working
(spec 011 D-5).

Revision ID: 0007
Revises: 0006
Create Date: 2026-12-06 12:00:00
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0007"
down_revision: str | None = "0006"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

KINDS = (
    "'listing_live', 'check_failed', 'outbid', 'question_for_seller', 'question_answered', "
    "'auction_won', 'auction_sold', 'auction_unsold'"
)


def upgrade() -> None:
    op.create_table(
        "notifications",
        sa.Column("id", sa.UUID(), nullable=False),
        sa.Column("event_id", sa.UUID(), nullable=False),
        sa.Column("user_id", sa.UUID(), nullable=False),
        sa.Column("kind", sa.String(length=24), nullable=False),
        sa.Column("listing_id", sa.UUID(), nullable=False),
        sa.Column("subject", sa.Text(), nullable=False),
        sa.Column("body", sa.Text(), nullable=False),
        sa.Column("sns_subject", sa.String(length=100), nullable=False),
        sa.Column("sent_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("read_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.text("now()"), nullable=False),
        sa.CheckConstraint(f"kind IN ({KINDS})", name=op.f("ck_notifications_kind")),
        sa.ForeignKeyConstraint(["user_id"], ["listing.users.id"], name=op.f("fk_notifications_user_id_users")),
        sa.ForeignKeyConstraint(
            ["listing_id"], ["listing.listings.id"], name=op.f("fk_notifications_listing_id_listings")
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_notifications")),
        sa.UniqueConstraint("event_id", "user_id", "kind", name=op.f("uq_notifications_event_id_user_id_kind")),
        schema="listing",
    )
    op.create_index("ix_notifications_user", "notifications", ["user_id", "created_at"], unique=False, schema="listing")


def downgrade() -> None:
    op.drop_index("ix_notifications_user", table_name="notifications", schema="listing")
    op.drop_table("notifications", schema="listing")
