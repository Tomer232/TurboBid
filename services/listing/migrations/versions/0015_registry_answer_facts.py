"""registry facts for the values the listing page shows (spec 030 RA-1)

Submission now also stores fuel, trim, gearbox, body type, horsepower, engine size, engine
model and seats as registry facts (F-2). A listing submitted before that gets them here
from its stored car card, dated like its other registry facts, so the assistant can cite
them. A closed listing, or one without registry facts, is left alone. A fact the listing
already has is not added again, so running this twice adds nothing.

Revision ID: 0015
Revises: 0014
Create Date: 2026-12-08 12:00:00
"""

from collections.abc import Sequence

from alembic import op

revision: str = "0015"
down_revision: str | None = "0014"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

FACT_NAMES = (
    "fuel",
    "trim",
    "engine_model",
    "gearbox",
    "body_type",
    "horsepower",
    "engine_cc",
    "seats",
)

# The seat count as `listing.registry.car_seat_count` reads it: the spec sheet's seats column, when
# it is a whole number.
SEATS = """
    to_jsonb((
        SELECT (s.extra ->> 'mispar_moshavim')::integer
        FROM registry.model_specs AS s
        WHERE s.make_code = l.car ->> 'make_code'
          AND s.model_code = l.car ->> 'model_code'
          AND s.year = l.car_year
          AND s.model_type = coalesce(l.car ->> 'model_type', '')
          AND s.extra ->> 'mispar_moshavim' ~ '^[0-9]+$'
    ))
"""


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
        CROSS JOIN LATERAL (VALUES
            ('fuel', l.car -> 'fuel'),
            ('trim', l.car -> 'trim'),
            ('engine_model', l.car -> 'engine_model'),
            ('gearbox', l.car #> '{{specs,gearbox}}'),
            ('body_type', l.car #> '{{specs,body_type_he}}'),
            ('horsepower', l.car #> '{{specs,horsepower}}'),
            ('engine_cc', l.car #> '{{specs,engine_cc}}'),
            ('seats', {SEATS})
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
    op.execute(f"DELETE FROM listing.facts WHERE source = 'registry' AND name IN ({names})")
