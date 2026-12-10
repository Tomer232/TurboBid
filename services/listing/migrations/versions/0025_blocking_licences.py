"""Keep rejected submission licences out of evidence and remember why they blocked (041)."""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects.postgresql import JSONB

revision: str = "0025"
down_revision: str | None = "0024"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column("documents", sa.Column("licence_block", JSONB), schema="listing")
    # Existing failed submissions still have the old `read` status and their extracted facts.
    op.execute("""
        WITH identifiers AS (
            SELECT d.id, l.plate AS registry_plate, l.car->>'vin' AS registry_vin,
                   max(f.value #>> '{}') FILTER (WHERE f.name = 'plate') AS plate,
                   max(f.value #>> '{}') FILTER (WHERE f.name = 'vin') AS vin
            FROM listing.documents d
            JOIN listing.listings l ON l.id = d.listing_id
            LEFT JOIN listing.facts f ON f.document_id = d.id AND f.status = 'verified'
                AND f.name IN ('plate', 'vin')
            WHERE d.status = 'read' AND d.document_type = 'vehicle_licence'
                AND l.status IN ('draft', 'checking', 'check_failed')
            GROUP BY d.id, l.id
        ), verdicts AS (
            SELECT id, plate, vin, jsonb_agg(
                jsonb_build_object('name', name, 'registry', registry, 'licence', licence)
                ORDER BY name
            ) FILTER (WHERE registry IS NOT NULL AND licence IS NOT NULL
                AND regexp_replace(upper(registry), format, '', 'g')
                    <> regexp_replace(upper(licence), format, '', 'g')) AS fields
            FROM identifiers
            CROSS JOIN LATERAL (VALUES
                ('plate', registry_plate, plate, '[^0-9]'),
                ('vin', registry_vin, vin, '[^A-Z0-9]')
            ) AS comparisons(name, registry, licence, format)
            GROUP BY id, plate, vin
        )
        UPDATE listing.documents d
        SET status = CASE WHEN fields IS NULL THEN 'unreadable' ELSE 'other_car' END,
            check_status = 'failed',
            licence_block = jsonb_build_object(
                'code', CASE WHEN fields IS NULL THEN 'licence_unconfirmed'
                             ELSE 'licence_mismatch' END,
                'fields', coalesce(fields, '[]'::jsonb), 'plate', plate
            )
        FROM verdicts v
        WHERE d.id = v.id AND (fields IS NOT NULL OR (plate IS NULL AND vin IS NULL))
    """)
    op.execute("""
        DELETE FROM listing.facts f USING listing.documents d
        WHERE f.document_id = d.id AND d.licence_block IS NOT NULL
    """)


def downgrade() -> None:
    # An earlier worker can read these files again on the next submission.
    op.execute("""
        UPDATE listing.documents d
        SET status = 'uploaded', check_status = 'pending'
        FROM listing.listings l
        WHERE d.listing_id = l.id AND d.licence_block IS NOT NULL
            AND l.status IN ('draft', 'checking', 'check_failed')
    """)
    op.drop_column("documents", "licence_block", schema="listing")
