"""Keep private capture and submission instants and the last correction receipt."""

import sqlalchemy as sa
from alembic import op

revision = "0031"
down_revision = "0030"


def upgrade() -> None:
    for name in ("captured_at", "submitted_at"):
        op.add_column("documents", sa.Column(name, sa.DateTime(timezone=True)), schema="listing")
    for name in ("mileage_review_open", "mileage_photo_verified"):
        op.add_column(
            "listings",
            sa.Column(name, sa.Boolean(), nullable=False, server_default=sa.false()),
            schema="listing",
        )
    op.add_column("listings", sa.Column("mileage_receipt", sa.String(64)), schema="listing")


def downgrade() -> None:
    op.drop_column("listings", "mileage_photo_verified", schema="listing")
    op.drop_column("listings", "mileage_review_open", schema="listing")
    op.drop_column("listings", "mileage_receipt", schema="listing")
    for name in ("submitted_at", "captured_at"):
        op.drop_column("documents", name, schema="listing")
