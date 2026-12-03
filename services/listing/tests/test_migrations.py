"""Migrations: NF-32 (AC-22)."""

from __future__ import annotations

from alembic import command
from listing_testkit import alembic_config, recreate_database
from sqlalchemy import create_engine, inspect
from sqlalchemy.engine import make_url


def test_ac22_migrations_from_empty_to_head_and_back(database_url):
    """AC-22 / NF-32: an empty database migrates to head (and down to base and up again)."""
    url = make_url(database_url).set(database=make_url(database_url).database + "_mig")
    url_str = url.render_as_string(hide_password=False)
    recreate_database(url_str)
    cfg = alembic_config(url_str)
    command.upgrade(cfg, "head")
    engine = create_engine(url)
    insp = inspect(engine)
    assert set(insp.get_table_names(schema="listing")) >= {
        "users",
        "listings",
        "listing_status_events",
        "outbox",
        "alembic_version",
    }
    assert set(insp.get_table_names(schema="registry")) == {
        "vehicles",
        "mileage",
        "ownership",
        "recalls",
        "recall_campaigns",
        "model_specs",
        "list_prices",
        "plate_status",
        "licensed_garages",
        "datasets",
        "history",
        "load_runs",
        "model_stats",
    }  # spec 014 G-1.a; no staging tables (NF-32)
    vehicle_columns = {c["name"] for c in insp.get_columns("vehicles", schema="registry")}
    assert {"make_en", "vin_raw", "tyre_front", "tyre_rear", "engine_model"} <= vehicle_columns
    index_names = {i["name"] for i in insp.get_indexes("listings", schema="listing")}
    assert "uq_listings_plate_active" in index_names
    # Spec 002: bids table and the bid/close columns on listings.
    assert "bids" in insp.get_table_names(schema="listing")
    listing_columns = {c["name"] for c in insp.get_columns("listings", schema="listing")}
    assert {
        "current_price",
        "bid_count",
        "highest_bidder_id",
        "winner_id",
        "final_price",
        "outcome",
        "closed_at",
    } <= listing_columns
    bid_columns = {c["name"] for c in insp.get_columns("bids", schema="listing")}
    assert bid_columns == {"id", "listing_id", "bidder_id", "amount", "created_at"}
    # Spec 003: documents and photos.
    document_columns = {c["name"] for c in insp.get_columns("documents", schema="listing")}
    assert document_columns == {
        "id",
        "listing_id",
        "s3_key",
        "original_filename",
        "content_type",
        "size_bytes",
        "page_count",
        "sha256",
        "status",
        "created_at",
    }
    photo_columns = {c["name"] for c in insp.get_columns("photos", schema="listing")}
    assert photo_columns == {
        "id",
        "listing_id",
        "s3_key",
        "content_type",
        "size_bytes",
        "position",
        "created_at",
    }
    command.downgrade(cfg, "base")
    assert inspect(engine).get_table_names(schema="registry") == []
    command.upgrade(cfg, "head")
    engine.dispose()
