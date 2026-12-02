"""Helpers shared by listing-service tests. Made-up rows only, no real plates."""

from __future__ import annotations

import os
import threading
import uuid
from datetime import date, datetime, timedelta
from pathlib import Path
from typing import Any

from alembic.config import Config
from fastapi.testclient import TestClient
from sqlalchemy import Engine, create_engine, text
from sqlalchemy.engine import make_url

SERVICE_DIR = Path(__file__).resolve().parents[1]
DEFAULT_URL = "postgresql+psycopg://turbobid:turbobid@localhost:5432/turbobid_test"


def database_url_from_env() -> str:
    return os.environ.get("TEST_DATABASE_URL", DEFAULT_URL)


def recreate_database(url: str) -> None:
    target = make_url(url)
    admin = create_engine(target.set(database="postgres"), isolation_level="AUTOCOMMIT")
    with admin.connect() as conn:
        conn.execute(text(f'DROP DATABASE IF EXISTS "{target.database}" WITH (FORCE)'))
        conn.execute(text(f'CREATE DATABASE "{target.database}"'))
    admin.dispose()


def alembic_config(url: str) -> Config:
    cfg = Config(str(SERVICE_DIR / "alembic.ini"))
    cfg.set_main_option("script_location", str(SERVICE_DIR / "migrations"))
    cfg.attributes["database_url"] = url
    return cfg


def vehicle_row(plate: str = "1234567", **overrides: Any) -> dict[str, Any]:
    row = {
        "plate": plate,
        "make_code": "413",
        "make_he": "טויוטה יפן",
        "make_en": "Toyota",
        "model_code": "1092",
        "model_he": "ZRE211L",
        "model_type": "P",
        "commercial_name": "COROLLA",
        "trim": "SUN",
        "year": 2019,
        "colour_he": "לבן",
        "fuel_he": "בנזין",
        "fuel": "petrol",
        "owner_type_he": "פרטי",
        "owner_type": "private",
        "vin": "TESTVIN0000000001",
        "last_test_date": date(2025, 5, 10),
        "test_valid_until": date(2026, 5, 9),
        "first_registration": "2019-04",
        "data_date": date(2026, 12, 1),
    }
    row.update(overrides)
    return row


def sign_up(
    client: TestClient,
    email: str | None = None,
    display_name: str = "Seller",
    password: str = "correct horse battery",  # noqa: S107 - test fixture
    **extra: Any,
) -> dict[str, Any]:
    email = email or f"user-{uuid.uuid4().hex[:8]}@example.com"
    resp = client.post(
        "/api/v1/users",
        json={"email": email, "display_name": display_name, "password": password, **extra},
    )
    assert resp.status_code == 201, resp.text
    return resp.json()


def listing_body(plate: str = "1234567", **overrides: Any) -> dict[str, Any]:
    body = {
        "plate": plate,
        "mileage": 85000,
        "title": "Family car, one owner",
        "description": "Serviced at the dealer.",
        "starting_price": 50000,
        "reserve_price": 60000,
        "duration": "24h",
    }
    body.update(overrides)
    return body


def create_listing(client: TestClient, plate: str = "1234567", **overrides: Any) -> dict:
    resp = client.post("/api/v1/listings", json=listing_body(plate, **overrides))
    assert resp.status_code == 201, resp.text
    return resp.json()


def transition(client: TestClient, listing_id: str, to: str, code: str = "test") -> Any:
    return client.post(
        f"/internal/v1/listings/{listing_id}/transitions",
        json={"to": to, "reason": {"code": code, "message": "", "details": {}}},
    )


def make_live(client: TestClient, plate: str = "1234567", **overrides: Any) -> dict:
    listing = create_listing(client, plate, **overrides)
    assert client.post(f"/api/v1/listings/{listing['id']}/submit").status_code == 202
    resp = transition(client, listing["id"], "live")
    assert resp.status_code == 200, resp.text
    return resp.json()


# ---------- spec 002: bids and close ----------


class FakeClock:
    """A clock tests move by hand (NF-11). Installed as `app.state.clock`."""

    def __init__(self, now: datetime) -> None:
        self._now = now
        self._lock = threading.Lock()

    def __call__(self) -> datetime:
        with self._lock:
            return self._now

    def set(self, at: datetime) -> None:
        with self._lock:
            self._now = at

    def advance(self, delta: timedelta) -> None:
        with self._lock:
            self._now = self._now + delta


def bid(client: TestClient, listing_id: str, amount: Any) -> Any:
    return client.post(f"/api/v1/listings/{listing_id}/bids", json={"amount": amount})


def close(client: TestClient, listing_id: str) -> Any:
    return client.post(f"/internal/v1/listings/{listing_id}/close")


def end_now(engine: Engine, listing_id: str) -> None:
    """Move a live listing's ends_at into the past, as if its time had run out."""
    with engine.begin() as conn:
        conn.execute(
            text(
                "UPDATE listing.listings SET ends_at = now() - interval '1 second' WHERE id = :id"
            ),
            {"id": listing_id},
        )


def close_now(client: TestClient, engine: Engine, listing_id: str) -> dict:
    """End the auction and run the close operation (spec 002 B-9.a)."""
    end_now(engine, listing_id)
    resp = close(client, listing_id)
    assert resp.status_code == 200, resp.text
    return resp.json()
