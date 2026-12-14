"""Tables owned by listing-service: schema `listing` and schema `registry`."""

from __future__ import annotations

import enum
import uuid
from datetime import date, datetime
from typing import Any

from sqlalchemy import (
    BigInteger,
    Boolean,
    CheckConstraint,
    Date,
    DateTime,
    Float,
    ForeignKey,
    Identity,
    Index,
    Integer,
    MetaData,
    SmallInteger,
    String,
    Text,
    UniqueConstraint,
    func,
    text,
)
from sqlalchemy.dialects.postgresql import ARRAY, JSONB, UUID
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


class Outcome(enum.StrEnum):
    """B-9.a: how a closed auction ended."""

    sold = "sold"
    reserve_not_met = "reserve_not_met"
    no_bids = "no_bids"


class TitleSource(enum.StrEnum):
    """059E AT-3: where one language of a listing's title came from."""

    legacy = "legacy"
    automatic = "automatic"
    manual = "manual"


class Duration(enum.StrEnum):
    m10 = "10m"
    h1 = "1h"
    h24 = "24h"
    d7 = "7d"
    d30 = "30d"
    custom = "custom"  # Spec 021 LS-9: ends at the seller's chosen `custom_ends_at`


class Fuel(enum.StrEnum):
    petrol = "petrol"
    diesel = "diesel"
    electric = "electric"
    hybrid_petrol = "hybrid_petrol"
    hybrid_diesel = "hybrid_diesel"
    lpg = "lpg"


class DriveTechnology(enum.StrEnum):
    conventional = "conventional"
    hybrid = "hybrid"
    plug_in_hybrid = "plug_in_hybrid"


HYBRID_DRIVE_TECHNOLOGIES = (DriveTechnology.hybrid, DriveTechnology.plug_in_hybrid)


class OwnerType(enum.StrEnum):
    private = "private"
    leasing = "leasing"
    company = "company"
    dealer = "dealer"
    rental = "rental"
    other = "other"  # G-7.b: an unknown value never fails the load


class OriginalUse(enum.StrEnum):
    leasing = "leasing"
    rental = "rental"
    driving_school = "driving_school"
    personal_import_used = "personal_import_used"
    state_fleet = "state_fleet"
    tourism = "tourism"
    other = "other"


class RecallType(enum.StrEnum):
    safety_defect = "safety_defect"
    service_campaign = "service_campaign"


class RecallCategory(enum.StrEnum):
    brakes = "brakes"
    airbags = "airbags"
    seat_belts = "seat_belts"
    steering_suspension = "steering_suspension"
    engine = "engine"
    fuel_system = "fuel_system"
    drivetrain = "drivetrain"
    exhaust = "exhaust"
    body_chassis = "body_chassis"
    electrics_ac = "electrics_ac"
    safety_system = "safety_system"
    stability = "stability"
    accessories = "accessories"
    other = "other"


class Gearbox(enum.StrEnum):
    automatic = "automatic"
    manual = "manual"


class BodyType(enum.StrEnum):
    """Spec 015 F-2: the registry's body type (`merkav`) through registry_body_types."""

    sedan = "sedan"
    hatchback = "hatchback"
    station = "station"
    suv = "suv"
    mpv = "mpv"
    coupe = "coupe"
    convertible = "convertible"
    pickup = "pickup"
    van = "van"
    other = "other"


class PlateStatus(enum.StrEnum):
    """G-2: the status lists the plate lookup needs, plate and status only."""

    personal_import = "personal_import"
    inactive = "inactive"
    cancelled = "cancelled"
    motorcycle = "motorcycle"
    truck = "truck"
    public_vehicle = "public_vehicle"


class DatasetStatus(enum.StrEnum):
    ok = "ok"
    failed = "failed"


class RunStatus(enum.StrEnum):
    running = "running"
    ok = "ok"
    partial = "partial"
    failed = "failed"


class MileageLabel(enum.StrEnum):
    """C-8: where the listing's mileage is confirmed from."""

    registry = "registry"
    confirmed_by_document = "confirmed_by_document"
    seller_reported = "seller_reported"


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
    # 056 Demo B: None for an account that signs in only with Google.
    password_hash: Mapped[str | None] = mapped_column(Text)
    locale: Mapped[str] = mapped_column(String(2), server_default=text("'he'"))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())


class UserIdentity(Base):
    """056 Demo B: an external sign-in identity, by the provider's stable subject. One per
    provider per user, and one user per subject."""

    __tablename__ = "user_identities"
    __table_args__ = (
        CheckConstraint("provider IN ('google')", name="provider"),
        UniqueConstraint("user_id", "provider"),
        {"schema": LISTING_SCHEMA},
    )

    provider: Mapped[str] = mapped_column(String(16), primary_key=True)
    subject: Mapped[str] = mapped_column(String(255), primary_key=True)
    user_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey(f"{LISTING_SCHEMA}.users.id", ondelete="CASCADE")
    )
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))


class SignInChallenge(Base):
    """056 Demo B: one Google sign-in attempt. The nonce goes to Google and must come back
    inside the credential; only its hash is kept. Used once, by the browser that holds the
    handoff cookie, in the language it started in."""

    __tablename__ = "sign_in_challenges"
    __table_args__ = (
        CheckConstraint("purpose IN ('sign_in', 'link')", name="purpose"),
        CheckConstraint("locale IN ('he', 'en')", name="locale"),
        Index("ix_sign_in_challenges_expires_at", "expires_at"),
        {"schema": LISTING_SCHEMA},
    )

    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True)
    purpose: Mapped[str] = mapped_column(String(8))
    browser_key: Mapped[str] = mapped_column(String(64))
    nonce_hash: Mapped[str] = mapped_column(String(64))
    locale: Mapped[str] = mapped_column(String(2))
    # The signed-in account a `link` challenge belongs to.
    user_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey(f"{LISTING_SCHEMA}.users.id", ondelete="CASCADE")
    )
    expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))


