"""Per-photo gallery review (056 J2).

Additive: two new tables and nothing else, so the previous build runs unchanged on this
schema. `staged_photos` holds uploads not yet in an accepted gallery; the previous build
reads only `photos`, so it can never show or publish one. `gallery_reviews` holds each
proposed gallery and its revision-bound decisions. No row is created for an existing
listing: a published gallery stays legacy until its seller changes it, and nothing is
reviewed automatically.

Downgrade refuses while a staged upload or a review exists: rolling back is switching
GALLERY_REVIEW_ENABLED off, which keeps the accepted public set and holds the rest."""

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects.postgresql import ARRAY, JSONB, UUID

revision = "0039"
down_revision = "0038"


def upgrade() -> None:
    op.create_table(
        "staged_photos",
        sa.Column("id", UUID(as_uuid=True), primary_key=True),
        sa.Column(
            "listing_id",
            UUID(as_uuid=True),
            sa.ForeignKey("listing.listings.id"),
            nullable=False,
        ),
        sa.Column("s3_key", sa.Text, nullable=False),
        sa.Column("content_type", sa.String(32), nullable=False),
        sa.Column("size_bytes", sa.Integer, nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.CheckConstraint("size_bytes > 0", name=op.f("ck_staged_photos_size_bytes")),
        schema="listing",
    )
    op.create_index("ix_staged_photos_listing", "staged_photos", ["listing_id"], schema="listing")
    op.create_table(
        "gallery_reviews",
        sa.Column(
            "listing_id",
            UUID(as_uuid=True),
            sa.ForeignKey("listing.listings.id"),
            primary_key=True,
        ),
        sa.Column("photo_ids", ARRAY(UUID(as_uuid=True)), nullable=False),
        sa.Column("order_revision", sa.Integer, nullable=False),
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
        sa.CheckConstraint("order_revision >= 0", name=op.f("ck_gallery_reviews_order_revision")),
        sa.CheckConstraint("attempts >= 0", name=op.f("ck_gallery_reviews_attempts")),
        sa.CheckConstraint(
            "state IN ('idle', 'queued', 'reviewing', 'decided', 'failed')",
            name=op.f("ck_gallery_reviews_state"),
        ),
        schema="listing",
    )


def downgrade() -> None:
    held = op.get_bind().scalar(
        sa.text(
            "SELECT EXISTS (SELECT 1 FROM listing.staged_photos) "
            "OR EXISTS (SELECT 1 FROM listing.gallery_reviews)"
        )
    )
    if held:
        raise RuntimeError(
            "listing.staged_photos or listing.gallery_reviews holds gallery reviews. Switch "
            "GALLERY_REVIEW_ENABLED off and keep these tables; the previous build ignores them."
        )
    op.drop_table("gallery_reviews", schema="listing")
    op.drop_index("ix_staged_photos_listing", table_name="staged_photos", schema="listing")
    op.drop_table("staged_photos", schema="listing")
