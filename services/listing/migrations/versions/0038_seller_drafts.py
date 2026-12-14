"""Private seller drafts before a listing exists (059F PD-1, ADR 013 §3).

Additive: two new tables and nothing else, so the previous build runs unchanged on this
schema. `seller_drafts` holds only validated values a seller saved; an absent value stays
null. `seller_draft_operations` remembers each mutation's operation ID for 24 hours so a
retried request is answered once.

Downgrade drops the replay records, which are transient, but refuses to drop a populated
`seller_drafts` table: rolling back is switching new writes off, not deleting drafts."""

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects.postgresql import ARRAY, JSONB, UUID

revision = "0038"
down_revision = "0037"

DURATIONS = "'10m', '1h', '24h', '7d', '30d', 'custom'"
STEPS = "'photos', 'mileage', 'starting_price', 'reserve_price', 'duration', 'documents'"


def upgrade() -> None:
    op.create_table(
        "seller_drafts",
        sa.Column("id", UUID(as_uuid=True), primary_key=True),
        sa.Column(
            "owner_id",
            UUID(as_uuid=True),
            sa.ForeignKey("listing.users.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("plate", sa.String(8), nullable=False),
        sa.Column("car", JSONB, nullable=False),
        sa.Column("mileage", sa.Integer),
        sa.Column("starting_price", sa.BigInteger),
        sa.Column("reserve_price", sa.BigInteger),
        sa.Column("duration", sa.String(6)),
        sa.Column("custom_ends_at", sa.DateTime(timezone=True)),
        sa.Column("title_override_he", sa.String(120)),
        sa.Column("title_override_en", sa.String(120)),
        sa.Column("description_he", sa.Text),
        sa.Column("description_en", sa.Text),
        sa.Column(
            "deferred_steps",
            ARRAY(sa.String(16)),
            nullable=False,
            server_default=sa.text("'{}'"),
        ),
        sa.Column("state", sa.String(16), nullable=False, server_default=sa.text("'open'")),
        sa.Column("revision", sa.Integer, nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.CheckConstraint("plate ~ '^[0-9]{7,8}$'", name=op.f("ck_seller_drafts_plate_digits")),
        sa.CheckConstraint("mileage BETWEEN 0 AND 999999", name=op.f("ck_seller_drafts_mileage")),
        sa.CheckConstraint("starting_price >= 1", name=op.f("ck_seller_drafts_starting_price")),
        sa.CheckConstraint("reserve_price >= 1", name=op.f("ck_seller_drafts_reserve_price")),
        sa.CheckConstraint(
            "reserve_price IS NULL OR starting_price IS NULL OR reserve_price >= starting_price",
            name=op.f("ck_seller_drafts_reserve"),
        ),
        sa.CheckConstraint(f"duration IN ({DURATIONS})", name=op.f("ck_seller_drafts_duration")),
        sa.CheckConstraint(
            "custom_ends_at IS NULL OR duration = 'custom'",
            name=op.f("ck_seller_drafts_custom_end"),
        ),
        sa.CheckConstraint(
            f"deferred_steps <@ ARRAY[{STEPS}]::varchar[]",
            name=op.f("ck_seller_drafts_deferred_steps"),
        ),
        sa.CheckConstraint("state IN ('open', 'converted')", name=op.f("ck_seller_drafts_state")),
        sa.CheckConstraint("revision >= 1", name=op.f("ck_seller_drafts_revision")),
        schema="listing",
    )
    op.create_index(
        "uq_seller_drafts_open_plate",
        "seller_drafts",
        ["owner_id", "plate"],
        unique=True,
        schema="listing",
        postgresql_where=sa.text("state = 'open'"),
    )
    op.create_index(
        "ix_seller_drafts_owner_updated",
        "seller_drafts",
        ["owner_id", sa.text("updated_at DESC")],
        schema="listing",
    )
    op.create_table(
        "seller_draft_operations",
        sa.Column(
            "owner_id",
            UUID(as_uuid=True),
            sa.ForeignKey("listing.users.id", ondelete="CASCADE"),
            primary_key=True,
        ),
        sa.Column("operation_id", UUID(as_uuid=True), primary_key=True),
        sa.Column("draft_id", UUID(as_uuid=True), nullable=False),
        sa.Column("request_digest", sa.String(64), nullable=False),
        sa.Column("status_code", sa.SmallInteger, nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        schema="listing",
    )
    op.create_index(
        "ix_seller_draft_operations_created_at",
        "seller_draft_operations",
        ["created_at"],
        schema="listing",
    )


def downgrade() -> None:
    if op.get_bind().scalar(sa.text("SELECT EXISTS (SELECT 1 FROM listing.seller_drafts)")):
        raise RuntimeError(
            "listing.seller_drafts holds private drafts. Switch SELLER_DRAFTS_ENABLED off "
            "and keep this table; the previous build ignores it."
        )
    op.drop_table("seller_draft_operations", schema="listing")
    op.drop_table("seller_drafts", schema="listing")
