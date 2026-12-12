"""Fence late writes to the shared search card."""

import sqlalchemy as sa
from alembic import op

revision = "0005"
down_revision = "0004"


def upgrade() -> None:
    op.add_column("chunks", sa.Column("card_revision", sa.Integer()), schema="agent")


def downgrade() -> None:
    op.drop_column("chunks", "card_revision", schema="agent")
