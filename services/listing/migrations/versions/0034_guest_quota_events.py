"""Count signed-out requests by salted guest and address keys (056 Demo A)."""

import sqlalchemy as sa
from alembic import op

revision = "0034"
down_revision = "0033"


def upgrade() -> None:
    op.create_table(
        "guest_quota_events",
        sa.Column("id", sa.BigInteger(), sa.Identity(), primary_key=True),
        sa.Column("purpose", sa.String(16), nullable=False),
        sa.Column("guest_key", sa.String(64), nullable=False),
        sa.Column("address_key", sa.String(64), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.CheckConstraint(
            "purpose IN ('search', 'watch', 'question', 'plate')",
            name=op.f("ck_guest_quota_events_purpose"),
        ),
        schema="listing",
    )
    for name, columns in (
        ("ix_guest_quota_events_guest", ["guest_key", "created_at"]),
        ("ix_guest_quota_events_address", ["address_key", "created_at"]),
        ("ix_guest_quota_events_created", ["created_at"]),
    ):
        op.create_index(name, "guest_quota_events", columns, schema="listing")


def downgrade() -> None:
    op.drop_table("guest_quota_events", schema="listing")