class ReturnIntent(Base):
    """056 Demo B: the one protected action a guest chose before signing in, kept for ten
    minutes and returned once to the same browser and the first account that signs in
    there. Only the handle's hash is stored."""

    __tablename__ = "return_intents"
    __table_args__ = (
        CheckConstraint(
            "action IN ('sell', 'bid', 'publish_question', 'contact_seller')", name="action"
        ),
        UniqueConstraint("browser_key"),
        Index("ix_return_intents_expires_at", "expires_at"),
        {"schema": LISTING_SCHEMA},
    )

    handle_hash: Mapped[str] = mapped_column(String(64), primary_key=True)
    browser_key: Mapped[str] = mapped_column(String(64))
    # Null until the first successful sign-in in this browser.
    user_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey(f"{LISTING_SCHEMA}.users.id", ondelete="CASCADE")
    )
    action: Mapped[str] = mapped_column(String(24))
    payload: Mapped[dict[str, Any]] = mapped_column(JSONB)
    expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))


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
        CheckConstraint(f"outcome IS NULL OR outcome IN ({_in(Outcome)})", name="outcome"),
        CheckConstraint("bid_count >= 0", name="bid_count"),
        Index("ix_listings_live_ends_at", "ends_at", postgresql_where=text("status = 'live'")),
        CheckConstraint(
            f"mileage_label IS NULL OR mileage_label IN ({_in(MileageLabel)})",
            name="mileage_label",
        ),
        CheckConstraint(f"title_source_he IN ({_in(TitleSource)})", name="title_source_he"),
        CheckConstraint(f"title_source_en IN ({_in(TitleSource)})", name="title_source_en"),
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
    mileage_review_open: Mapped[bool] = mapped_column(Boolean, server_default=text("false"))
    mileage_receipt: Mapped[str | None] = mapped_column(String(64))
    mileage: Mapped[int] = mapped_column(Integer)
    rank_key: Mapped[int] = mapped_column(Integer, server_default=text("0"))
    # Spec 021 LS-5: the title and description in both languages (L-17).
    title_he: Mapped[str] = mapped_column(String(120))
    title_en: Mapped[str] = mapped_column(String(120))
    # 059E AT-3: rows from before 059E are legacy; title_he and title_en stay the shown text.
    title_source_he: Mapped[str] = mapped_column(
        String(16), server_default=text("'legacy'"), default=TitleSource.legacy.value
    )
    title_source_en: Mapped[str] = mapped_column(
        String(16), server_default=text("'legacy'"), default=TitleSource.legacy.value
    )
    description_he: Mapped[str] = mapped_column(Text, server_default=text("''"))
    description_en: Mapped[str] = mapped_column(Text, server_default=text("''"))
    starting_price: Mapped[int] = mapped_column(BigInteger)
    reserve_price: Mapped[int | None] = mapped_column(BigInteger)
    duration: Mapped[str] = mapped_column(String(6))
    custom_ends_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    status: Mapped[str] = mapped_column(String(16))
    status_reason: Mapped[dict | None] = mapped_column(JSONB)
    ends_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    # Spec 002: bids and close.
    current_price: Mapped[int | None] = mapped_column(BigInteger)
    bid_count: Mapped[int] = mapped_column(Integer, server_default=text("0"), default=0)
    highest_bidder_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey(f"{LISTING_SCHEMA}.users.id")
    )
    winner_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey(f"{LISTING_SCHEMA}.users.id")
    )
    final_price: Mapped[int | None] = mapped_column(BigInteger)
    outcome: Mapped[str | None] = mapped_column(String(16))
    closed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    # Spec 006a: set by submit (registry_data_date) and by evaluate (mileage_label).
    mileage_label: Mapped[str | None] = mapped_column(String(24))
    mileage_photo_verified: Mapped[bool] = mapped_column(Boolean, server_default=text("false"))

    @property
    def advertised_mileage_label(self) -> str | None:
        # Before 052, an invoice or undated photo could earn the same stored label.
        if self.mileage_label == MileageLabel.registry:
            return MileageLabel.seller_reported.value
        if (
            self.mileage_label == MileageLabel.confirmed_by_document
            and not self.mileage_photo_verified
        ):
            return MileageLabel.seller_reported.value
        return self.mileage_label

    registry_data_date: Mapped[date | None] = mapped_column(Date)
    # Spec 017 CA-1: which submission the running check belongs to; submit adds one.
    check_attempt: Mapped[int] = mapped_column(Integer, server_default=text("0"), default=0)

    def title_in(self, locale: str) -> str:
        return self.title_he if locale == "he" else self.title_en


class Bid(Base):
    __tablename__ = "bids"
    __table_args__ = (
        CheckConstraint("amount >= 1", name="amount"),
        Index("ix_bids_listing", "listing_id", "created_at"),
        Index("ix_bids_bidder", "bidder_id", "listing_id"),
        {"schema": LISTING_SCHEMA},
    )

    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True)
    listing_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey(f"{LISTING_SCHEMA}.listings.id")
    )
    bidder_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey(f"{LISTING_SCHEMA}.users.id")
    )
    amount: Mapped[int] = mapped_column(BigInteger)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())


class ListingColourReview(Base):
    """Current photo review and the identity of the evidence used to produce it."""

    __tablename__ = "listing_colour_reviews"
    __table_args__ = ({"schema": LISTING_SCHEMA},)

    listing_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("listing.listings.id", ondelete="CASCADE"), primary_key=True
    )
    evidence: Mapped[dict] = mapped_column(JSONB)
    review: Mapped[dict | None] = mapped_column(JSONB)
    attempted_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))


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


class DocumentStatus(enum.StrEnum):
    """Spec 003 stores files (`uploaded`); spec 006 adds the outcomes of reading them."""

    uploaded = "uploaded"
    read = "read"
    unreadable = "unreadable"
    other_car = "other_car"


class DocumentCheckStatus(enum.StrEnum):
    """C-15: where a document is in the current check, for the seller to watch."""

    pending = "pending"
    reading = "reading"
    done = "done"
    failed = "failed"


class DocumentType(enum.StrEnum):
    """D-4: what the model classified the file as."""

    vehicle_licence = "vehicle_licence"
    claims_report = "claims_report"
    insurance_policy = "insurance_policy"
    inspection_report = "inspection_report"
    garage_invoice = "garage_invoice"
    odometer_photo = "odometer_photo"
    other = "other"


# ADR 010, spec 047 SC-1: the documents about the car itself, which buyers and the assistant
# see. Every other type, one added later included, is check-only: it feeds the badge rules
# and nothing a buyer can reach.
CAR_DOCUMENT_TYPES = frozenset(
    {
        DocumentType.vehicle_licence,
        DocumentType.garage_invoice,
        DocumentType.inspection_report,
        DocumentType.odometer_photo,
    }
)


class ReadMethod(enum.StrEnum):
    text = "text"  # PDF text layer
    image = "image"  # scan or photo


class UnreadableReason(enum.StrEnum):
    illegible = "illegible"
    empty = "empty"
    extraction_invalid = "extraction_invalid"


class FactSource(enum.StrEnum):
    registry = "registry"
    document = "document"
    seller = "seller"


class FactStatus(enum.StrEnum):
    verified = "verified"
    unverified = "unverified"


class BadgeName(enum.StrEnum):
    seller = "seller"
    car = "car"


class BadgeColour(enum.StrEnum):
    green = "green"
    yellow = "yellow"
    red = "red"
    grey = "grey"


