"""Remove page-derived evidence before documents are reread (037a CK-4).

Revision ID: 0003
Revises: 0002
"""

from collections.abc import Sequence

from alembic import op

revision: str = "0003"
down_revision: str | None = "0002"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.execute("DELETE FROM agent.chunks WHERE kind = 'document'")


def downgrade() -> None:
    # The removed page text cannot be restored.
    pass
