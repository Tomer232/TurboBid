"""Private files of a seller draft and their one transfer to the listing (059G).

Additive: three new tables and one nullable column, so the previous build runs unchanged on
this schema. `seller_draft_files` holds each private attachment of an open draft until the
draft becomes a listing, when its rows move into `staged_photos` and `documents` under the
same IDs and object keys. `seller_draft_galleries` holds the draft's gallery review, shaped
like `gallery_reviews`, so an unchanged accepted set needs no second review. Objects whose
row was never written or has gone wait in `seller_draft_file_cleanup` until they are
deleted. `seller_draft_operations.file_id` names the file a replayed upload created.

Downgrade refuses while a draft file or a cleanup row exists: rolling back is switching
SELLER_DRAFTS_ENABLED off, which keeps reads and deletion of saved drafts working."""

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects.postgresql import JSONB, UUID

revision = "0040"
down_revision = "0039"

PURPOSES = "'gallery', 'odometer', 'document'"
STATES = "'idle', 'queued', 'reviewing', 'decided', 'failed'"


def upgrade() -> None:
    op.create_table(
        "seller_draft_files",
        sa.Column("id", UUID(as_uuid=True), primary_key=True),
        sa.Column(
            "draft_id",
            UUID(as_uuid=True),
            sa.ForeignKey("listing.seller_drafts.id"),
            nullable=False,
        ),
        sa.Column("purpose", sa.String(16), nullable=False),
        sa.Column("s3_key", sa.Text, nullable=False),
        sa.Column("original_filename", sa.Text, nullable=False),
        sa.Column("content_type", sa.String(32), nullable=False),
        sa.Column("size_bytes", sa.Integer, nullable=False),
        sa.Column("sha256", sa.String(64), nullable=False),
        sa.Column("page_count", sa.Integer),
        sa.Column("position", sa.Integer, nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("captured_at", sa.DateTime(timezone=True)),
        sa.CheckConstraint(f"purpose IN ({PURPOSES})", name=op.f("ck_seller_draft_files_purpose")),
        sa.CheckConstraint("size_bytes > 0", name=op.f("ck_seller_draft_files_size_bytes")),
        sa.CheckConstraint("position >= 1", name=op.f("ck_seller_draft_files_position")),
        schema="listing",
    )
    op.create_index(
        "ix_seller_draft_files_draft", "seller_draft_files", ["draft_id"], schema="listing"
    )
    op.create_index(
        "uq_seller_draft_files_evidence_digest",
        "seller_draft_files",
        ["draft_id", "sha256"],
        unique=True,
        schema="listing",
        postgresql_where=sa.text("purpose <> 'gallery'"),
    )
    op.create_table(
        "seller_draft_galleries",
        sa.Column(
            "draft_id",
            UUID(as_uuid=True),
            sa.ForeignKey("listing.seller_drafts.id", ondelete="CASCADE"),
            primary_key=True,
        ),
        sa.Column("state", sa.String(16), nullable=False),
        sa.Column("requested_revision", sa.String(64)),
        sa.Column("not_before", sa.DateTime(timezone=True)),
        sa.Column("attempts", sa.Integer, nullable=False),
        sa.Column("attempted_at", sa.DateTime(timezone=True)),
        sa.Column("decided_revision", sa.String(64)),
        sa.Column("decisions", JSONB),
        sa.Column("paint_inputs", JSONB),
        sa.Column("paint_review", JSONB),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.CheckConstraint("attempts >= 0", name=op.f("ck_seller_draft_galleries_attempts")),
        sa.CheckConstraint(f"state IN ({STATES})", name=op.f("ck_seller_draft_galleries_state")),
        schema="listing",
    )
    op.create_table(
        "seller_draft_file_cleanup",
        sa.Column("s3_key", sa.Text, primary_key=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        schema="listing",
    )
    op.add_column(
        "seller_draft_operations",
        sa.Column("file_id", UUID(as_uuid=True)),
        schema="listing",
    )


def downgrade() -> None:
    held = op.get_bind().scalar(
        sa.text(
            "SELECT EXISTS (SELECT 1 FROM listing.seller_draft_files) "
            "OR EXISTS (SELECT 1 FROM listing.seller_draft_file_cleanup)"
        )
    )
    if held:
        raise RuntimeError(
            "listing.seller_draft_files or listing.seller_draft_file_cleanup holds private "
            "files. Switch SELLER_DRAFTS_ENABLED off and keep these tables; the previous "
            "build ignores them."
        )
    op.drop_column("seller_draft_operations", "file_id", schema="listing")
    op.drop_table("seller_draft_file_cleanup", schema="listing")
    op.drop_table("seller_draft_galleries", schema="listing")
    op.drop_index(
        "uq_seller_draft_files_evidence_digest", table_name="seller_draft_files", schema="listing"
    )
    op.drop_index("ix_seller_draft_files_draft", table_name="seller_draft_files", schema="listing")
    op.drop_table("seller_draft_files", schema="listing")
