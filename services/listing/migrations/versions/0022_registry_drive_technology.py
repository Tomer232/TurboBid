"""Copy drive technology from existing car snapshots to verified registry facts (036 HD-5).

Revision ID: 0022
Revises: 0021
"""

from collections.abc import Sequence

from alembic import op

revision: str = "0022"
down_revision: str | None = "0021"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

# Only this migration uses these IDs, so downgrade leaves independently stored facts alone.
BACKFILL_ID_PREFIX = "0022:drive_technology:"


def upgrade() -> None:
    op.execute(f"""
        WITH cards AS (
            SELECT id AS listing_id, COALESCE(
                car #>> '{{specs,drive_technology}}',
                CASE car #>> '{{specs,drive_technology_he}}'
                    WHEN 'הנעה רגילה' THEN 'conventional'
                    WHEN 'היברידי רגיל' THEN 'hybrid'
                    WHEN 'PLUG IN' THEN 'plug_in_hybrid'
                END
            ) AS drive
            FROM listing.listings
            WHERE status <> 'closed'
        )
        INSERT INTO listing.facts (id, listing_id, source, name, value, status, as_of)
        SELECT md5('{BACKFILL_ID_PREFIX}' || cards.listing_id::text)::uuid,
               cards.listing_id, 'registry', 'drive_technology',
               to_jsonb(cards.drive), 'verified', max(f.as_of)
        FROM cards
        JOIN listing.facts AS f ON f.listing_id = cards.listing_id AND f.source = 'registry'
        WHERE cards.drive IN ('conventional', 'hybrid', 'plug_in_hybrid')
        GROUP BY cards.listing_id, cards.drive
        HAVING count(*) FILTER (WHERE f.name = 'drive_technology') = 0
        ON CONFLICT (id) DO NOTHING
    """)


def downgrade() -> None:
    op.execute(f"""
        DELETE FROM listing.facts
        WHERE source = 'registry' AND name = 'drive_technology'
          AND id = md5('{BACKFILL_ID_PREFIX}' || listing_id::text)::uuid
    """)