class Document(Base):
    """A file the seller offers as evidence (D-1 to D-3). The object lives in S3 at `s3_key`.

    The reading columns (spec 006a) stay null until the worker stores a reading."""

    __tablename__ = "documents"
    __table_args__ = (
        UniqueConstraint("listing_id", "sha256"),
        CheckConstraint(f"status IN ({_in(DocumentStatus)})", name="status"),
        CheckConstraint(f"check_status IN ({_in(DocumentCheckStatus)})", name="check_status"),
        CheckConstraint("size_bytes > 0", name="size_bytes"),
        CheckConstraint(
            f"document_type IS NULL OR document_type IN ({_in(DocumentType)})",
            name="document_type",
        ),
        CheckConstraint(
            f"read_method IS NULL OR read_method IN ({_in(ReadMethod)})", name="read_method"
        ),
        CheckConstraint(
            f"unreadable_reason IS NULL OR unreadable_reason IN ({_in(UnreadableReason)})",
            name="unreadable_reason",
        ),
        {"schema": LISTING_SCHEMA},
    )

    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True)
    listing_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey(f"{LISTING_SCHEMA}.listings.id")
    )
    s3_key: Mapped[str] = mapped_column(Text)
    original_filename: Mapped[str] = mapped_column(Text)
    content_type: Mapped[str] = mapped_column(String(32))
    size_bytes: Mapped[int] = mapped_column(Integer)
    page_count: Mapped[int | None] = mapped_column(Integer)
    sha256: Mapped[str] = mapped_column(String(64))
    status: Mapped[str] = mapped_column(String(16))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    captured_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    submitted_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    # Spec 006a: the stored reading.
    document_type: Mapped[str | None] = mapped_column(String(24))
    read_method: Mapped[str | None] = mapped_column(String(8))
    issue_date: Mapped[date | None] = mapped_column(Date)
    issue_date_found: Mapped[bool | None] = mapped_column(Boolean)
    issuer: Mapped[str | None] = mapped_column(Text)
    summary: Mapped[str | None] = mapped_column(Text)
    unreadable_reason: Mapped[str | None] = mapped_column(String(24))
    licence_block: Mapped[dict[str, Any] | None] = mapped_column(JSONB(none_as_null=True))
    # Spec 016a CP-1. Rows from before it read as finished.
    check_status: Mapped[str] = mapped_column(
        String(8), server_default=DocumentCheckStatus.done.value
    )
    check_attempt: Mapped[int] = mapped_column(Integer, server_default="0")
    check_run: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True))
    check_run_until: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    check_deadline: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    check_failure: Mapped[str | None] = mapped_column(String(24))
    reading_revision: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True))

    def check_active(self, now: datetime) -> bool:
        return self.check_status in (DocumentCheckStatus.pending, DocumentCheckStatus.reading) and (
            self.check_deadline is None or self.check_deadline > now
        )


class Fact(Base):
    """One fact about a listing (C-1, D-6): from the registry, a document or the seller.

    A document's facts are deleted by the database with the document (D-15)."""

    __tablename__ = "facts"
    __table_args__ = (
        CheckConstraint(f"source IN ({_in(FactSource)})", name="source"),
        CheckConstraint(f"status IN ({_in(FactStatus)})", name="status"),
        CheckConstraint("(source = 'document') = (document_id IS NOT NULL)", name="document_id"),
        Index("ix_facts_listing", "listing_id", "source"),
        Index("ix_facts_document", "document_id"),
        {"schema": LISTING_SCHEMA},
    )

    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True)
    listing_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey(f"{LISTING_SCHEMA}.listings.id")
    )
    source: Mapped[str] = mapped_column(String(16))
    document_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey(f"{LISTING_SCHEMA}.documents.id", ondelete="CASCADE")
    )
    name: Mapped[str] = mapped_column(String(64))
    value: Mapped[Any] = mapped_column(JSONB)
    quote: Mapped[str | None] = mapped_column(Text)
    page: Mapped[int | None] = mapped_column(Integer)
    status: Mapped[str] = mapped_column(String(16))
    as_of: Mapped[date] = mapped_column(Date)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())


class Badge(Base):
    """The stored result of the badge rules for one listing and one badge (C-3 to C-13).

    C-9: the database refuses a badge whose reasons list is empty."""

    __tablename__ = "badges"
    __table_args__ = (
        CheckConstraint(f"badge IN ({_in(BadgeName)})", name="badge"),
        CheckConstraint(f"colour IN ({_in(BadgeColour)})", name="colour"),
        CheckConstraint(
            "jsonb_typeof(reasons) = 'array' AND jsonb_array_length(reasons) > 0",
            name="reasons_not_empty",
        ),
        {"schema": LISTING_SCHEMA},
    )

    listing_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey(f"{LISTING_SCHEMA}.listings.id"), primary_key=True
    )
    badge: Mapped[str] = mapped_column(String(16), primary_key=True)
    colour: Mapped[str] = mapped_column(String(8))
    reasons: Mapped[list] = mapped_column(JSONB)
    coverage: Mapped[dict] = mapped_column(JSONB)
    nudges: Mapped[list] = mapped_column(JSONB)
    evaluated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))


class Publication(Base):
    """051d. Keep the legacy badges and order writable for a single-switch rollback."""

    __tablename__ = "publications"
    __table_args__ = (
        Index("ix_publications_order", text("rank_key DESC"), "listing_id"),
        CheckConstraint(
            "jsonb_array_length(badges) = 2 AND "
            "jsonb_array_length(badges->0->'reasons') > 0 AND "
            "jsonb_array_length(badges->1->'reasons') > 0",
            name="pair",
        ),
        {"schema": LISTING_SCHEMA},
    )
    listing_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey(f"{LISTING_SCHEMA}.listings.id"), primary_key=True
    )
    revision: Mapped[int] = mapped_column(Integer)
    badges: Mapped[list] = mapped_column(JSONB)
    rank_key: Mapped[int] = mapped_column(BigInteger)
    fingerprint: Mapped[str] = mapped_column(String(64))
    semantic_key: Mapped[str] = mapped_column(String(64))


class BadgeActionKind(enum.StrEnum):
    missing_evidence = "missing_evidence"
    service_gap = "service_gap"
    seller_conflict = "seller_conflict"


class BadgeActionResponse(enum.StrEnum):
    serviced_without_records = "serviced_without_records"
    stored_unused = "stored_unused"
    missed_service = "missed_service"
    acknowledge_conflict = "acknowledge_conflict"


class EvaluationRevision(Base):
    """Spec 051c: advances with every evaluation and every accepted seller action choice, so
    a choice made on an older view of the evidence is refused. A listing without a row is
    at revision 0."""

    __tablename__ = "evaluation_revisions"
    __table_args__ = (CheckConstraint("revision > 0", name="revision"), {"schema": LISTING_SCHEMA})

    listing_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey(f"{LISTING_SCHEMA}.listings.id"), primary_key=True
    )
    revision: Mapped[int] = mapped_column(Integer)


class BadgeAction(Base):
    """Spec 051c: one private action for the listing's seller, keyed by its gap.

    Never part of a buyer response. `active` is false once the gap no longer appears in the
    current evaluation; the row is kept so a dismissal or answer survives the gap's return.
    """

    __tablename__ = "badge_actions"
    __table_args__ = (
        UniqueConstraint("listing_id", "gap_key"),
        CheckConstraint(f"kind IN ({_in(BadgeActionKind)})", name="kind"),
        CheckConstraint(
            f"response IS NULL OR response IN ({_in(BadgeActionResponse)})", name="response"
        ),
        CheckConstraint("NOT (dismissed AND response IS NOT NULL)", name="dismissed_or_answered"),
        {"schema": LISTING_SCHEMA},
    )

    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True)
    listing_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey(f"{LISTING_SCHEMA}.listings.id")
    )
    seller_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey(f"{LISTING_SCHEMA}.users.id")
    )
    gap_key: Mapped[str] = mapped_column(String(32))
    kind: Mapped[str] = mapped_column(String(24))
    reason_code: Mapped[str] = mapped_column(String(64))
    item: Mapped[str] = mapped_column(String(64))
    # Affected groups, document types, missing periods, source values, blocking and prompt.
    detail: Mapped[dict] = mapped_column(JSONB)
    active: Mapped[bool] = mapped_column(Boolean)
    dismissed: Mapped[bool] = mapped_column(Boolean, server_default=text("false"), default=False)
    response: Mapped[str | None] = mapped_column(String(32))
    responded_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    # The seller fact a confirmed missed service becomes, so a finding names its source.
    answer_fact_id: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True))
    # The last accepted choice and the revision it was made on, to recognise a replay.
    last_choice: Mapped[str | None] = mapped_column(String(32))
    last_choice_revision: Mapped[int | None] = mapped_column(Integer)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))


