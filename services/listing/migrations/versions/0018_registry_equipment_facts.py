"""registry facts for the list price and the equipment (spec 032 RE-1)

Submission now also stores the list price, the importer, the airbag count, the weight and
one `safety.<code>` fact per safety system the model has as registry facts (F-2). A listing
submitted before that gets them here from its stored car card, dated like its other
registry facts, so the assistant can cite them. A closed listing, or one without registry
facts, is left alone. A fact the listing already has is not added again, so running this
twice adds nothing.

Revision ID: 0018
Revises: 0017
Create Date: 2026-12-08 23:00:00
"""

from collections.abc import Sequence

from alembic import op

revision: str = "0018"
down_revision: str | None = "0017"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

FACT_NAMES = ("list_price_nis", "importer", "airbags", "weight_kg")
SAFETY_PREFIX = "safety."


def upgrade() -> None:
    op.execute(f"""
        INSERT INTO listing.facts (id, listing_id, source, name, value, status, as_of)
        SELECT gen_random_uuid(), l.id, 'registry', card.name, card.value, 'verified',
               registry.as_of
        FROM listing.listings AS l
        JOIN LATERAL (
            SELECT max(f.as_of) AS as_of
            FROM listing.facts AS f
            WHERE f.listing_id = l.id AND f.source = 'registry'
        ) AS registry ON registry.as_of IS NOT NULL
        CROSS JOIN LATERAL (
            VALUES
                ('list_price_nis', l.car #> '{{list_price,price_nis}}'),
                ('importer', l.car #> '{{list_price,importer}}'),
                ('airbags', l.car #> '{{specs,airbags}}'),
                ('weight_kg', l.car #> '{{specs,weight_kg}}')
            UNION ALL
            SELECT '{SAFETY_PREFIX}' || code, 'true'::jsonb
            FROM jsonb_array_elements_text(
                CASE WHEN jsonb_typeof(l.car #> '{{specs,safety_systems}}') = 'array'
                     THEN l.car #> '{{specs,safety_systems}}'
                     ELSE '[]'::jsonb
                END
            ) AS safety (code)
        ) AS card (name, value)
        WHERE l.status <> 'closed'
          AND card.value IS NOT NULL
          AND jsonb_typeof(card.value) <> 'null'
          AND NOT EXISTS (
              SELECT 1 FROM listing.facts AS existing
              WHERE existing.listing_id = l.id
                AND existing.source = 'registry'
                AND existing.name = card.name
          )
    """)


def downgrade() -> None:
    names = ", ".join(f"'{name}'" for name in FACT_NAMES)
    op.execute(f"""
        DELETE FROM listing.facts
        WHERE source = 'registry'
          AND (name IN ({names}) OR name LIKE '{SAFETY_PREFIX}%')
    """)
