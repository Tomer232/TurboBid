"""Dated model comparisons: publications, cohort history and qualified current stats (060)."""

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects.postgresql import JSONB

revision = "0033"
down_revision = "0032"

COHORT_KEY = ("make_code", "model_type", "commercial_name", "year")


def new_model_stats_columns() -> tuple[sa.Column, ...]:
    """Rows built before spec 060 keep these null and read as legacy, never as a publication."""
    return (
        sa.Column("commercial_name", sa.Text()),
        sa.Column("model_type", sa.Text()),
        sa.Column("variant_car_count", sa.Integer()),
        sa.Column("data_date", sa.Date()),
        sa.Column("run_id", sa.UUID()),
        sa.Column("previous_data_date", sa.Date()),
        sa.Column("car_count_change", sa.Integer()),
        sa.Column("km_reading_count", sa.Integer()),
        sa.Column("no_test_count", sa.Integer()),
        sa.Column("mileage_withheld_reason", sa.Text()),
        sa.Column("median_test_age_months", sa.Float()),
        sa.Column("timeline_count", sa.Integer()),
        sa.Column("mileage_row_count", sa.Integer()),
        sa.Column("leasing_or_rental_count", sa.Integer()),
        sa.Column("open_recall_vehicles", sa.Integer()),
        sa.Column("colour_code", sa.Text()),
        sa.Column("colour_count", sa.Integer()),
        sa.Column("colour_recognized", sa.Integer()),
    )


def upgrade() -> None:
    op.create_table(
        "model_stats_publications",
        sa.Column("data_date", sa.Date(), primary_key=True),
        sa.Column("run_id", sa.UUID(), nullable=False),
        sa.Column("built_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("cohort_count", sa.Integer(), nullable=False),
        sa.Column("variant_key_count", sa.Integer(), nullable=False),
        schema="registry",
    )
    op.create_table(
        "model_cohort_history",
        sa.Column(
            "data_date",
            sa.Date(),
            sa.ForeignKey("registry.model_stats_publications.data_date"),
            nullable=False,
        ),
        sa.Column("make_code", sa.Text(), nullable=False),
        sa.Column("model_type", sa.Text(), nullable=False),
        sa.Column("commercial_name", sa.Text(), nullable=False),
        sa.Column("year", sa.Integer(), nullable=False),
        sa.Column("run_id", sa.UUID(), nullable=False),
        sa.Column("car_count", sa.Integer(), nullable=False),
        sa.Column("km_reading_count", sa.Integer(), nullable=False),
        sa.Column("no_test_count", sa.Integer(), nullable=False),
        sa.Column("mileage_withheld_reason", sa.Text()),
        sa.Column("median_last_test_km", sa.Integer()),
        sa.Column("median_test_age_months", sa.Float()),
        sa.Column("timeline_count", sa.Integer(), nullable=False),
        sa.Column("median_owner_count", sa.Float()),
        sa.Column("mileage_row_count", sa.Integer(), nullable=False),
        sa.Column("leasing_or_rental_count", sa.Integer()),
        sa.Column("open_recall_vehicles", sa.Integer(), nullable=False),
        sa.Column("recall_campaigns", sa.Integer(), nullable=False),
        sa.Column("colour_code", sa.Text()),
        sa.Column("colour_count", sa.Integer()),
        sa.Column("colour_recognized", sa.Integer(), nullable=False),
        sa.PrimaryKeyConstraint("data_date", *COHORT_KEY, name=op.f("pk_model_cohort_history")),
        sa.CheckConstraint("car_count >= 30", name=op.f("ck_model_cohort_history_min_cars")),
        sa.CheckConstraint(
            "mileage_withheld_reason IS NULL OR mileage_withheld_reason IN "
            "('too_few_readings', 'insufficient_comparable_readings')",
            name=op.f("ck_model_cohort_history_mileage_withheld_reason"),
        ),
        schema="registry",
    )
    for column in new_model_stats_columns():
        op.add_column("model_stats", column, schema="registry")
    op.add_column("load_runs", sa.Column("model_stats", JSONB()), schema="registry")


def downgrade() -> None:
    op.drop_column("load_runs", "model_stats", schema="registry")
    for column in reversed(new_model_stats_columns()):
        op.drop_column("model_stats", column.name, schema="registry")
    op.drop_table("model_cohort_history", schema="registry")
    op.drop_table("model_stats_publications", schema="registry")
