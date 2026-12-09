"""Allow bid and evidence change notifications (spec 035).

The downgrade restores the old constraint. It fails if new kinds still exist,
so it cannot discard notification history.

Revision ID: 0021
Revises: 0020
"""

from collections.abc import Sequence

from alembic import op

revision: str = "0021"
down_revision: str | None = "0020"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

PREVIOUS_KINDS = (
    "'listing_live', 'check_failed', 'outbid', 'question_for_seller', 'question_answered', "
    "'auction_won', 'auction_sold', 'auction_unsold'"
)
KINDS = f"{PREVIOUS_KINDS}, 'bid_received', 'listing_changed'"


def _replace_kind_check(kinds: str) -> None:
    constraint = op.f("ck_notifications_kind")
    op.drop_constraint(constraint, "notifications", schema="listing")
    op.create_check_constraint(constraint, "notifications", f"kind IN ({kinds})", schema="listing")


def upgrade() -> None:
    _replace_kind_check(KINDS)


def downgrade() -> None:
    _replace_kind_check(PREVIOUS_KINDS)