class Photo(Base):
    """A listing photo (L-11). Shown in `position` order; the lowest position is the cover."""

    __tablename__ = "photos"
    __table_args__ = (
        UniqueConstraint("listing_id", "position"),
        CheckConstraint("size_bytes > 0", name="size_bytes"),
        {"schema": LISTING_SCHEMA},
    )

    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True)
    listing_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey(f"{LISTING_SCHEMA}.listings.id")
    )
    s3_key: Mapped[str] = mapped_column(Text)
    content_type: Mapped[str] = mapped_column(String(32))
    size_bytes: Mapped[int] = mapped_column(Integer)
    position: Mapped[int] = mapped_column(Integer)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())


class StagedPhoto(Base):
    """A gallery upload not yet in an accepted gallery (056 J2). Only the seller can read
    it. It moves to `photos`, keeping its ID and object, when its gallery is accepted, so
    a reader that knows only `photos` never sees an unreviewed image."""

    __tablename__ = "staged_photos"
    __table_args__ = (
        CheckConstraint("size_bytes > 0", name="size_bytes"),
        Index("ix_staged_photos_listing", "listing_id"),
        {"schema": LISTING_SCHEMA},
    )

    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True)
    listing_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey(f"{LISTING_SCHEMA}.listings.id")
    )
    s3_key: Mapped[str] = mapped_column(Text)
    content_type: Mapped[str] = mapped_column(String(32))
    size_bytes: Mapped[int] = mapped_column(Integer)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))


class GalleryJobState(enum.StrEnum):
    """Where the review of `requested_revision` is (056 J2); `idle` when none is asked."""

    idle = "idle"
    queued = "queued"
    reviewing = "reviewing"
    decided = "decided"
    failed = "failed"


class GalleryReview(Base):
    """The seller's proposed gallery and its per-photo review (056 J2).

    `photo_ids` is the proposal in display order, from `photos` and `staged_photos`.
    `decisions` hold one status per photo ID for `decided_revision` only; a different
    evidence revision has no decisions until it is reviewed. `paint_*` keep the review's
    aggregate paint for the colour check (C-20) on exactly the inputs it was made from."""

    __tablename__ = "gallery_reviews"
    __table_args__ = (
        CheckConstraint("order_revision >= 0", name="order_revision"),
        CheckConstraint("attempts >= 0", name="attempts"),
        CheckConstraint(f"state IN ({_in(GalleryJobState)})", name="state"),
        {"schema": LISTING_SCHEMA},
    )

    listing_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey(f"{LISTING_SCHEMA}.listings.id"), primary_key=True
    )
    photo_ids: Mapped[list[uuid.UUID]] = mapped_column(ARRAY(UUID(as_uuid=True)))
    order_revision: Mapped[int] = mapped_column(Integer)
    state: Mapped[str] = mapped_column(String(16))
    requested_revision: Mapped[str | None] = mapped_column(String(64))
    not_before: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    attempts: Mapped[int] = mapped_column(Integer)
    attempted_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    decided_revision: Mapped[str | None] = mapped_column(String(64))
    decisions: Mapped[dict[str, Any] | None] = mapped_column(JSONB)
    paint_inputs: Mapped[dict[str, Any] | None] = mapped_column(JSONB)
    paint_review: Mapped[dict[str, Any] | None] = mapped_column(JSONB)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))


class QuestionStatus(enum.StrEnum):
    """Spec 008 QA-3: `pending` until agent-service answers; `not_provided` and
    `partly_answered` (spec 031) until the seller replies, or, for `partly_answered`, until
    the seller publishes it as it is (`accepted_by_seller`, spec 034)."""

    pending = "pending"
    answered = "answered"
    partly_answered = "partly_answered"
    not_provided = "not_provided"
    declined = "declined"
    failed = "failed"
    answered_by_seller = "answered_by_seller"
    accepted_by_seller = "accepted_by_seller"


class Question(Base):
    """A buyer's question on a listing and its answer (spec 008a)."""

    __tablename__ = "questions"
    __table_args__ = (
        CheckConstraint(f"status IN ({_in(QuestionStatus)})", name="status"),
        CheckConstraint("language IN ('he', 'en')", name="language"),
        CheckConstraint(
            f"suggested_document_type IS NULL OR suggested_document_type IN ({_in(DocumentType)})",
            name="suggested_document_type",
        ),
        Index("ix_questions_listing", "listing_id", "created_at"),
        # QA-2: the rate limit counts one asker's questions on one listing.
        Index("ix_questions_asker", "asker_id", "listing_id", "created_at"),
        {"schema": LISTING_SCHEMA},
    )

    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True)
    listing_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey(f"{LISTING_SCHEMA}.listings.id")
    )
    asker_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey(f"{LISTING_SCHEMA}.users.id")
    )
    text: Mapped[str] = mapped_column(Text)
    language: Mapped[str] = mapped_column(String(2))
    status: Mapped[str] = mapped_column(String(24))
    sentences: Mapped[list] = mapped_column(JSONB, default=list)
    suggested_document_type: Mapped[str | None] = mapped_column(String(24))
    # Spec 031 PA-2: what a partly answered question still asks, in the assistant's words.
    unanswered_note: Mapped[str | None] = mapped_column(Text)
    seller_reply: Mapped[str | None] = mapped_column(Text)
    seller_replied_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    # Spec 033 QM-7: the last edit of the reply; `seller_replied_at` keeps the first reply.
    seller_reply_edited_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    answered_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    # Spec 033 QM-2: a removed question keeps its row; every read but the rate limit skips it.
    removed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    removed_by: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey(f"{LISTING_SCHEMA}.users.id")
    )


class NotificationKind(enum.StrEnum):
    """Spec 009 NB-3: what an email is about."""

    listing_live = "listing_live"
    check_failed = "check_failed"
    outbid = "outbid"
    question_for_seller = "question_for_seller"
    question_answered = "question_answered"
    auction_won = "auction_won"
    auction_sold = "auction_sold"
    auction_unsold = "auction_unsold"
    bid_received = "bid_received"
    listing_changed = "listing_changed"


class Notification(Base):
    """One email to one user about one event (spec 009 N-8.a), rendered in the user's
    language when the record is created and never re-rendered (I-9.b)."""

    __tablename__ = "notifications"
    __table_args__ = (
        UniqueConstraint("event_id", "user_id", "kind"),
        CheckConstraint(f"kind IN ({_in(NotificationKind)})", name="kind"),
        Index("ix_notifications_user", "user_id", "created_at"),
        {"schema": LISTING_SCHEMA},
    )

    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True)
    event_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True))
    user_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey(f"{LISTING_SCHEMA}.users.id")
    )
    kind: Mapped[str] = mapped_column(String(24))
    listing_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey(f"{LISTING_SCHEMA}.listings.id")
    )
    subject: Mapped[str] = mapped_column(Text)
    body: Mapped[str] = mapped_column(Text)
    sent_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    read_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())


