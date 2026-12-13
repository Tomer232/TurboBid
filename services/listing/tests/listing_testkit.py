"""Helpers shared by listing-service tests. Made-up rows only, no real plates."""

from __future__ import annotations

import io
import os
import struct
import threading
import uuid
import zlib
from dataclasses import dataclass
from datetime import date, datetime, timedelta
from pathlib import Path
from typing import Any

from alembic.config import Config
from fastapi.testclient import TestClient
from pypdf import PdfWriter
from sqlalchemy import Engine, create_engine, text
from sqlalchemy.engine import make_url

SERVICE_DIR = Path(__file__).resolve().parents[1]
# 127.0.0.1, not localhost: on Windows localhost tries IPv6 ::1 first, which hangs for
# up to 130 s per connection when Postgres runs in WSL (only IPv4 is forwarded).
DEFAULT_URL = "postgresql+psycopg://turbobid:turbobid@127.0.0.1:5432/turbobid_test"
AWS_REGION = "us-east-1"
FILES_BUCKET = "turbobid-files-test"
TEST_ADDRESS_HASH_SALT = "test-salt"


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
        "title": {"he": "רכב משפחתי, יד ראשונה", "en": "Family car, one owner"},
        "description": {"he": "טופל אצל היבואן.", "en": "Serviced at the dealer."},
        "starting_price": 50000,
        "reserve_price": 60000,
        "duration": "24h",
    }
    body.update(overrides)
    return body


def create_listing(
    client: TestClient, plate: str = "1234567", *, with_photo: bool = True, **overrides: Any
) -> dict:
    """A draft listing. It gets one photo unless `with_photo` is false, because submit
    requires one (spec 003 L-11.b)."""
    resp = client.post("/api/v1/listings", json=listing_body(plate, **overrides))
    assert resp.status_code == 201, resp.text
    listing = resp.json()
    if with_photo:
        assert add_photo(client, listing["id"]).status_code == 201
    return listing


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


# ---------- spec 003: photos, documents, AWS mocks ----------


@dataclass(frozen=True)
class AwsMocks:
    s3: Any
    sqs: Any
    queue_url: str


def png_bytes(seed: int = 0) -> bytes:
    """A valid 1x1 PNG; a different seed gives a different file (and hash)."""

    def chunk(kind: bytes, data: bytes) -> bytes:
        body = kind + data
        return struct.pack(">I", len(data)) + body + struct.pack(">I", zlib.crc32(body))

    pixel = bytes([0, seed % 256, (seed // 256) % 256, 200])  # filter byte, then RGB
    return (
        b"\x89PNG\r\n\x1a\n"
        + chunk(b"IHDR", struct.pack(">IIBBBBB", 1, 1, 8, 2, 0, 0, 0))
        + chunk(b"IDAT", zlib.compress(pixel))
        + chunk(b"IEND", b"")
    )


def dashboard_photo(when: datetime) -> bytes:
    from PIL import Image

    tags = Image.Exif()
    tags[34665] = {36867: when.strftime("%Y:%m:%d %H:%M:%S"), 36881: "+00:00"}
    tags[272] = "private device"
    buffer = io.BytesIO()
    Image.new("RGB", (30, 30)).save(buffer, format="JPEG", exif=tags)
    return buffer.getvalue()


def undated_photo() -> bytes:
    """An exported gauge photo: EXIF with a device and a modification time, but no
    DateTimeOriginal, so it has no usable capture time."""
    from PIL import Image

    tags = Image.Exif()
    tags[272] = "private device"
    tags[306] = "2026:12:12 09:00:00"
    buffer = io.BytesIO()
    Image.new("RGB", (1500, 2000)).save(buffer, format="JPEG", exif=tags)
    return buffer.getvalue()


def jpeg_bytes(seed: int = 0) -> bytes:
    """JPEG framing (SOI, a JFIF APP0 segment, EOI) around seed bytes. The service only
    sniffs the first bytes, so this is enough to be stored as a JPEG."""
    header = b"\xff\xd8\xff\xe0\x00\x10JFIF\x00\x01\x01\x00\x00\x01\x00\x01\x00\x00"
    return header + str(seed).encode() + b"\xff\xd9"


def pdf_bytes(pages: int = 1, seed: int = 0) -> bytes:
    writer = PdfWriter()
    for _ in range(pages):
        writer.add_blank_page(width=200, height=200)
    writer.add_metadata({"/Title": f"test document {seed}"})
    out = io.BytesIO()
    writer.write(out)
    return out.getvalue()


def upload(
    client: TestClient,
    listing_id: str,
    kind: str,
    data: bytes,
    filename: str = "file.bin",
    content_type: str = "application/octet-stream",
) -> Any:
    """POST a multipart `file` to /listings/{id}/{kind} (kind: documents or photos)."""
    return client.post(
        f"/api/v1/listings/{listing_id}/{kind}",
        files={"file": (filename, data, content_type)},
    )


def add_photo(client: TestClient, listing_id: str, data: bytes | None = None) -> Any:
    return upload(client, listing_id, "photos", data or png_bytes(), "car.png", "image/png")


def add_document(
    client: TestClient, listing_id: str, data: bytes, filename: str = "licence.pdf"
) -> Any:
    return upload(client, listing_id, "documents", data, filename, "application/pdf")


def object_keys(s3: Any, prefix: str = "") -> list[str]:
    listed = s3.list_objects_v2(Bucket=FILES_BUCKET, Prefix=prefix)
    return [item["Key"] for item in listed.get("Contents", [])]
