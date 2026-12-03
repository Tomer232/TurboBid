"""facts and badges (spec 006a)

Adds listing.facts and listing.badges, the reading columns on listing.documents with the
wider status set, and mileage_label and registry_data_date on listing.listings.

Revision ID: 0005
Revises: 0004
Create Date: 2026-12-03 18:00:00
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision: str = "0005"
down_revision: str | None = "0004"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

DOCUMENT_TYPES = (
    "'vehicle_licence', 'claims_report', 'lien_report', 'inspection_report', "
    "'garage_invoice', 'odometer_photo', 'other'"
)


def upgrade() -> None:
    op.drop_constraint(op.f("ck_documents_status"), "documents", schema="listing", type_="check")
    op.create_check_constraint(
        op.f("ck_documents_status"),
        "documents",
        "status IN ('uploaded', 'read', 'unreadable', 'other_car')",
        schema="listing",
    )
    op.add_column("documents", sa.Column("document_type", sa.String(length=24), nullable=True), schema="listing")
    op.add_column("documents", sa.Column("read_method", sa.String(length=8), nullable=True), schema="listing")
    op.add_column("documents", sa.Column("issue_date", sa.Date(), nullable=True), schema="listing")
    op.add_column("documents", sa.Column("issue_date_found", sa.Boolean(), nullable=True), schema="listing")
    op.add_column("documents", sa.Column("issuer", sa.Text(), nullable=True), schema="listing")
    op.add_column("documents", sa.Column("summary", sa.Text(), nullable=True), schema="listing")
    op.add_column("documents", sa.Column("unreadable_reason", sa.String(length=24), nullable=True), schema="listing")
    op.create_check_constraint(
        op.f("ck_documents_document_type"),
        "documents",
        f"document_type IS NULL OR document_type IN ({DOCUMENT_TYPES})",
        schema="listing",
    )
    op.create_check_constraint(
        op.f("ck_documents_read_method"),
        "documents",
        "read_method IS NULL OR read_method IN ('text', 'image')",
        schema="listing",
    )
    op.create_check_constraint(
        op.f("ck_documents_unreadable_reason"),
        "documents",
        "unreadable_reason IS NULL OR unreadable_reason IN ('illegible', 'empty', 'extraction_invalid')",
        schema="listing",
    )

    op.add_column("listings", sa.Column("mileage_label", sa.String(length=24), nullable=True), schema="listing")
    op.add_column("listings", sa.Column("registry_data_date", sa.Date(), nullable=True), schema="listing")
    op.create_check_constraint(
        op.f("ck_listings_mileage_label"),
        "listings",
        "mileage_label IS NULL OR mileage_label IN ('registry', 'confirmed_by_document', 'seller_reported')",
        schema="listing",
    )

    op.create_table(
        "facts",
        sa.Column("id", sa.UUID(), nullable=False),
        sa.Column("listing_id", sa.UUID(), nullable=False),
        sa.Column("source", sa.String(length=16), nullable=False),
        sa.Column("document_id", sa.UUID(), nullable=True),
        sa.Column("name", sa.String(length=64), nullable=False),
        sa.Column("value", postgresql.JSONB(astext_type=sa.Text()), nullable=False),
        sa.Column("quote", sa.Text(), nullable=True),
        sa.Column("page", sa.Integer(), nullable=True),
        sa.Column("status", sa.String(length=16), nullable=False),
        sa.Column("as_of", sa.Date(), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.text("now()"), nullable=False),
        sa.CheckConstraint("source IN ('registry', 'document', 'seller')", name=op.f("ck_facts_source")),
        sa.CheckConstraint("status IN ('verified', 'unverified')", name=op.f("ck_facts_status")),
        sa.CheckConstraint("(source = 'document') = (document_id IS NOT NULL)", name=op.f("ck_facts_document_id")),
        sa.ForeignKeyConstraint(["listing_id"], ["listing.listings.id"], name=op.f("fk_facts_listing_id_listings")),
        sa.ForeignKeyConstraint(
            ["document_id"], ["listing.documents.id"], name=op.f("fk_facts_document_id_documents"), ondelete="CASCADE"
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_facts")),
        schema="listing",
    )
    op.create_index("ix_facts_listing", "facts", ["listing_id", "source"], unique=False, schema="listing")
    op.create_index("ix_facts_document", "facts", ["document_id"], unique=False, schema="listing")

    op.create_table(
        "badges",
        sa.Column("listing_id", sa.UUID(), nullable=False),
        sa.Column("badge", sa.String(length=16), nullable=False),
        sa.Column("colour", sa.String(length=8), nullable=False),
        sa.Column("reasons", postgresql.JSONB(astext_type=sa.Text()), nullable=False),
        sa.Column("coverage", postgresql.JSONB(astext_type=sa.Text()), nullable=False),
        sa.Column("nudges", postgresql.JSONB(astext_type=sa.Text()), nullable=False),
        sa.Column("evaluated_at", sa.DateTime(timezone=True), nullable=False),
        sa.CheckConstraint("badge IN ('identity', 'history', 'condition')", name=op.f("ck_badges_badge")),
        sa.CheckConstraint("colour IN ('green', 'yellow', 'red', 'grey')", name=op.f("ck_badges_colour")),
        sa.CheckConstraint(
            "jsonb_typeof(reasons) = 'array' AND jsonb_array_length(reasons) > 0",
            name=op.f("ck_badges_reasons_not_empty"),
        ),
        sa.ForeignKeyConstraint(["listing_id"], ["listing.listings.id"], name=op.f("fk_badges_listing_id_listings")),
        sa.PrimaryKeyConstraint("listing_id", "badge", name=op.f("pk_badges")),
        schema="listing",
    )


def downgrade() -> None:
    op.drop_table("badges", schema="listing")
    op.drop_index("ix_facts_document", table_name="facts", schema="listing")
    op.drop_index("ix_facts_listing", table_name="facts", schema="listing")
    op.drop_table("facts", schema="listing")
    op.drop_constraint(op.f("ck_listings_mileage_label"), "listings", schema="listing", type_="check")
    op.drop_column("listings", "registry_data_date", schema="listing")
    op.drop_column("listings", "mileage_label", schema="listing")
    for name in ("unreadable_reason", "read_method", "document_type"):
        op.drop_constraint(op.f(f"ck_documents_{name}"), "documents", schema="listing", type_="check")
    for column in (
        "unreadable_reason",
        "summary",
        "issuer",
        "issue_date_found",
        "issue_date",
        "read_method",
        "document_type",
    ):
        op.drop_column("documents", column, schema="listing")
    # Readings are lost on the way down; every document goes back to its spec 003 status.
    op.execute("UPDATE listing.documents SET status = 'uploaded'")
    op.drop_constraint(op.f("ck_documents_status"), "documents", schema="listing", type_="check")
    op.create_check_constraint(
        op.f("ck_documents_status"), "documents", "status IN ('uploaded')", schema="listing"
    )