class FindStatus(enum.StrEnum):
    ok = "ok"
    failed = "failed"


class FindRanking(enum.StrEnum):
    """Spec 015 FB-8: blended with card similarity, or the trust rank alone."""

    blended = "blended"
    trust_only = "trust_only"


class FindRequest(Base):
    """One "find me a car" request (spec 015 FB-2), kept for evaluation and the demo and
    never shown to other users. A signed-out visitor is known only by a salted hash of
    their address (FB-1)."""

    __tablename__ = "find_requests"
    __table_args__ = (
        CheckConstraint(f"status IN ({_in(FindStatus)})", name="status"),
        CheckConstraint(f"ranking IS NULL OR ranking IN ({_in(FindRanking)})", name="ranking"),
        CheckConstraint("language IS NULL OR language IN ('he', 'en')", name="language"),
        # FB-1: the rate limit counts one user's, or one address's, requests in the last hour.
        Index("ix_find_requests_user", "user_id", "created_at"),
        Index("ix_find_requests_address", "address_hash", "created_at"),
        {"schema": LISTING_SCHEMA},
    )

    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True)
    user_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey(f"{LISTING_SCHEMA}.users.id")
    )
    address_hash: Mapped[str | None] = mapped_column(String(64))
    text: Mapped[str] = mapped_column(Text)
    filters: Mapped[dict | None] = mapped_column(JSONB)
    language: Mapped[str | None] = mapped_column(String(2))
    result_ids: Mapped[list | None] = mapped_column(JSONB)
    ranking: Mapped[str | None] = mapped_column(String(16))
    status: Mapped[str] = mapped_column(String(8))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))


class AuctionRequest(Base):
    """QA-2: rate-limit private snapshots without retaining either side of the chat."""

    __tablename__ = "auction_requests"
    __table_args__ = (
        Index("ix_auction_requests_user", "user_id", "created_at"),
        {"schema": LISTING_SCHEMA},
    )

    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True)
    user_id: Mapped[uuid.UUID] = mapped_column(ForeignKey(f"{LISTING_SCHEMA}.users.id"))
    listing_id: Mapped[uuid.UUID] = mapped_column(ForeignKey(f"{LISTING_SCHEMA}.listings.id"))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))


class GuestQuotaEvent(Base):
    """One accepted signed-out request (056 Demo A), kept only for the rolling-hour guest,
    address and all-guest limits. Both keys are salted hashes; no address, cookie value or
    request text is stored, and rows older than two hours are deleted."""

    __tablename__ = "guest_quota_events"
    __table_args__ = (
        CheckConstraint("purpose IN ('search', 'watch', 'question', 'plate')", name="purpose"),
        Index("ix_guest_quota_events_guest", "guest_key", "created_at"),
        Index("ix_guest_quota_events_address", "address_key", "created_at"),
        Index("ix_guest_quota_events_created", "created_at"),
        {"schema": LISTING_SCHEMA},
    )

    id: Mapped[int] = mapped_column(BigInteger, Identity(), primary_key=True)
    purpose: Mapped[str] = mapped_column(String(16))
    guest_key: Mapped[str] = mapped_column(String(64))
    address_key: Mapped[str] = mapped_column(String(64))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))


class PublicEventType(enum.StrEnum):
    """056 Demo F: the public changes the live feed carries."""

    listing_live = "listing.live"
    bid_accepted = "bid.accepted"
    auction_closed = "auction.closed"


class PublicEvent(Base):
    """One committed public change (056 Demo F, ADR 015), written in the transaction that
    made it. `position` is the stream cursor: it is taken from `PublicEventCursor` as the
    transaction's last write, so positions become visible in commit order and a reader that
    asks for everything after a position never skips one. `payload` holds only the
    allowlisted public projection; `source_id` (the bid, or the listing for a first
    publication or a close) makes each logical change unique."""

    __tablename__ = "public_events"
    __table_args__ = (
        UniqueConstraint("event_type", "source_id"),
        CheckConstraint(f"event_type IN ({_in(PublicEventType)})", name="event_type"),
        Index("ix_public_events_listing", "listing_id"),
        Index("ix_public_events_committed", "committed_at"),
        {"schema": LISTING_SCHEMA},
    )

    position: Mapped[int] = mapped_column(BigInteger, primary_key=True, autoincrement=False)
    event_type: Mapped[str] = mapped_column(String(16))
    listing_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey(f"{LISTING_SCHEMA}.listings.id")
    )
    source_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True))
    payload: Mapped[dict] = mapped_column(JSONB)
    committed_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))


class PublicEventCursor(Base):
    """The single row that hands out stream positions (056 Demo F). Every writer locks it
    for the last moment of its transaction only. `pruned_through` is the highest position
    retention has deleted: a cursor below it can no longer be replayed."""

    __tablename__ = "public_event_cursor"
    __table_args__ = (CheckConstraint("id = 1", name="single_row"), {"schema": LISTING_SCHEMA})

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    position: Mapped[int] = mapped_column(BigInteger)
    pruned_through: Mapped[int] = mapped_column(BigInteger)


class ListingTextRequest(Base):
    """One request for a generated listing text (spec 021 LS-3), kept only so the hourly
    limit can count it. Neither the plate nor the text is stored."""

    __tablename__ = "listing_text_requests"
    __table_args__ = (
        Index("ix_listing_text_requests_user", "user_id", "created_at"),
        {"schema": LISTING_SCHEMA},
    )

    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True)
    user_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey(f"{LISTING_SCHEMA}.users.id")
    )
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))


class SellRequestKind(enum.StrEnum):
    turn = "turn"
    photo = "photo"


class SellRequest(Base):
    """One sell chat turn or plate photo (spec 024 SL-7), kept only so the hourly limit can
    count it. Neither the text, the plate nor the photo is stored."""

    __tablename__ = "sell_requests"
    __table_args__ = (
        CheckConstraint(f"kind IN ({_in(SellRequestKind)})", name="kind"),
        Index("ix_sell_requests_user", "user_id", "created_at"),
        {"schema": LISTING_SCHEMA},
    )

    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True)
    user_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey(f"{LISTING_SCHEMA}.users.id")
    )
    kind: Mapped[str] = mapped_column(String(8))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))


class SellerDraftState(enum.StrEnum):
    open = "open"
    converted = "converted"


class DraftStep(enum.StrEnum):
    """059F PD-4: the sell chat's steps in the order a seller meets them."""

    photos = "photos"
    mileage = "mileage"
    starting_price = "starting_price"
    reserve_price = "reserve_price"
    duration = "duration"
    documents = "documents"


SELLER_DRAFT_OPEN_PLATE_INDEX = "uq_seller_drafts_open_plate"


