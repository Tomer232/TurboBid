"""Replace the three badges and invalidate old document readings (037b MG-1, MG-2)."""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0023"
down_revision: str | None = "0022"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

OLD_DOCUMENT_TYPES = (
    "'vehicle_licence', 'claims_report', 'inspection_report', "
    "'garage_invoice', 'odometer_photo', 'other'"
)


def _badge_constraint(names: str) -> None:
    constraint = op.f("ck_badges_badge")
    op.drop_constraint(constraint, "badges", schema="listing")
    op.create_check_constraint(constraint, "badges", f"badge IN ({names})", schema="listing")


def _document_constraints(names: str) -> None:
    for table, field in (("documents", "document_type"), ("questions", "suggested_document_type")):
        constraint = op.f(f"ck_{table}_{field}")
        op.drop_constraint(constraint, table, schema="listing")
        op.create_check_constraint(
            constraint, table, f"{field} IS NULL OR {field} IN ({names})", schema="listing"
        )


def upgrade() -> None:
    op.execute("DELETE FROM listing.badges")
    op.execute("DELETE FROM listing.facts WHERE source = 'document'")
    op.execute("UPDATE listing.documents SET summary = NULL WHERE summary IS NOT NULL")
    # The submission worker only reads uploaded documents. A later retry must re-read
    # these files, including a vehicle licence that blocked the previous submission.
    op.execute("""
        UPDATE listing.documents AS d
        SET status = 'uploaded', check_status = 'pending', document_type = NULL,
            read_method = NULL, issue_date = NULL, issue_date_found = NULL,
            issuer = NULL, unreadable_reason = NULL, reading_revision = NULL
        FROM listing.listings AS l
        WHERE l.id = d.listing_id AND d.status = 'read'
          AND l.status IN ('draft', 'checking', 'check_failed')
    """)
    _badge_constraint("'seller', 'car'")
    _document_constraints(OLD_DOCUMENT_TYPES + ", 'insurance_policy'")
    op.create_table(
        "badge_catalogue_upgrade",
        sa.Column("id", sa.Integer(), primary_key=True),
        schema="listing",
    )
    op.execute("INSERT INTO listing.badge_catalogue_upgrade (id) VALUES (1)")


def downgrade() -> None:
    op.drop_table("badge_catalogue_upgrade", schema="listing")
    op.execute("DELETE FROM listing.badges")
    op.execute(
        "DELETE FROM listing.facts WHERE document_id IN "
        "(SELECT id FROM listing.documents WHERE document_type = 'insurance_policy')"
    )
    op.execute(
        "UPDATE listing.documents SET document_type = 'other' WHERE document_type = 'insurance_policy'"
    )
    op.execute(
        "UPDATE listing.questions SET suggested_document_type = NULL "
        "WHERE suggested_document_type = 'insurance_policy'"
    )
    _document_constraints(OLD_DOCUMENT_TYPES)
    _badge_constraint("'identity', 'history', 'condition'")
