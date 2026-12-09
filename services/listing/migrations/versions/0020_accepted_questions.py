"""questions the seller publishes as they are (spec 034)

PP-1: a question's status may be `accepted_by_seller`. No row changes. The downgrade fails
while an `accepted_by_seller` question exists, rather than guessing which old status it
should take.

Revision ID: 0020
Revises: 0019
Create Date: 2026-12-09 16:00:00
"""

from collections.abc import Sequence

from alembic import op

revision: str = "0020"
down_revision: str | None = "0019"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

STATUSES_BEFORE = (
    "'pending', 'answered', 'not_provided', 'declined', 'failed', 'answered_by_seller', "
    "'partly_answered'"
)
STATUSES = f"{STATUSES_BEFORE}, 'accepted_by_seller'"


def _replace_status_check(statuses: str) -> None:
    op.drop_constraint(op.f("ck_questions_status"), "questions", schema="listing")
    op.create_check_constraint(
        op.f("ck_questions_status"), "questions", f"status IN ({statuses})", schema="listing"
    )


def upgrade() -> None:
    _replace_status_check(STATUSES)


def downgrade() -> None:
    _replace_status_check(STATUSES_BEFORE)
