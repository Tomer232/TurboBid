"""Tables owned by listing-service: schema `listing` and schema `registry`."""

from __future__ import annotations

import enum
import uuid
from datetime import date, datetime

from sqlalchemy import (
    BigInteger,
    CheckConstraint,
    Date,
    DateTime,
    ForeignKey,
    Index,
    Integer,
    MetaData,
    String,
    Text,
    func,
    text,
)
from sqlalchemy.dialects.postgresql import JSONB, UUID
from sqlalchemy.orm import DeclarativeBase, Mapped, mapped_column

LISTING_SCHEMA = "listing"
REGISTRY_SCHEMA = "registry"

NAMING = {
    "ix": "ix_%(table_name)s_%(column_0_N_name)s",
    "uq": "uq_%(table_name)s_%(column_0_N_name)s",
    "ck": "ck_%(table_name)s_%(constraint_name)s",
    "fk": "fk_%(table_name)s_%(column_0_name)s_%(referred_table_name)s",
    "pk": "pk_%(table_name)s",
}


class Base(DeclarativeBase):
    metadata = MetaData(naming_convention=NAMING)


class ListingStatus(enum.StrEnum):
    draft = "draft"
    checking = "checking"
    live = "live"
    check_failed = "check_failed"
    closed = "closed"


class Duration(enum.StrEnum):
    m10 = "10m"
    h1 = "1h"
    h24 = "24h"
    d7 = "7d"


class Fuel(enum.StrEnum):
    petrol = "petrol"
    diesel = "diesel"
    electric = "electric"
    hybrid_petrol = "hybrid_petrol"
    hybrid_diesel = "hybrid_diesel"
    lpg = "lpg"


class OwnerType(enum.StrEnum):
    private = "private"
    leasing = "leasing"
    company = "company"
    dealer = "dealer"
    rental = "rental"


def _in(values: type[enum.StrEnum]) -> str:
    return ", ".join(f"'{v.value}'" for v in values)


# Only these statuses block a second listing of the same plate (L-13).
PLATE_LOCKING_STATUSES = (ListingStatus.checking.value, ListingStatus.live.value)
PLATE_LOCK_INDEX = "uq_listings_plate_active"


class User(Base):
    __tablename__ = "users"
    __table_args__ = (
        CheckConstraint("locale IN ('he', 'en')", name="locale"),
        {"schema": LISTING_SCHEMA},
    )

    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True)
    email: Mapped[str] = mapped_column(String(254), unique=True)
    display_name: Mapped[str] = mapped_column(String(40))
    password_hash: Mapped[str] = mapped_column(Text)
    locale: Mapped[str] = mapped_column(String(2), server_default=text("'he'"))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())


class Listing(Base):
    __tablename__ = "listings"
    __table_args__ = (
        CheckConstraint(f"status IN ({_in(ListingStatus)})", name="status"),
        CheckConstraint(f"duration IN ({_in(Duration)})", name="duration"),
        CheckConstraint("plate ~ '^[0-9]{7,8}$'", name="plate_digits"),
        CheckConstraint("mileage BETWEEN 0 AND 999999", name="mileage"),
        CheckConstraint("starting_price >= 1", name="starting_price"),
        CheckConstraint("reserve_price IS NULL OR reserve_price >= starting_price", name="reserve"),
        # L-13: at most one listing per plate in checking or live, enforced by the database.
        Index(
            PLATE_LOCK_INDEX,
            "plate",
            unique=True,
            postgresql_where=text("status IN ('checking', 'live')"),
        ),
        Index("ix_listings_public_order", "status", text("rank_key DESC"), "ends_at"),
        Index("ix_listings_seller", "seller_id", "created_at"),
        {"schema": LISTING_SCHEMA},
    )

    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True)
    seller_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey(f"{LISTING_SCHEMA}.users.id")
    )
    plate: Mapped[str] = mapped_column(String(8))
    car: Mapped[dict] = mapped_column(JSONB)
    car_make: Mapped[str | None] = mapped_column(Text)
    car_model: Mapped[str | None] = mapped_column(Text)
    car_year: Mapped[int | None] = mapped_column(Integer)
    mileage: Mapped[int] = mapped_column(Integer)
    rank_key: Mapped[int] = mapped_column(Integer, server_default=text("0"))
    title: Mapped[str] = mapped_column(String(120))
    description: Mapped[str] = mapped_column(Text, server_default=text("''"))
    starting_price: Mapped[int] = mapped_column(BigInteger)
    reserve_price: Mapped[int | None] = mapped_column(BigInteger)
    duration: Mapped[str] = mapped_column(String(3))
    status: Mapped[str] = mapped_column(String(16))
    status_reason: Mapped[dict | None] = mapped_column(JSONB)
    ends_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())


class ListingStatusEvent(Base):
    __tablename__ = "listing_status_events"
    __table_args__ = (
        Index("ix_listing_status_events_listing", "listing_id", "created_at"),
        {"schema": LISTING_SCHEMA},
    )

    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True)
    listing_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey(f"{LISTING_SCHEMA}.listings.id")
    )
    from_status: Mapped[str | None] = mapped_column(String(16))
    to_status: Mapped[str] = mapped_column(String(16))
    reason: Mapped[dict] = mapped_column(JSONB)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())


class Outbox(Base):
    __tablename__ = "outbox"
    __table_args__ = (
        Index("ix_outbox_unsent", "created_at", postgresql_where=text("sent_at IS NULL")),
        {"schema": LISTING_SCHEMA},
    )

    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True)
    event_type: Mapped[str] = mapped_column(String(64))
    payload: Mapped[dict] = mapped_column(JSONB)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    sent_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))


class Vehicle(Base):
    """registry.vehicles: one row per active car (loaded by spec 014)."""

    __tablename__ = "vehicles"
    __table_args__ = (
        CheckConstraint("plate ~ '^[0-9]{7,8}$'", name="plate_digits"),
        CheckConstraint(f"fuel IS NULL OR fuel IN ({_in(Fuel)})", name="fuel"),
        CheckConstraint(
            f"owner_type IS NULL OR owner_type IN ({_in(OwnerType)})", name="owner_type"
        ),
        CheckConstraint(
            "first_registration IS NULL OR first_registration ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'",
            name="first_registration",
        ),
        {"schema": REGISTRY_SCHEMA},
    )

    plate: Mapped[str] = mapped_column(String(8), primary_key=True)
    make_code: Mapped[str | None] = mapped_column(Text)
    make_he: Mapped[str | None] = mapped_column(Text)
    model_code: Mapped[str | None] = mapped_column(Text)
    model_he: Mapped[str | None] = mapped_column(Text)
    model_type: Mapped[str | None] = mapped_column(Text)
    commercial_name: Mapped[str | None] = mapped_column(Text)
    trim: Mapped[str | None] = mapped_column(Text)
    year: Mapped[int | None] = mapped_column(Integer)
    colour_he: Mapped[str | None] = mapped_column(Text)
    fuel_he: Mapped[str | None] = mapped_column(Text)
    fuel: Mapped[str | None] = mapped_column(String(16))
    owner_type_he: Mapped[str | None] = mapped_column(Text)
    owner_type: Mapped[str | None] = mapped_column(String(16))
    vin: Mapped[str | None] = mapped_column(Text)
    last_test_date: Mapped[date | None] = mapped_column(Date)
    test_valid_until: Mapped[date | None] = mapped_column(Date)
    first_registration: Mapped[str | None] = mapped_column(String(7))
    data_date: Mapped[date] = mapped_column(Date)
