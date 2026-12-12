"""051b. Start empty, without retroactively trusting pre-051 sources."""

from alembic import op

revision = "0028"
down_revision = "0027"


def upgrade() -> None:
    op.execute("""
        CREATE TABLE listing.history_vehicles (
            id uuid PRIMARY KEY,
            digest bytea UNIQUE NOT NULL CHECK (length(digest) = 32),
            revision bigint NOT NULL DEFAULT 0
        )
    """)
    op.execute("""
        CREATE TABLE listing.history_listings (
            listing_id uuid PRIMARY KEY REFERENCES listing.listings ON DELETE CASCADE,
            origin text NOT NULL CHECK (origin IN ('genuine','presentation')),
            vehicle_id uuid REFERENCES listing.history_vehicles,
            evaluated_revision bigint,
            CHECK (vehicle_id IS NULL OR origin = 'genuine')
        )
    """)
    op.execute("""
        CREATE INDEX history_subscribers ON listing.history_listings (vehicle_id)
    """)
    op.execute("""
        CREATE TABLE listing.history_events (
            id uuid PRIMARY KEY,
            vehicle_id uuid NOT NULL REFERENCES listing.history_vehicles,
            kind text NOT NULL CHECK (kind IN ('mileage','service','repair','safety','claim')),
            value text NOT NULL,
            occurred_on date NOT NULL,
            incident_on date CHECK (kind = 'repair' AND incident_on <= occurred_on OR incident_on IS NULL),
            precision text NOT NULL CHECK (precision IN ('day','month')),
            category text NOT NULL CHECK (category IN ('registry','document')),
            rule_version integer NOT NULL,
            state text NOT NULL CHECK (state IN ('active','superseded','invalidated')),
            revision bigint NOT NULL,
            CHECK (CASE kind
                WHEN 'mileage' THEN value ~ '^[1-9][0-9]{0,8}$'
                WHEN 'service' THEN value = 'routine'
                WHEN 'repair' THEN value IN ('cosmetic_only','significant','serious_structural','unspecified')
                WHEN 'safety' THEN value IN ('repaired_inspected','serious_fault')
                WHEN 'claim' THEN value IN ('partial','total_loss','theft','unspecified')
            END)
        )
    """)
    op.execute("""
        CREATE UNIQUE INDEX active_vehicle_events ON listing.history_events
            (vehicle_id, occurred_on, kind, value, precision, incident_on)
            NULLS NOT DISTINCT WHERE state = 'active'
    """)
    # These source references deliberately survive removal of a listing or upload.
    op.execute("""
        CREATE TABLE listing.history_support (
            id uuid PRIMARY KEY,
            event_id uuid NOT NULL REFERENCES listing.history_events,
            listing_id uuid NOT NULL,
            source_id uuid NOT NULL,
            source_revision uuid NOT NULL,
            fact_key text NOT NULL,
            ingested_at timestamptz NOT NULL,
            UNIQUE (source_id, source_revision, fact_key)
        )
    """)
    op.execute("CREATE INDEX event_support ON listing.history_support (event_id)")
    op.execute("""
        CREATE TABLE listing.history_corrections (
            support_id uuid PRIMARY KEY REFERENCES listing.history_support,
            expected_revision bigint NOT NULL,
            corrected_id uuid NOT NULL REFERENCES listing.history_support,
            replacement_id uuid REFERENCES listing.history_support,
            reason text NOT NULL CHECK (reason IN ('superseded','invalidated')),
            validation_id uuid NOT NULL REFERENCES listing.history_support,
            corrected_at timestamptz NOT NULL,
            CHECK ((replacement_id IS NULL) = (reason = 'invalidated'))
        )
    """)


def downgrade() -> None:
    for table in ("corrections", "support", "events", "listings", "vehicles"):
        op.drop_table("history_" + table, schema="listing")
