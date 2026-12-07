"""two-language listing text, longer auctions and the text rate limit (spec 021b)

LS-5: listing.listings stores its title and description in Hebrew and English. The
existing text is copied into both languages and the single-language columns are dropped.
LS-9: `duration` gains `30d` and `custom`, with the custom end in `custom_ends_at`.
LS-3: listing.listing_text_requests holds one row per text request, for the hourly limit.

The previous release reads `title`, so it cannot run on this schema: spec 021 deploys this
with the web change that reads both languages. Downgrade keeps the Hebrew text and fails
on a listing that uses one of the new durations, rather than inventing another one.

Revision ID: 0012
Revises: 0011
Create Date: 2026-12-07 12:00:00
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0012"
down_revision: str | None = "0011"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

DURATIONS = "'10m', '1h', '24h', '7d', '30d', 'custom'"
DURATIONS_BEFORE = "'10m', '1h', '24h', '7d'"


def _replace_duration_check(durations: str) -> None:
    op.drop_constraint(op.f("ck_listings_duration"), "listings", schema="listing")
    op.create_check_constraint(
        op.f("ck_listings_duration"), "listings", f"duration IN ({durations})", schema="listing"
    )


def upgrade() -> None:
    for language in ("he", "en"):
        op.add_column(
            "listings",
            sa.Column(f"title_{language}", sa.String(length=120), nullable=True),
            schema="listing",
        )
        op.add_column(
            "listings",
            sa.Column(
                f"description_{language}", sa.Text(), server_default=sa.text("''"), nullable=False
            ),
            schema="listing",
        )
    op.execute(
        "UPDATE listing.listings SET title_he = title, title_en = title, "
        "description_he = description, description_en = description"
    )
    for language in ("he", "en"):
        op.alter_column("listings", f"title_{language}", nullable=False, schema="listing")
    op.drop_column("listings", "title", schema="listing")
    op.drop_column("listings", "description", schema="listing")

    op.alter_column(
        "listings",
        "duration",
        type_=sa.String(length=6),
        existing_type=sa.String(length=3),
        schema="listing",
    )
    _replace_duration_check(DURATIONS)
    op.add_column(
        "listings",
        sa.Column("custom_ends_at", sa.DateTime(timezone=True), nullable=True),
        schema="listing",
    )

    op.create_table(
        "listing_text_requests",
        sa.Column("id", sa.UUID(), nullable=False),
        sa.Column("user_id", sa.UUID(), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.ForeignKeyConstraint(
            ["user_id"], ["listing.users.id"], name=op.f("fk_listing_text_requests_user_id_users")
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_listing_text_requests")),
        schema="listing",
    )
    op.create_index(
        "ix_listing_text_requests_user",
        "listing_text_requests",
        ["user_id", "created_at"],
        unique=False,
        schema="listing",
    )


def downgrade() -> None:
    op.drop_index(
        "ix_listing_text_requests_user", table_name="listing_text_requests", schema="listing"
    )
    op.drop_table("listing_text_requests", schema="listing")

    op.drop_column("listings", "custom_ends_at", schema="listing")
    _replace_duration_check(DURATIONS_BEFORE)
    op.alter_column(
        "listings",
        "duration",
        type_=sa.String(length=3),
        existing_type=sa.String(length=6),
        schema="listing",
    )

    op.add_column(
        "listings", sa.Column("title", sa.String(length=120), nullable=True), schema="listing"
    )
    op.add_column(
        "listings",
        sa.Column("description", sa.Text(), server_default=sa.text("''"), nullable=False),
        schema="listing",
    )
    op.execute("UPDATE listing.listings SET title = title_he, description = description_he")
    op.alter_column("listings", "title", nullable=False, schema="listing")
    for language in ("he", "en"):
        op.drop_column("listings", f"title_{language}", schema="listing")
        op.drop_column("listings", f"description_{language}", schema="listing")
