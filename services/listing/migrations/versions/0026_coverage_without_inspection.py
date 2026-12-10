"""Drop the inspection report from stored badge coverage (045 CV-1, CV-2).

Every badge stored before 045 counted the inspection report as a possible source. This
removes it from `possible`, from `missing` and, where the inspection was shown, from
`present`, and lowers the listing's trust rank (C-16) by the sources it no longer counts.
Live listings get their other 045 reason details at the next `badges.reevaluate`.
"""

from collections.abc import Sequence

from alembic import op

revision: str = "0026"
down_revision: str | None = "0025"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

# trust_rank.py: one source present is worth this much of the rank key.
COVERAGE_PLACE = 1_000_000


def upgrade() -> None:
    op.execute(f"""
        UPDATE listing.listings l
        SET rank_key = l.rank_key - {COVERAGE_PLACE} * shown.inspections
        FROM (
            SELECT listing_id, count(*) AS inspections FROM listing.badges
            WHERE NOT coverage->'missing' ? 'inspection_report'
            GROUP BY listing_id
        ) AS shown
        WHERE shown.listing_id = l.id
    """)
    op.execute("""
        UPDATE listing.badges
        SET coverage = jsonb_build_object(
            'present', (coverage->>'present')::int
                - CASE WHEN coverage->'missing' ? 'inspection_report' THEN 0 ELSE 1 END,
            'possible', (coverage->>'possible')::int - 1,
            'missing', (coverage->'missing') - 'inspection_report'
        )
    """)


def downgrade() -> None:
    """Coverage stays without the inspection: the earlier rules count it again the next
    time they evaluate a listing."""
