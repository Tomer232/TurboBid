"""Stage document check revisions (spec 027).

Revision ID: 0002
Revises: 0001
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0002"
down_revision: str | None = "0001"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column("chunks", sa.Column("document_check_attempt", sa.Integer()), schema="agent")
    op.add_column("chunks", sa.Column("document_revision", sa.UUID()), schema="agent")
    op.create_table(
        "document_chunk_state",
        sa.Column("document_id", sa.UUID(), nullable=False),
        sa.Column("pruned_through_attempt", sa.Integer()),
        sa.PrimaryKeyConstraint("document_id", name=op.f("pk_document_chunk_state")),
        schema="agent",
    )


def downgrade() -> None:
    # The old schema has no way to filter out unpublished text.
    op.execute("DELETE FROM agent.chunks WHERE document_revision IS NOT NULL")
    op.drop_table("document_chunk_state", schema="agent")
    op.drop_column("chunks", "document_revision", schema="agent")
    op.drop_column("chunks", "document_check_attempt", schema="agent")
