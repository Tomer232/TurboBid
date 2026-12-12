"""Private seller actions on badge evidence and the listing's evaluation revision (051c).

Existing listings start at revision 0 with no actions; their next evaluation creates them.
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects.postgresql import JSONB

revision: str = "0029"
down_revision: str | None = "0027"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

KINDS = "'missing_evidence', 'service_gap', 'seller_conflict'"
RESPONSES = "'serviced_without_records', 'stored_unused', 'missed_service', 'acknowledge_conflict'"


def upgrade() -> None:
    op.add_column(
        "listings",
        sa.Column("evaluation_revision", sa.Integer(), server_default="0", nullable=False),
        schema="listing",
    )
    op.create_table(
        "badge_actions",
        sa.Column("id", sa.UUID(), nullable=False),
        sa.Column("listing_id", sa.UUID(), nullable=False),
        sa.Column("seller_id", sa.UUID(), nullable=False),
        sa.Column("gap_key", sa.String(32), nullable=False),
        sa.Column("kind", sa.String(24), nullable=False),
        sa.Column("reason_code", sa.String(64), nullable=False),
        sa.Column("item", sa.String(64), nullable=False),
        sa.Column("detail", JSONB(), nullable=False),
        sa.Column("active", sa.Boolean(), nullable=False),
        sa.Column("dismissed", sa.Boolean(), server_default="false", nullable=False),
        sa.Column("response", sa.String(32), nullable=True),
        sa.Column("responded_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("answer_fact_id", sa.UUID(), nullable=True),
        sa.Column("last_choice", sa.String(32), nullable=True),
        sa.Column("last_choice_revision", sa.Integer(), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.CheckConstraint(f"kind IN ({KINDS})", name=op.f("ck_badge_actions_kind")),
        sa.CheckConstraint(
            f"response IS NULL OR response IN ({RESPONSES})",
            name=op.f("ck_badge_actions_response"),
        ),
        sa.CheckConstraint(
            "NOT (dismissed AND response IS NOT NULL)",
            name=op.f("ck_badge_actions_dismissed_or_answered"),
        ),
        sa.ForeignKeyConstraint(
            ["listing_id"],
            ["listing.listings.id"],
            name=op.f("fk_badge_actions_listing_id_listings"),
        ),
        sa.ForeignKeyConstraint(
            ["seller_id"], ["listing.users.id"], name=op.f("fk_badge_actions_seller_id_users")
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_badge_actions")),
        sa.UniqueConstraint(
            "listing_id", "gap_key", name=op.f("uq_badge_actions_listing_id_gap_key")
        ),
        schema="listing",
    )


def downgrade() -> None:
    op.drop_table("badge_actions", schema="listing")
    op.drop_column("listings", "evaluation_revision", schema="listing")