class SellerDraft(Base):
    """059F PD-1: one seller's private, incomplete draft of one car, before a listing exists.

    Owner-only and never public. Holds only values the server validated; a value the seller
    has not given stays null. `revision` grows by one with each accepted change. A converted
    draft keeps its ID as the listing's ID (ADR 013 §3)."""

    __tablename__ = "seller_drafts"
    __table_args__ = (
        CheckConstraint("plate ~ '^[0-9]{7,8}$'", name="plate_digits"),
        CheckConstraint("mileage BETWEEN 0 AND 999999", name="mileage"),
        CheckConstraint("starting_price >= 1", name="starting_price"),
        CheckConstraint("reserve_price >= 1", name="reserve_price"),
        CheckConstraint(
            "reserve_price IS NULL OR starting_price IS NULL OR reserve_price >= starting_price",
            name="reserve",
        ),
        CheckConstraint(f"duration IN ({_in(Duration)})", name="duration"),
        CheckConstraint("custom_ends_at IS NULL OR duration = 'custom'", name="custom_end"),
        CheckConstraint(
            f"deferred_steps <@ ARRAY[{_in(DraftStep)}]::varchar[]", name="deferred_steps"
        ),
        CheckConstraint(f"state IN ({_in(SellerDraftState)})", name="state"),
        CheckConstraint("revision >= 1", name="revision"),
        # PD-2: one open draft per seller and car. Another seller's draft reserves nothing.
        Index(
            SELLER_DRAFT_OPEN_PLATE_INDEX,
            "owner_id",
            "plate",
            unique=True,
            postgresql_where=text("state = 'open'"),
        ),
        Index("ix_seller_drafts_owner_updated", "owner_id", text("updated_at DESC")),
        {"schema": LISTING_SCHEMA},
    )

    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True)
    owner_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey(f"{LISTING_SCHEMA}.users.id", ondelete="CASCADE")
    )
    plate: Mapped[str] = mapped_column(String(8))
    car: Mapped[dict] = mapped_column(JSONB)
    mileage: Mapped[int | None] = mapped_column(Integer)
    starting_price: Mapped[int | None] = mapped_column(BigInteger)
    reserve_price: Mapped[int | None] = mapped_column(BigInteger)
    duration: Mapped[str | None] = mapped_column(String(6))
    custom_ends_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    title_override_he: Mapped[str | None] = mapped_column(String(120))
    title_override_en: Mapped[str | None] = mapped_column(String(120))
    description_he: Mapped[str | None] = mapped_column(Text)
    description_en: Mapped[str | None] = mapped_column(Text)
    deferred_steps: Mapped[list[str]] = mapped_column(
        ARRAY(String(16)), server_default=text("'{}'"), default=list
    )
    state: Mapped[str] = mapped_column(
        String(16), server_default=text("'open'"), default=SellerDraftState.open.value
    )
    revision: Mapped[int] = mapped_column(Integer)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))


class SellerDraftOperation(Base):
    """059F: one accepted seller draft mutation, by the client's operation ID, so a retried
    request is answered without changing anything twice. Kept for 24 hours; after that the
    revision check and the one-open-draft index still refuse a duplicate change."""

    __tablename__ = "seller_draft_operations"
    __table_args__ = (
        Index("ix_seller_draft_operations_created_at", "created_at"),
        {"schema": LISTING_SCHEMA},
    )

    owner_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True),
        ForeignKey(f"{LISTING_SCHEMA}.users.id", ondelete="CASCADE"),
        primary_key=True,
    )
    operation_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True)
    # The draft, or the seller's listing when a start found one and no draft.
    draft_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True))
    # SHA-256 of the request, so a reused ID with a different request is refused.
    request_digest: Mapped[str] = mapped_column(String(64))
    status_code: Mapped[int] = mapped_column(SmallInteger)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    # 059G: the file an upload created, so a replay answers with that file or nothing.
    file_id: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True))


class DraftFilePurpose(enum.StrEnum):
    """059G DF-1: what a draft file is for. An odometer photo is evidence, like a document."""

    gallery = "gallery"
    odometer = "odometer"
    document = "document"


class SellerDraftFile(Base):
    """059G DF-1: one private attachment of an open draft, readable by its owner only.

    The ID and the object are kept when the draft becomes a listing: the row moves into
    `staged_photos` (gallery) or `documents` (evidence) and this row goes, so one object is
    never owned twice. `created_at` is when the file was received, kept across the move for
    date-sensitive mileage checks."""

    __tablename__ = "seller_draft_files"
    __table_args__ = (
        CheckConstraint(f"purpose IN ({_in(DraftFilePurpose)})", name="purpose"),
        CheckConstraint("size_bytes > 0", name="size_bytes"),
        CheckConstraint("position >= 1", name="position"),
        Index("ix_seller_draft_files_draft", "draft_id"),
        # DF-3: the same evidence file is never attached twice to one draft.
        Index(
            "uq_seller_draft_files_evidence_digest",
            "draft_id",
            "sha256",
            unique=True,
            postgresql_where=text("purpose <> 'gallery'"),
        ),
        {"schema": LISTING_SCHEMA},
    )

    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True)
    draft_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey(f"{LISTING_SCHEMA}.seller_drafts.id")
    )
    purpose: Mapped[str] = mapped_column(String(16))
    s3_key: Mapped[str] = mapped_column(Text)
    original_filename: Mapped[str] = mapped_column(Text)
    content_type: Mapped[str] = mapped_column(String(32))
    size_bytes: Mapped[int] = mapped_column(Integer)
    sha256: Mapped[str] = mapped_column(String(64))
    page_count: Mapped[int | None] = mapped_column(Integer)
    # Display order within its purpose; the first gallery file is the cover.
    position: Mapped[int] = mapped_column(Integer)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    captured_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))


class SellerDraftGallery(Base):
    """059G DF-4: the gallery review of an open draft, with the columns `gallery_reviews`
    uses for one, so the J2 job rules apply unchanged and an accepted decision moves to the
    listing with its revision. The proposal is the draft's gallery files in position order."""

    __tablename__ = "seller_draft_galleries"
    __table_args__ = (
        CheckConstraint("attempts >= 0", name="attempts"),
        CheckConstraint(f"state IN ({_in(GalleryJobState)})", name="state"),
        {"schema": LISTING_SCHEMA},
    )

    draft_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True),
        ForeignKey(f"{LISTING_SCHEMA}.seller_drafts.id", ondelete="CASCADE"),
        primary_key=True,
    )
    state: Mapped[str] = mapped_column(String(16))
    requested_revision: Mapped[str | None] = mapped_column(String(64))
    not_before: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    attempts: Mapped[int] = mapped_column(Integer)
    attempted_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    decided_revision: Mapped[str | None] = mapped_column(String(64))
    decisions: Mapped[dict[str, Any] | None] = mapped_column(JSONB)
    paint_inputs: Mapped[dict[str, Any] | None] = mapped_column(JSONB)
    paint_review: Mapped[dict[str, Any] | None] = mapped_column(JSONB)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))


