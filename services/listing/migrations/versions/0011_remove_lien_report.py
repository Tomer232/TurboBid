"""remove the lien report document type (spec 018 NL-4, ADR 004)

Narrows the document-type check constraints on listing.documents and listing.questions to
the types without `lien_report`. A stored lien report becomes `other`, which has no fields,
so its facts are deleted. A question that suggested a lien report suggests nothing, as the
assistant does for any type it does not know (spec 008 QB-4). Nothing is deployed, so no
earlier release needs the wider constraint (ADR 004).

Revision ID: 0011
Revises: 0010
Create Date: 2026-12-06 23:00:00
"""

from collections.abc import Sequence

from alembic import op

revision: str = "0011"
down_revision: str | None = "0010"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

DOCUMENT_TYPES = (
    "'vehicle_licence', 'claims_report', 'inspection_report', "
    "'garage_invoice', 'odometer_photo', 'other'"
)
DOCUMENT_TYPES_WITH_LIEN_REPORT = (
    "'vehicle_licence', 'claims_report', 'lien_report', 'inspection_report', "
    "'garage_invoice', 'odometer_photo', 'other'"
)


def _replace_check_constraints(document_types: str) -> None:
    op.drop_constraint(op.f("ck_documents_document_type"), "documents", schema="listing")
    op.create_check_constraint(
        op.f("ck_documents_document_type"),
        "documents",
        f"document_type IS NULL OR document_type IN ({document_types})",
        schema="listing",
    )
    op.drop_constraint(
        op.f("ck_questions_suggested_document_type"), "questions", schema="listing"
    )
    op.create_check_constraint(
        op.f("ck_questions_suggested_document_type"),
        "questions",
        f"suggested_document_type IS NULL OR suggested_document_type IN ({document_types})",
        schema="listing",
    )


def upgrade() -> None:
    op.execute(
        "DELETE FROM listing.facts WHERE document_id IN "
        "(SELECT id FROM listing.documents WHERE document_type = 'lien_report')"
    )
    op.execute(
        "UPDATE listing.documents SET document_type = 'other' "
        "WHERE document_type = 'lien_report'"
    )
    op.execute(
        "UPDATE listing.questions SET suggested_document_type = NULL "
        "WHERE suggested_document_type = 'lien_report'"
    )
    _replace_check_constraints(DOCUMENT_TYPES)


def downgrade() -> None:
    _replace_check_constraints(DOCUMENT_TYPES_WITH_LIEN_REPORT)
