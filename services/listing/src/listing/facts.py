"""Facts (C-1, D-6): what the registry, the seller and each document say about a listing.

Submit copies the registry and seller facts (spec 006a F-1, F-2). The worker stores each
document's reading (F-3, F-5). A document's facts are deleted by the database together
with the document (F-4).
"""

from __future__ import annotations

import uuid
from datetime import date, datetime
from typing import Any

from fastapi import APIRouter
from sqlalchemy import delete, select
from sqlalchemy.orm import Session
from tb_common.errors import ProblemError
from tb_common.openapi import errors
from tb_common.request_id import get_request_id

from listing.auth import DB
from listing.badge_rules import licence_mismatches, normalize_plate, normalize_vin
from listing.capture import ISRAEL
from listing.check_attempts import CheckAttempt, lock_document
from listing.clock import Clock
from listing.events import add_event
from listing.gallery_gate import follow_evidence_change
from listing.models import (
    Dataset,
    Document,
    DocumentStatus,
    Fact,
    FactSource,
    FactStatus,
    Listing,
    ListingStatus,
)
from listing.registry import car_seat_count
from listing.registry_sources import drive_technology_of
from listing.schemas import BlockedOut, DocumentReadingIn, LicenceMismatchOut, ReadingStoredOut

internal_router = APIRouter(tags=["internal"])

# Registry fact name -> the car card field it is copied from (F-2). `commercial_name` and
# the tyre sizes are kept too, so the licence's model and tyres can be compared.
TRANSCRIPTION_REQUESTED = "document.transcription_requested"

REGISTRY_FACT_FIELDS = {
    "vin": "vin",
    "make": "make_he",
    "model": "model_he",
    "commercial_name": "commercial_name",
    "year": "year",
    "colour": "colour_he",
    "owner_type": "owner_type",
    "owner_count": "owner_count",
    "first_registration": "first_registration",
    "last_test_date": "last_test_date",
    "test_valid_until": "test_valid_until",
    "last_test_km": "last_test_km",
    "never_tested": "never_tested",
    "original_use": "original_use",
    "tyre_front": "tyre_front",
    "tyre_rear": "tyre_rear",
    # Spec 030 RA-2: the values the listing page shows, so the assistant can cite them.
    "fuel": "fuel",
    "trim": "trim",
    "engine_model": "engine_model",
}
# Spec 030: registry fact name -> the field of the card's model spec sheet (`specs`).
REGISTRY_SPEC_FACT_FIELDS = {
    "gearbox": "gearbox",
    "body_type": "body_type_he",
    "horsepower": "horsepower",
    "engine_cc": "engine_cc",
    # Spec 032 F-2: the equipment buyers ask about.
    "airbags": "airbags",
    "weight_kg": "weight_kg",
}
# Spec 032: registry fact name -> the field of the card's importer list price (`list_price`).
REGISTRY_LIST_PRICE_FACT_FIELDS = {
    "list_price_nis": "price_nis",
    "importer": "importer",
}


def registry_fact_values(card: dict[str, Any], plate: str, seats: int | None) -> dict[str, Any]:
    """F-2: the car card, and the seat count the listing card shows, as fact names and
    values. A value the card does not have is absent, never null."""
    personal_import = card.get("status") == "personal_import"
    values: dict[str, Any] = {
        "lookup_outcome": "ok_personal_import" if personal_import else "ok",
        "plate": plate,
    }
    for name, card_field in REGISTRY_FACT_FIELDS.items():
        if card.get(card_field) is not None:
            values[name] = card[card_field]
    specs = card.get("specs") or {}
    for name, spec_field in REGISTRY_SPEC_FACT_FIELDS.items():
        if specs.get(spec_field) is not None:
            values[name] = specs[spec_field]
    if drive_technology := drive_technology_of(specs):
        values["drive_technology"] = drive_technology.value
    list_price = card.get("list_price") or {}
    for name, price_field in REGISTRY_LIST_PRICE_FACT_FIELDS.items():
        if list_price.get(price_field) is not None:
            values[name] = list_price[price_field]
    # The card lists only the systems the model has, so no system is ever stored as false.
    for code in specs.get("safety_systems") or []:
        values[f"safety.{code}"] = True
    if seats is not None:
        values["seats"] = seats
    owners = card.get("owners") or []
    if owners:
        values["last_owner_since"] = owners[-1]["start_month"]
    for flag, value in (card.get("change_flags") or {}).items():
        if value is not None:
            values[f"flag.{flag}"] = value
    for recall in card.get("recalls") or []:
        if recall.get("recall_type") is not None:
            values[f"recall.{recall['recall_id']}"] = recall["recall_type"]
    return values


