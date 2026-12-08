"""Retain live document check progress independently of its accepted reading."""

import sqlalchemy as sa
from alembic import op

revision = "0014"
down_revision = "0013"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column(
        "documents", sa.Column("check_attempt", sa.Integer(), server_default="0", nullable=False),
        schema="listing",
    )
    op.add_column("documents", sa.Column("check_run", sa.Uuid()), schema="listing")
    op.add_column(
        "documents", sa.Column("check_run_until", sa.DateTime(timezone=True)), schema="listing",
    )
    op.add_column(
        "documents", sa.Column("check_deadline", sa.DateTime(timezone=True)), schema="listing",
    )
    op.add_column("documents", sa.Column("check_failure", sa.String(24)), schema="listing")
    op.add_column("documents", sa.Column("reading_revision", sa.Uuid()), schema="listing")
    # Legacy live work has no deadline. Make missed or exhausted jobs retryable on rollout.
    op.execute("""
        UPDATE listing.documents AS d
        SET check_status = CASE WHEN d.status = 'read' THEN 'done' ELSE 'failed' END,
            check_failure = CASE WHEN d.status = 'uploaded' THEN 'service_failure' END
        FROM listing.listings AS l
        WHERE l.id = d.listing_id AND l.status = 'live'
          AND (
              d.check_status IN ('pending', 'reading')
              OR d.status IN ('uploaded', 'other_car', 'unreadable')
          )
    """)


def downgrade() -> None:
    for column in (
        "reading_revision", "check_failure", "check_deadline", "check_run_until", "check_run",
        "check_attempt",
    ):
        op.drop_column("documents", column, schema="listing")
