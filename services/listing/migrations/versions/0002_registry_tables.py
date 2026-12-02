"""registry tables (spec 014)

Extends registry.vehicles and adds the other registry tables. Staging tables are
created and dropped by the loader, not here (NF-32).

Revision ID: 0002
Revises: 0001
Create Date: 2026-12-02 12:00:00
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision: str = "0002"
down_revision: str | None = "0001"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

OWNER_TYPES = "'private', 'leasing', 'company', 'dealer', 'rental', 'other'"
OLD_OWNER_TYPES = "'private', 'leasing', 'company', 'dealer', 'rental'"
ORIGINAL_USES = (
    "'leasing', 'rental', 'driving_school', 'personal_import_used', 'state_fleet', "
    "'tourism', 'other'"
)
RECALL_CATEGORIES = (
    "'brakes', 'airbags', 'seat_belts', 'steering_suspension', 'engine', 'fuel_system', "
    "'drivetrain', 'exhaust', 'body_chassis', 'electrics_ac', 'safety_system', 'stability', "
    "'accessories', 'other'"
)
PLATE_STATUSES = (
    "'personal_import', 'inactive', 'cancelled', 'motorcycle', 'truck', 'public_vehicle'"
)


def upgrade() -> None:
    # vehicles: 001's columns stay; four new ones plus the raw VIN (G-7.a).
    for column in ("make_en", "vin_raw", "tyre_front", "tyre_rear", "engine_model"):
        op.add_column("vehicles", sa.Column(column, sa.Text(), nullable=True), schema="registry")
    op.drop_constraint(op.f("ck_vehicles_owner_type"), "vehicles", schema="registry", type_="check")
    op.create_check_constraint(
        op.f("ck_vehicles_owner_type"),
        "vehicles",
        f"owner_type IS NULL OR owner_type IN ({OWNER_TYPES})",
        schema="registry",
    )

    op.create_table(
        "mileage",
        sa.Column("plate", sa.String(length=8), nullable=False),
        sa.Column("last_test_km", sa.Integer(), nullable=True),
        sa.Column("never_tested", sa.Boolean(), nullable=False),
        sa.Column("original_use", sa.String(length=24), nullable=True),
        sa.Column("original_use_he", sa.Text(), nullable=True),
        sa.Column("first_registered", sa.Date(), nullable=True),
        sa.Column("structural_change", sa.Boolean(), nullable=True),
        sa.Column("lpg_added", sa.Boolean(), nullable=True),
        sa.Column("colour_changed", sa.Boolean(), nullable=True),
        sa.Column("tyre_changed", sa.Boolean(), nullable=True),
        sa.CheckConstraint(
            f"original_use IS NULL OR original_use IN ({ORIGINAL_USES})",
            name=op.f("ck_mileage_original_use"),
        ),
        sa.CheckConstraint(
            "last_test_km IS NULL OR last_test_km > 0", name=op.f("ck_mileage_last_test_km")
        ),
        sa.PrimaryKeyConstraint("plate", name=op.f("pk_mileage")),
        schema="registry",
    )
    op.create_table(
        "ownership",
        sa.Column("plate", sa.String(length=8), nullable=False),
        sa.Column("start_month", sa.String(length=7), nullable=False),
        sa.Column("owner_type", sa.String(length=16), nullable=False),
        sa.Column("owner_type_he", sa.Text(), nullable=True),
        sa.CheckConstraint(f"owner_type IN ({OWNER_TYPES})", name=op.f("ck_ownership_owner_type")),
        sa.CheckConstraint(
            "start_month ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'", name=op.f("ck_ownership_start_month")
        ),
        sa.PrimaryKeyConstraint("plate", "start_month", name=op.f("pk_ownership")),
        schema="registry",
    )
    op.create_table(
        "recalls",
        sa.Column("plate", sa.String(length=8), nullable=False),
        sa.Column("recall_id", sa.BigInteger(), nullable=False),
        sa.Column("recall_type", sa.String(length=24), nullable=True),
        sa.Column("recall_type_he", sa.Text(), nullable=True),
        sa.Column("category", sa.String(length=24), nullable=True),
        sa.Column("category_he", sa.Text(), nullable=True),
        sa.Column("description_he", sa.Text(), nullable=True),
        sa.Column("opened_on", sa.Date(), nullable=True),
        sa.CheckConstraint(
            "recall_type IS NULL OR recall_type IN ('safety_defect', 'service_campaign')",
            name=op.f("ck_recalls_recall_type"),
        ),
        sa.CheckConstraint(
            f"category IS NULL OR category IN ({RECALL_CATEGORIES})",
            name=op.f("ck_recalls_category"),
        ),
        sa.PrimaryKeyConstraint("plate", "recall_id", name=op.f("pk_recalls")),
        schema="registry",
    )
    op.create_table(
        "recall_campaigns",
        sa.Column("recall_id", sa.BigInteger(), nullable=False),
        sa.Column("maker", sa.Text(), nullable=True),
        sa.Column("model", sa.Text(), nullable=True),
        sa.Column("recall_year", sa.Integer(), nullable=True),
        sa.Column("build_from", sa.Date(), nullable=True),
        sa.Column("build_to", sa.Date(), nullable=True),
        sa.Column("fix_he", sa.Text(), nullable=True),
        sa.Column("importer", sa.Text(), nullable=True),
        sa.Column("phone", sa.Text(), nullable=True),
        sa.Column("website", sa.Text(), nullable=True),
        sa.PrimaryKeyConstraint("recall_id", name=op.f("pk_recall_campaigns")),
        schema="registry",
    )
    op.create_table(
        "model_specs",
        sa.Column("make_code", sa.Text(), nullable=False),
        sa.Column("model_code", sa.Text(), nullable=False),
        sa.Column("year", sa.Integer(), nullable=False),
        sa.Column("model_type", sa.Text(), nullable=False),
        sa.Column("horsepower", sa.Integer(), nullable=True),
        sa.Column("engine_cc", sa.Integer(), nullable=True),
        sa.Column("gearbox", sa.String(length=16), nullable=True),
        sa.Column("body_type_he", sa.Text(), nullable=True),
        sa.Column("airbags", sa.Integer(), nullable=True),
        sa.Column("safety", postgresql.JSONB(astext_type=sa.Text()), nullable=False),
        sa.Column("weight_kg", sa.Integer(), nullable=True),
        sa.Column("drive_technology_he", sa.Text(), nullable=True),
        sa.Column("extra", postgresql.JSONB(astext_type=sa.Text()), nullable=False),
        sa.CheckConstraint(
            "gearbox IS NULL OR gearbox IN ('automatic', 'manual')",
            name=op.f("ck_model_specs_gearbox"),
        ),
        sa.PrimaryKeyConstraint(
            "make_code", "model_code", "year", "model_type", name=op.f("pk_model_specs")
        ),
        schema="registry",
    )
    op.create_table(
        "list_prices",
        sa.Column("make_code", sa.Text(), nullable=False),
        sa.Column("model_code", sa.Text(), nullable=False),
        sa.Column("year", sa.Integer(), nullable=False),
        sa.Column("model_type", sa.Text(), nullable=False),
        sa.Column("price_nis", sa.BigInteger(), nullable=True),
        sa.Column("importer", sa.Text(), nullable=True),
        sa.PrimaryKeyConstraint(
            "make_code", "model_code", "year", "model_type", name=op.f("pk_list_prices")
        ),
        schema="registry",
    )
    op.create_table(
        "plate_status",
        sa.Column("plate", sa.String(length=8), nullable=False),
        sa.Column("status", sa.String(length=16), nullable=False),
        sa.CheckConstraint(f"status IN ({PLATE_STATUSES})", name=op.f("ck_plate_status_status")),
        sa.CheckConstraint("plate ~ '^[0-9]{1,8}$'", name=op.f("ck_plate_status_plate_digits")),
        sa.PrimaryKeyConstraint("plate", "status", name=op.f("pk_plate_status")),
        schema="registry",
    )
    op.create_table(
        "licensed_garages",
        sa.Column("licence_number", sa.BigInteger(), nullable=False),
        sa.Column("name", sa.Text(), nullable=True),
        sa.Column("garage_type_he", sa.Text(), nullable=True),
        sa.Column("town", sa.Text(), nullable=True),
        sa.Column("trades_he", postgresql.ARRAY(sa.Text()), nullable=False),
        sa.PrimaryKeyConstraint("licence_number", name=op.f("pk_licensed_garages")),
        schema="registry",
    )
    op.create_table(
        "datasets",
        sa.Column("name", sa.String(length=40), nullable=False),
        sa.Column("resource_id", sa.Text(), nullable=False),
        sa.Column("data_date", sa.Date(), nullable=True),
        sa.Column("row_count", sa.BigInteger(), nullable=True),
        sa.Column("last_run_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("last_status", sa.String(length=16), nullable=True),
        sa.Column("last_error", sa.Text(), nullable=True),
        sa.CheckConstraint(
            "last_status IS NULL OR last_status IN ('ok', 'failed')",
            name=op.f("ck_datasets_last_status"),
        ),
        sa.PrimaryKeyConstraint("name", name=op.f("pk_datasets")),
        schema="registry",
    )
    op.create_table(
        "history",
        sa.Column("id", sa.BigInteger(), sa.Identity(always=False), nullable=False),
        sa.Column("plate", sa.String(length=8), nullable=False),
        sa.Column("field", sa.String(length=32), nullable=False),
        sa.Column("old_value", sa.Text(), nullable=True),
        sa.Column("seen_until", sa.Date(), nullable=False),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_history")),
        schema="registry",
    )
    op.create_index(
        "ix_history_plate", "history", ["plate", "seen_until"], unique=False, schema="registry"
    )
    op.create_table(
        "load_runs",
        sa.Column("id", sa.UUID(), nullable=False),
        sa.Column("status", sa.String(length=16), nullable=False),
        sa.Column("datasets", postgresql.JSONB(astext_type=sa.Text()), nullable=False),
        sa.Column("results", postgresql.JSONB(astext_type=sa.Text()), nullable=False),
        sa.Column("error", sa.Text(), nullable=True),
        sa.Column("started_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("finished_at", sa.DateTime(timezone=True), nullable=True),
        sa.CheckConstraint(
            "status IN ('running', 'ok', 'partial', 'failed')", name=op.f("ck_load_runs_status")
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_load_runs")),
        schema="registry",
    )
    op.create_index(
        "ix_load_runs_started", "load_runs", ["started_at"], unique=False, schema="registry"
    )
    op.create_table(
        "model_stats",
        sa.Column("make_code", sa.Text(), nullable=False),
        sa.Column("model_code", sa.Text(), nullable=False),
        sa.Column("year", sa.Integer(), nullable=False),
        sa.Column("car_count", sa.Integer(), nullable=False),
        sa.Column("recall_campaigns", sa.Integer(), nullable=False),
        sa.Column("median_last_test_km", sa.Integer(), nullable=True),
        sa.Column("leasing_or_rental_share", sa.Float(), nullable=True),
        sa.Column("median_owner_count", sa.Float(), nullable=True),
        sa.Column("built_at", sa.DateTime(timezone=True), nullable=False),
        sa.PrimaryKeyConstraint("make_code", "model_code", "year", name=op.f("pk_model_stats")),
        schema="registry",
    )
    # G-6.b: history is append-only. No code path updates or deletes it; the database agrees.
    op.execute(
        """
        CREATE FUNCTION registry.history_append_only() RETURNS trigger
        LANGUAGE plpgsql AS $$
        BEGIN
            RAISE EXCEPTION 'registry.history is append-only';
        END;
        $$
        """
    )
    op.execute(
        "CREATE TRIGGER history_append_only BEFORE UPDATE OR DELETE ON registry.history "
        "FOR EACH ROW EXECUTE FUNCTION registry.history_append_only()"
    )


def downgrade() -> None:
    op.execute("DROP TRIGGER IF EXISTS history_append_only ON registry.history")
    op.execute("DROP FUNCTION IF EXISTS registry.history_append_only()")
    op.drop_table("model_stats", schema="registry")
    op.drop_index("ix_load_runs_started", table_name="load_runs", schema="registry")
    op.drop_table("load_runs", schema="registry")
    op.drop_index("ix_history_plate", table_name="history", schema="registry")
    op.drop_table("history", schema="registry")
    op.drop_table("datasets", schema="registry")
    op.drop_table("licensed_garages", schema="registry")
    op.drop_table("plate_status", schema="registry")
    op.drop_table("list_prices", schema="registry")
    op.drop_table("model_specs", schema="registry")
    op.drop_table("recall_campaigns", schema="registry")
    op.drop_table("recalls", schema="registry")
    op.drop_table("ownership", schema="registry")
    op.drop_table("mileage", schema="registry")
    op.execute("UPDATE registry.vehicles SET owner_type = NULL WHERE owner_type = 'other'")
    op.drop_constraint(op.f("ck_vehicles_owner_type"), "vehicles", schema="registry", type_="check")
    op.create_check_constraint(
        op.f("ck_vehicles_owner_type"),
        "vehicles",
        f"owner_type IS NULL OR owner_type IN ({OLD_OWNER_TYPES})",
        schema="registry",
    )
    for column in ("engine_model", "tyre_rear", "tyre_front", "vin_raw", "make_en"):
        op.drop_column("vehicles", column, schema="registry")
