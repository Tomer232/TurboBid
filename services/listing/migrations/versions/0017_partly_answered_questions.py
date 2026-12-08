"""partly answered questions (spec 031)

PA-1: a question's status may be `partly_answered`, and PA-2: it keeps the assistant's note
on what is still unanswered. No row changes: existing questions keep their status, with no
note. The downgrade fails while a `partly_answered` question exists, rather than guessing
which old status it should take.

Revision ID: 0017
Revises: 0016
Create Date: 2026-12-08 21:00:00
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0017"
down_revision: str | None = "0016"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

STATUSES_BEFORE = (
    "'pending', 'answered', 'not_provided', 'declined', 'failed', 'answered_by_seller'"
)
STATUSES = f"{STATUSES_BEFORE}, 'partly_answered'"


def _replace_status_check(statuses: str) -> None:
    op.drop_constraint(op.f("ck_questions_status"), "questions", schema="listing")
    op.create_check_constraint(
        op.f("ck_questions_status"), "questions", f"status IN ({statuses})", schema="listing"
    )


def upgrade() -> None:
    _replace_status_check(STATUSES)
    op.add_column(
        "questions", sa.Column("unanswered_note", sa.Text(), nullable=True), schema="listing"
    )


def downgrade() -> None:
    op.drop_column("questions", "unanswered_note", schema="listing")
    _replace_status_check(STATUSES_BEFORE)