class SellerDraftFileCleanup(Base):
    """059G DF-3: an object that no row may own any more, or that an upload put before its
    row was committed. It is deleted only while no file, photo or document row names it."""

    __tablename__ = "seller_draft_file_cleanup"
    __table_args__ = ({"schema": LISTING_SCHEMA},)

    s3_key: Mapped[str] = mapped_column(Text, primary_key=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))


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
    # Spec 014
    make_en: Mapped[str | None] = mapped_column(Text)
    vin_raw: Mapped[str | None] = mapped_column(Text)
    tyre_front: Mapped[str | None] = mapped_column(Text)
    tyre_rear: Mapped[str | None] = mapped_column(Text)
    engine_model: Mapped[str | None] = mapped_column(Text)


class Mileage(Base):
    """registry.mileage: last-test mileage, original use and change flags (cars since 2017)."""

    __tablename__ = "mileage"
    __table_args__ = (
        CheckConstraint(
            f"original_use IS NULL OR original_use IN ({_in(OriginalUse)})", name="original_use"
        ),
        CheckConstraint("last_test_km IS NULL OR last_test_km > 0", name="last_test_km"),
        {"schema": REGISTRY_SCHEMA},
    )

    plate: Mapped[str] = mapped_column(String(8), primary_key=True)
    last_test_km: Mapped[int | None] = mapped_column(Integer)
    never_tested: Mapped[bool] = mapped_column(Boolean)
    original_use: Mapped[str | None] = mapped_column(String(24))
    original_use_he: Mapped[str | None] = mapped_column(Text)
    first_registered: Mapped[date | None] = mapped_column(Date)
    structural_change: Mapped[bool | None] = mapped_column(Boolean)
    lpg_added: Mapped[bool | None] = mapped_column(Boolean)
    colour_changed: Mapped[bool | None] = mapped_column(Boolean)
    tyre_changed: Mapped[bool | None] = mapped_column(Boolean)


class Ownership(Base):
    """registry.ownership: one row per owner period (cars since 2017)."""

    __tablename__ = "ownership"
    __table_args__ = (
        CheckConstraint(f"owner_type IN ({_in(OwnerType)})", name="owner_type"),
        CheckConstraint("start_month ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'", name="start_month"),
        {"schema": REGISTRY_SCHEMA},
    )

    plate: Mapped[str] = mapped_column(String(8), primary_key=True)
    start_month: Mapped[str] = mapped_column(String(7), primary_key=True)
    owner_type: Mapped[str] = mapped_column(String(16))
    owner_type_he: Mapped[str | None] = mapped_column(Text)


class Recall(Base):
    """registry.recalls: open recalls per car."""

    __tablename__ = "recalls"
    __table_args__ = (
        CheckConstraint(
            f"recall_type IS NULL OR recall_type IN ({_in(RecallType)})", name="recall_type"
        ),
        CheckConstraint(
            f"category IS NULL OR category IN ({_in(RecallCategory)})", name="category"
        ),
        {"schema": REGISTRY_SCHEMA},
    )

    plate: Mapped[str] = mapped_column(String(8), primary_key=True)
    recall_id: Mapped[int] = mapped_column(BigInteger, primary_key=True)
    recall_type: Mapped[str | None] = mapped_column(String(24))
    recall_type_he: Mapped[str | None] = mapped_column(Text)
    category: Mapped[str | None] = mapped_column(String(24))
    category_he: Mapped[str | None] = mapped_column(Text)
    description_he: Mapped[str | None] = mapped_column(Text)
    opened_on: Mapped[date | None] = mapped_column(Date)


class RecallCampaign(Base):
    """registry.recall_campaigns: the campaign catalog, joined on recall_id for the fix."""

    __tablename__ = "recall_campaigns"
    __table_args__ = ({"schema": REGISTRY_SCHEMA},)

    recall_id: Mapped[int] = mapped_column(BigInteger, primary_key=True)
    maker: Mapped[str | None] = mapped_column(Text)
    model: Mapped[str | None] = mapped_column(Text)
    recall_year: Mapped[int | None] = mapped_column(Integer)
    build_from: Mapped[date | None] = mapped_column(Date)
    build_to: Mapped[date | None] = mapped_column(Date)
    fix_he: Mapped[str | None] = mapped_column(Text)
    importer: Mapped[str | None] = mapped_column(Text)
    phone: Mapped[str | None] = mapped_column(Text)
    website: Mapped[str | None] = mapped_column(Text)


class ModelSpec(Base):
    """registry.model_specs: the model spec sheet, keyed like the vehicles join (G-9.b)."""

    __tablename__ = "model_specs"
    __table_args__ = (
        CheckConstraint(f"gearbox IS NULL OR gearbox IN ({_in(Gearbox)})", name="gearbox"),
        {"schema": REGISTRY_SCHEMA},
    )

    make_code: Mapped[str] = mapped_column(Text, primary_key=True)
    model_code: Mapped[str] = mapped_column(Text, primary_key=True)
    year: Mapped[int] = mapped_column(Integer, primary_key=True)
    model_type: Mapped[str] = mapped_column(Text, primary_key=True)
    horsepower: Mapped[int | None] = mapped_column(Integer)
    engine_cc: Mapped[int | None] = mapped_column(Integer)
    gearbox: Mapped[str | None] = mapped_column(String(16))
    body_type_he: Mapped[str | None] = mapped_column(Text)
    airbags: Mapped[int | None] = mapped_column(Integer)
    # Safety-system flags, keyed by the codes in registry_sources.SAFETY_FLAGS.
    safety: Mapped[dict] = mapped_column(JSONB)
    weight_kg: Mapped[int | None] = mapped_column(Integer)
    drive_technology_he: Mapped[str | None] = mapped_column(Text)
    # Every source column not mapped above, kept rather than dropped (G-1.a).
    extra: Mapped[dict] = mapped_column(JSONB)


class ListPrice(Base):
    """registry.list_prices: the importer's list price when new."""

    __tablename__ = "list_prices"
    __table_args__ = ({"schema": REGISTRY_SCHEMA},)

    make_code: Mapped[str] = mapped_column(Text, primary_key=True)
    model_code: Mapped[str] = mapped_column(Text, primary_key=True)
    year: Mapped[int] = mapped_column(Integer, primary_key=True)
    model_type: Mapped[str] = mapped_column(Text, primary_key=True)
    price_nis: Mapped[int | None] = mapped_column(BigInteger)
    importer: Mapped[str | None] = mapped_column(Text)


class PlateStatusRow(Base):
    """registry.plate_status: plate and status only (G-2). A plate can be on more than one
    list (for example both inactive files), so the key is (plate, status); lookups use the
    primary key's leading plate column."""

    __tablename__ = "plate_status"
    __table_args__ = (
        CheckConstraint(f"status IN ({_in(PlateStatus)})", name="status"),
        CheckConstraint("plate ~ '^[0-9]{1,8}$'", name="plate_digits"),
        {"schema": REGISTRY_SCHEMA},
    )

    plate: Mapped[str] = mapped_column(String(8), primary_key=True)
    status: Mapped[str] = mapped_column(String(16), primary_key=True)


class LicensedGarage(Base):
    """registry.licensed_garages: ministry list of licensed garages and test stations (G-12)."""

    __tablename__ = "licensed_garages"
    __table_args__ = ({"schema": REGISTRY_SCHEMA},)

    licence_number: Mapped[int] = mapped_column(BigInteger, primary_key=True)
    name: Mapped[str | None] = mapped_column(Text)
    garage_type_he: Mapped[str | None] = mapped_column(Text)
    town: Mapped[str | None] = mapped_column(Text)
    trades_he: Mapped[list[str]] = mapped_column(ARRAY(Text))


