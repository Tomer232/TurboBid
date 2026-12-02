"""listing and registry schemas (spec 001)

Creates schema `listing` (users, listings, listing_status_events, outbox) and
schema `registry` (vehicles). Runs from an empty database (NF-32).

Revision ID: 0001
Revises: 
Create Date: 2026-12-02 10:37:12.871200
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision: str = '0001'
down_revision: str | None = None
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.execute("CREATE SCHEMA IF NOT EXISTS listing")
    op.execute("CREATE SCHEMA IF NOT EXISTS registry")
    op.create_table('outbox',
    sa.Column('id', sa.UUID(), nullable=False),
    sa.Column('event_type', sa.String(length=64), nullable=False),
    sa.Column('payload', postgresql.JSONB(astext_type=sa.Text()), nullable=False),
    sa.Column('created_at', sa.DateTime(timezone=True), server_default=sa.text('now()'), nullable=False),
    sa.Column('sent_at', sa.DateTime(timezone=True), nullable=True),
    sa.PrimaryKeyConstraint('id', name=op.f('pk_outbox')),
    schema='listing'
    )
    op.create_index('ix_outbox_unsent', 'outbox', ['created_at'], unique=False, schema='listing', postgresql_where=sa.text('sent_at IS NULL'))
    op.create_table('users',
    sa.Column('id', sa.UUID(), nullable=False),
    sa.Column('email', sa.String(length=254), nullable=False),
    sa.Column('display_name', sa.String(length=40), nullable=False),
    sa.Column('password_hash', sa.Text(), nullable=False),
    sa.Column('locale', sa.String(length=2), server_default=sa.text("'he'"), nullable=False),
    sa.Column('created_at', sa.DateTime(timezone=True), server_default=sa.text('now()'), nullable=False),
    sa.CheckConstraint("locale IN ('he', 'en')", name=op.f('ck_users_locale')),
    sa.PrimaryKeyConstraint('id', name=op.f('pk_users')),
    sa.UniqueConstraint('email', name=op.f('uq_users_email')),
    schema='listing'
    )
    op.create_table('vehicles',
    sa.Column('plate', sa.String(length=8), nullable=False),
    sa.Column('make_code', sa.Text(), nullable=True),
    sa.Column('make_he', sa.Text(), nullable=True),
    sa.Column('model_code', sa.Text(), nullable=True),
    sa.Column('model_he', sa.Text(), nullable=True),
    sa.Column('model_type', sa.Text(), nullable=True),
    sa.Column('commercial_name', sa.Text(), nullable=True),
    sa.Column('trim', sa.Text(), nullable=True),
    sa.Column('year', sa.Integer(), nullable=True),
    sa.Column('colour_he', sa.Text(), nullable=True),
    sa.Column('fuel_he', sa.Text(), nullable=True),
    sa.Column('fuel', sa.String(length=16), nullable=True),
    sa.Column('owner_type_he', sa.Text(), nullable=True),
    sa.Column('owner_type', sa.String(length=16), nullable=True),
    sa.Column('vin', sa.Text(), nullable=True),
    sa.Column('last_test_date', sa.Date(), nullable=True),
    sa.Column('test_valid_until', sa.Date(), nullable=True),
    sa.Column('first_registration', sa.String(length=7), nullable=True),
    sa.Column('data_date', sa.Date(), nullable=False),
    sa.CheckConstraint("first_registration IS NULL OR first_registration ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'", name=op.f('ck_vehicles_first_registration')),
    sa.CheckConstraint("fuel IS NULL OR fuel IN ('petrol', 'diesel', 'electric', 'hybrid_petrol', 'hybrid_diesel', 'lpg')", name=op.f('ck_vehicles_fuel')),
    sa.CheckConstraint("owner_type IS NULL OR owner_type IN ('private', 'leasing', 'company', 'dealer', 'rental')", name=op.f('ck_vehicles_owner_type')),
    sa.CheckConstraint("plate ~ '^[0-9]{7,8}$'", name=op.f('ck_vehicles_plate_digits')),
    sa.PrimaryKeyConstraint('plate', name=op.f('pk_vehicles')),
    schema='registry'
    )
    op.create_table('listings',
    sa.Column('id', sa.UUID(), nullable=False),
    sa.Column('seller_id', sa.UUID(), nullable=False),
    sa.Column('plate', sa.String(length=8), nullable=False),
    sa.Column('car', postgresql.JSONB(astext_type=sa.Text()), nullable=False),
    sa.Column('car_make', sa.Text(), nullable=True),
    sa.Column('car_model', sa.Text(), nullable=True),
    sa.Column('car_year', sa.Integer(), nullable=True),
    sa.Column('mileage', sa.Integer(), nullable=False),
    sa.Column('rank_key', sa.Integer(), server_default=sa.text('0'), nullable=False),
    sa.Column('title', sa.String(length=120), nullable=False),
    sa.Column('description', sa.Text(), server_default=sa.text("''"), nullable=False),
    sa.Column('starting_price', sa.BigInteger(), nullable=False),
    sa.Column('reserve_price', sa.BigInteger(), nullable=True),
    sa.Column('duration', sa.String(length=3), nullable=False),
    sa.Column('status', sa.String(length=16), nullable=False),
    sa.Column('status_reason', postgresql.JSONB(astext_type=sa.Text()), nullable=True),
    sa.Column('ends_at', sa.DateTime(timezone=True), nullable=True),
    sa.Column('created_at', sa.DateTime(timezone=True), server_default=sa.text('now()'), nullable=False),
    sa.Column('updated_at', sa.DateTime(timezone=True), server_default=sa.text('now()'), nullable=False),
    sa.CheckConstraint("duration IN ('10m', '1h', '24h', '7d')", name=op.f('ck_listings_duration')),
    sa.CheckConstraint("plate ~ '^[0-9]{7,8}$'", name=op.f('ck_listings_plate_digits')),
    sa.CheckConstraint("status IN ('draft', 'checking', 'live', 'check_failed', 'closed')", name=op.f('ck_listings_status')),
    sa.CheckConstraint('mileage BETWEEN 0 AND 999999', name=op.f('ck_listings_mileage')),
    sa.CheckConstraint('reserve_price IS NULL OR reserve_price >= starting_price', name=op.f('ck_listings_reserve')),
    sa.CheckConstraint('starting_price >= 1', name=op.f('ck_listings_starting_price')),
    sa.ForeignKeyConstraint(['seller_id'], ['listing.users.id'], name=op.f('fk_listings_seller_id_users')),
    sa.PrimaryKeyConstraint('id', name=op.f('pk_listings')),
    schema='listing'
    )
    op.create_index('ix_listings_public_order', 'listings', ['status', sa.literal_column('rank_key DESC'), 'ends_at'], unique=False, schema='listing')
    op.create_index('ix_listings_seller', 'listings', ['seller_id', 'created_at'], unique=False, schema='listing')
    op.create_index('uq_listings_plate_active', 'listings', ['plate'], unique=True, schema='listing', postgresql_where=sa.text("status IN ('checking', 'live')"))
    op.create_table('listing_status_events',
    sa.Column('id', sa.UUID(), nullable=False),
    sa.Column('listing_id', sa.UUID(), nullable=False),
    sa.Column('from_status', sa.String(length=16), nullable=True),
    sa.Column('to_status', sa.String(length=16), nullable=False),
    sa.Column('reason', postgresql.JSONB(astext_type=sa.Text()), nullable=False),
    sa.Column('created_at', sa.DateTime(timezone=True), server_default=sa.text('now()'), nullable=False),
    sa.ForeignKeyConstraint(['listing_id'], ['listing.listings.id'], name=op.f('fk_listing_status_events_listing_id_listings')),
    sa.PrimaryKeyConstraint('id', name=op.f('pk_listing_status_events')),
    schema='listing'
    )
    op.create_index('ix_listing_status_events_listing', 'listing_status_events', ['listing_id', 'created_at'], unique=False, schema='listing')


def downgrade() -> None:
    op.drop_index('ix_listing_status_events_listing', table_name='listing_status_events', schema='listing')
    op.drop_table('listing_status_events', schema='listing')
    op.drop_index('uq_listings_plate_active', table_name='listings', schema='listing', postgresql_where=sa.text("status IN ('checking', 'live')"))
    op.drop_index('ix_listings_seller', table_name='listings', schema='listing')
    op.drop_index('ix_listings_public_order', table_name='listings', schema='listing')
    op.drop_table('listings', schema='listing')
    op.drop_table('vehicles', schema='registry')
    op.drop_table('users', schema='listing')
    op.drop_index('ix_outbox_unsent', table_name='outbox', schema='listing', postgresql_where=sa.text('sent_at IS NULL'))
    op.drop_table('outbox', schema='listing')
    op.execute("DROP SCHEMA IF EXISTS registry")