def _registry_data_date(db: Session, card: dict[str, Any]) -> date | None:
    """The card's data date; a personal import's card has none, so its list's load date."""
    if card.get("data_date"):
        return date.fromisoformat(card["data_date"])
    return db.scalar(select(Dataset.data_date).where(Dataset.name == "personal_imports"))


def replace_submission_facts(db: Session, listing: Listing, now: datetime) -> None:
    """F-1: called by submit, in its transaction. Document facts are left alone."""
    db.execute(
        delete(Fact).where(
            Fact.listing_id == listing.id,
            Fact.source.in_([FactSource.registry.value, FactSource.seller.value]),
        )
    )
    data_date = _registry_data_date(db, listing.car)
    listing.registry_data_date = data_date
    values = registry_fact_values(listing.car, listing.plate, car_seat_count(db, listing.car))
    rows = [
        (FactSource.registry, name, value, data_date or now.date())
        for name, value in values.items()
    ]
    rows.append((FactSource.seller, "mileage", listing.mileage, now.date()))
    for source, name, value, as_of in rows:
        db.add(
            Fact(
                id=uuid.uuid4(),
                listing_id=listing.id,
                source=source.value,
                name=name,
                value=value,
                status=FactStatus.verified.value,
                as_of=as_of,
                created_at=now,
            )
        )


def _licence_block(listing: Listing, fields: dict[str, Any]) -> BlockedOut | None:
    mismatches = licence_mismatches(fields, listing.plate, listing.car.get("vin"))
    if mismatches:
        return BlockedOut(
            code="licence_mismatch",
            fields=[
                LicenceMismatchOut(name=m.name, registry=str(m.registry), licence=str(m.licence))
                for m in mismatches
            ],
        )
    if (
        listing.status in (ListingStatus.draft, ListingStatus.checking, ListingStatus.check_failed)
        and fields.get("plate") is None
        and fields.get("vin") is None
    ):
        return BlockedOut(code="licence_unconfirmed", fields=[])
    return None


def submission_licence_block(db: Session, listing_id: uuid.UUID) -> BlockedOut | None:
    """WC-2: rejected licences stay outside read_documents, including across resubmits."""
    block = db.scalar(
        select(Document.licence_block)
        .where(Document.listing_id == listing_id, Document.licence_block.is_not(None))
        .order_by(Document.created_at, Document.id)
        .limit(1)
    )
    return BlockedOut.model_validate(block) if block is not None else None


def _stored_status(listing: Listing, reading: DocumentReadingIn) -> DocumentStatus:
    """SR-2: keep non-licence documents for another car outside the evidence."""
    if reading.outcome != "read" or reading.document_type == "vehicle_licence":
        return DocumentStatus(reading.outcome)
    if reading.document_type == "odometer_photo" and any(
        f.name == "plate"
        and f.status == FactStatus.verified
        and normalize_plate(f.value) != listing.plate
        for f in reading.fields
    ):
        return DocumentStatus.other_car
    registry_vin = listing.car.get("vin")
    if registry_vin:
        fields = {f.name: f.value for f in reading.fields if f.status == FactStatus.verified}
        expected = normalize_vin(registry_vin)
        vin = fields.get("vin")
        ending = fields.get("vin_ending")
        if (vin is not None and normalize_vin(vin) != expected) or (
            ending is not None and not expected.endswith(normalize_vin(ending))
        ):
            return DocumentStatus.other_car
    return DocumentStatus.read