class Dataset(Base):
    """registry.datasets: one row per source dataset and its last load (G-5)."""

    __tablename__ = "datasets"
    __table_args__ = (
        CheckConstraint(
            f"last_status IS NULL OR last_status IN ({_in(DatasetStatus)})", name="last_status"
        ),
        {"schema": REGISTRY_SCHEMA},
    )

    name: Mapped[str] = mapped_column(String(40), primary_key=True)
    resource_id: Mapped[str] = mapped_column(Text)
    data_date: Mapped[date | None] = mapped_column(Date)
    row_count: Mapped[int | None] = mapped_column(BigInteger)
    last_run_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    last_status: Mapped[str | None] = mapped_column(String(16))
    last_error: Mapped[str | None] = mapped_column(Text)


class History(Base):
    """registry.history: previous readings, append-only (G-6)."""

    __tablename__ = "history"
    __table_args__ = (
        Index("ix_history_plate", "plate", "seen_until"),
        {"schema": REGISTRY_SCHEMA},
    )

    id: Mapped[int] = mapped_column(BigInteger, Identity(), primary_key=True)
    plate: Mapped[str] = mapped_column(String(8))
    field: Mapped[str] = mapped_column(String(32))
    old_value: Mapped[str | None] = mapped_column(Text)
    seen_until: Mapped[date] = mapped_column(Date)


class LoadRun(Base):
    """registry.load_runs: one row per load run, so a run can be followed by id (G-11)."""

    __tablename__ = "load_runs"
    __table_args__ = (
        CheckConstraint(f"status IN ({_in(RunStatus)})", name="status"),
        Index("ix_load_runs_started", "started_at"),
        {"schema": REGISTRY_SCHEMA},
    )

    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True)
    status: Mapped[str] = mapped_column(String(16))
    datasets: Mapped[list] = mapped_column(JSONB)
    results: Mapped[dict] = mapped_column(JSONB)
    error: Mapped[str | None] = mapped_column(Text)
    started_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    finished_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    # Spec 060 RI-3: whether this run published model comparisons, and why not.
    model_stats: Mapped[dict | None] = mapped_column(JSONB)


class ModelStats(Base):
    """registry.model_stats: the current published comparison for each model key (G-13, 060).

    One row per (make, model code, year) that maps to exactly one published cohort. The
    figures are the cohort's; `variant_car_count` is the key's own share of it. A row without
    `data_date` was built before spec 060 and is never served.
    """

    __tablename__ = "model_stats"
    __table_args__ = ({"schema": REGISTRY_SCHEMA},)

    make_code: Mapped[str] = mapped_column(Text, primary_key=True)
    model_code: Mapped[str] = mapped_column(Text, primary_key=True)
    year: Mapped[int] = mapped_column(Integer, primary_key=True)
    car_count: Mapped[int] = mapped_column(Integer)
    recall_campaigns: Mapped[int] = mapped_column(Integer)
    median_last_test_km: Mapped[int | None] = mapped_column(Integer)
    leasing_or_rental_share: Mapped[float | None] = mapped_column(Float)
    # Spec 060: the median of recorded ownership periods, kept under its legacy name.
    median_owner_count: Mapped[float | None] = mapped_column(Float)
    built_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    commercial_name: Mapped[str | None] = mapped_column(Text)
    model_type: Mapped[str | None] = mapped_column(Text)
    variant_car_count: Mapped[int | None] = mapped_column(Integer)
    data_date: Mapped[date | None] = mapped_column(Date)
    run_id: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True))
    previous_data_date: Mapped[date | None] = mapped_column(Date)
    car_count_change: Mapped[int | None] = mapped_column(Integer)
    km_reading_count: Mapped[int | None] = mapped_column(Integer)
    no_test_count: Mapped[int | None] = mapped_column(Integer)
    mileage_withheld_reason: Mapped[str | None] = mapped_column(Text)
    median_test_age_months: Mapped[float | None] = mapped_column(Float)
    timeline_count: Mapped[int | None] = mapped_column(Integer)
    mileage_row_count: Mapped[int | None] = mapped_column(Integer)
    leasing_or_rental_count: Mapped[int | None] = mapped_column(Integer)
    open_recall_vehicles: Mapped[int | None] = mapped_column(Integer)
    colour_code: Mapped[str | None] = mapped_column(Text)
    colour_count: Mapped[int | None] = mapped_column(Integer)
    colour_recognized: Mapped[int | None] = mapped_column(Integer)


class ModelStatsPublication(Base):
    """registry.model_stats_publications: one row per published registry load date (060)."""

    __tablename__ = "model_stats_publications"
    __table_args__ = ({"schema": REGISTRY_SCHEMA},)

    data_date: Mapped[date] = mapped_column(Date, primary_key=True)
    run_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True))
    built_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    cohort_count: Mapped[int] = mapped_column(Integer)
    variant_key_count: Mapped[int] = mapped_column(Integer)


class ModelCohortHistory(Base):
    """registry.model_cohort_history: each published cohort's figures by load date (060 RI-3).

    Aggregates only: no plate, VIN or any other identifier of a car.
    """

    __tablename__ = "model_cohort_history"
    __table_args__ = (
        CheckConstraint("car_count >= 30", name="min_cars"),
        CheckConstraint(
            "mileage_withheld_reason IS NULL OR mileage_withheld_reason IN "
            "('too_few_readings', 'insufficient_comparable_readings')",
            name="mileage_withheld_reason",
        ),
        {"schema": REGISTRY_SCHEMA},
    )

    data_date: Mapped[date] = mapped_column(
        Date, ForeignKey(f"{REGISTRY_SCHEMA}.model_stats_publications.data_date"), primary_key=True
    )
    make_code: Mapped[str] = mapped_column(Text, primary_key=True)
    model_type: Mapped[str] = mapped_column(Text, primary_key=True)
    commercial_name: Mapped[str] = mapped_column(Text, primary_key=True)
    year: Mapped[int] = mapped_column(Integer, primary_key=True)
    run_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True))
    car_count: Mapped[int] = mapped_column(Integer)
    km_reading_count: Mapped[int] = mapped_column(Integer)
    no_test_count: Mapped[int] = mapped_column(Integer)
    mileage_withheld_reason: Mapped[str | None] = mapped_column(Text)
    median_last_test_km: Mapped[int | None] = mapped_column(Integer)
    median_test_age_months: Mapped[float | None] = mapped_column(Float)
    timeline_count: Mapped[int] = mapped_column(Integer)
    median_owner_count: Mapped[float | None] = mapped_column(Float)
    mileage_row_count: Mapped[int] = mapped_column(Integer)
    leasing_or_rental_count: Mapped[int | None] = mapped_column(Integer)
    open_recall_vehicles: Mapped[int] = mapped_column(Integer)
    recall_campaigns: Mapped[int] = mapped_column(Integer)
    colour_code: Mapped[str | None] = mapped_column(Text)
    colour_count: Mapped[int | None] = mapped_column(Integer)
    colour_recognized: Mapped[int] = mapped_column(Integer)
