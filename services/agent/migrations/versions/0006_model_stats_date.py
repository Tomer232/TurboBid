"""Date each model statistics chunk by the comparison it was rendered from (spec 060)."""

import sqlalchemy as sa
from alembic import op

revision = "0006"
down_revision = "0005"


def upgrade() -> None:
    op.add_column("chunks", sa.Column("stats_data_date", sa.Date()), schema="agent")


def downgrade() -> None:
    op.drop_column("chunks", "stats_data_date", schema="agent")