def _update_document(document: Document, reading: DocumentReadingIn, status: str) -> None:
    """D-9: without an issue date in the content, the upload date stands in."""
    document.status = status
    document.document_type = reading.document_type
    document.read_method = reading.read_method
    document.issue_date = reading.issue_date or document.created_at.date()
    document.issue_date_found = reading.issue_date is not None
    if reading.document_type == "odometer_photo":
        # A model-inferred date cannot establish when the photo was taken.
        day = document.captured_at.astimezone(ISRAEL).date() if document.captured_at else None
        document.issue_date = day or document.created_at.date()
        document.issue_date_found = day is not None
    document.issuer = reading.issuer
    document.summary = None
    document.unreadable_reason = reading.unreadable_reason


def _add_document_facts(
    db: Session, document: Document, reading: DocumentReadingIn, now: datetime
) -> None:
    """D-6: each field as a fact, dated by its document (overview, section 3)."""
    for field in reading.fields:
        db.add(
            Fact(
                id=uuid.uuid4(),
                listing_id=document.listing_id,
                source=FactSource.document.value,
                document_id=document.id,
                name=field.name,
                value=field.value,
                quote=field.quote,
                page=field.page,
                status=field.status,
                as_of=document.issue_date,
                created_at=now,
            )
        )


@internal_router.put(
    "/documents/{document_id}/reading",
    response_model=ReadingStoredOut,
    responses=errors(
        (404, "document_not_found"),
        (409, "stale_check"),
        (413, "payload_too_large"),
        (422, "validation_error"),
    ),
)
def store_reading(
    document_id: uuid.UUID,
    body: DocumentReadingIn,
    db: DB,
    clock: Clock,
    check_attempt: CheckAttempt = None,
) -> ReadingStoredOut:
    """F-3: replace the document's facts and its reading columns in one transaction. Safe
    to repeat (NF-6). Spec 017 CA-3: refused for a check the listing has left."""
    ensure_reading_document(body, document_id)
    document = lock_document(db, document_id, check_attempt)
    listing = db.get(Listing, document.listing_id)
    status = replace_document_reading(db, listing, document, body, clock())
    db.commit()
    return ReadingStoredOut(status=status.value)


def ensure_reading_document(reading: DocumentReadingIn, document_id: uuid.UUID) -> None:
    if reading.document_id != document_id:
        raise ProblemError(
            422,
            "validation_error",
            "The body's document_id must match the path.",
            errors=[{"field": "document_id", "message": "must_match_path"}],
        )


def replace_document_reading(
    db: Session, listing: Listing, document: Document, reading: DocumentReadingIn, now: datetime
) -> DocumentStatus:
    # A late worker result must not replace a submission's blocking reading.
    if document.licence_block is not None and listing.status != ListingStatus.live:
        return DocumentStatus(document.status)
    listing.mileage_receipt = None
    status = _stored_status(listing, reading)
    document.licence_block = None
    if status == DocumentStatus.read and reading.document_type == "vehicle_licence":
        fields = {f.name: f.value for f in reading.fields if f.status == FactStatus.verified}
        if block := _licence_block(listing, fields):
            plate = fields.get("plate")
            document.licence_block = block.model_dump() | {"plate": str(plate) if plate else None}
            status = (
                DocumentStatus.other_car
                if block.code == "licence_mismatch"
                else DocumentStatus.unreadable
            )
    db.execute(delete(Fact).where(Fact.document_id == document.id))
    _update_document(document, reading, status.value)
    if status is DocumentStatus.read:
        _add_document_facts(db, document, reading, now)
        request_transcription(db, document, now)
    # 056 J2: a licence read, corrected or set aside can change the reviewed evidence.
    follow_evidence_change(db, listing, now)
    return status


def request_transcription(db: Session, document: Document, now: datetime) -> None:
    """043 TX-1: a read document is transcribed by its own worker job, after its facts are
    stored and off the check's path (ADR 001)."""
    payload = {
        "document_id": str(document.id),
        "listing_id": str(document.listing_id),
        "request_id": get_request_id(),
    }
    add_event(db, TRANSCRIPTION_REQUESTED, payload, now)
