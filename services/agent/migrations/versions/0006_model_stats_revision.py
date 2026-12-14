"""Tie each model statistics chunk to the publication it was rendered from (spec 060)."""

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects.postgresql import UUID

revision = "0006"
down_revision = "0005"


def upgrade() -> None:
    op.add_column("chunks", sa.Column("stats_revision", UUID(as_uuid=True)), schema="agent")


def downgrade() -> None:
    op.drop_column("chunks", "stats_revision", schema="agent")
