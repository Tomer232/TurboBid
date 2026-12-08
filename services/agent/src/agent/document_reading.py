"""Reading one uploaded document (spec 006b): `POST /internal/v1/documents/read`.

The file is fetched from S3, classified and read by the model, its fields are validated in
code, and its text is indexed before the reading is returned (CK-2). Managed checks stage
their chunks for listing-service to select alongside the reading.
"""

from __future__ import annotations

import logging
import uuid
from dataclasses import dataclass
from datetime import UTC, date, datetime

from fastapi import APIRouter, Request
from sqlalchemy.orm import Session
from tb_common.openapi import errors

from agent.bedrock import BedrockClient
from agent.db import DB
from agent.document_model import DocumentModel, Extraction, ExtractionInvalid
from agent.document_source import DocumentSource, PdfCannotBeOpened, prepare_source
from agent.documents import DocumentRevision, clear_legacy_chunks, store_document
from agent.field_validation import parse_date, validate_fields
from agent.image_scaling import ImageCannotBeOpened
from agent.personal_details import remove_personal_details
from agent.problems import EMBEDDING_ERROR_CODES
from agent.schemas import (
    ContentType,
    DocumentIn,
    DocumentReading,
    DocumentType,
    FieldStatus,
    PageIn,
    ReadDocumentIn,
    ReadField,
    ReadMethod,
    ReadOutcome,
    UnreadableReason,
)

log = logging.getLogger("agent.document_reading")

router = APIRouter(tags=["documents"])

# Stored as facts only: a licence is compared with the registry, an odometer photo is one
# number (CK-1).
NOT_CHUNKED = {DocumentType.vehicle_licence, DocumentType.odometer_photo}


@dataclass(frozen=True)
class ReadResult:
    reading: DocumentReading
    # The text the quotes were checked against, which also becomes the chunks.
    page_texts: dict[int, str]
    # D-13: what the model listed as personal details, removed from the chunks only.
    personal_details: tuple[str, ...] = ()


@router.post(
    "/documents/read",
    response_model=DocumentReading,
    responses=errors(
        (404, "object_not_found"),
        (503, "ai_unavailable"),
        (503, "storage_unavailable"),
        *EMBEDDING_ERROR_CODES,
    ),
)
def read_document(body: ReadDocumentIn, request: Request, db: DB) -> DocumentReading:
    """Read one document and stage chunks when a check attempt is supplied."""
    state = request.app.state
    data = state.file_store.read(body.s3_bucket, body.s3_key)
    bedrock: BedrockClient = state.bedrock
    trace = bedrock.tracer.start_trace(
        "document_read",
        metadata={"listing_id": str(body.listing_id), "document_id": str(body.document_id)},
    )
    try:
        model = DocumentModel(
            bedrock,
            state.document_model_id,
            state.settings.document_max_output_tokens,
            state.settings.document_effort,
            trace,
        )
        result = read_file(
            data, body.content_type, body.document_id, body.plate, model, today_utc()
        )
        store_chunks(db, bedrock, body, result)
    except Exception as exc:
        bedrock.tracer.end(trace, error=type(exc).__name__)
        raise
    reading = result.reading
    bedrock.tracer.end(trace, output={"outcome": reading.outcome, "fields": len(reading.fields)})
    log.info(
        "document read",
        extra={
            "document_id": str(body.document_id),
            "listing_id": str(body.listing_id),
            "outcome": reading.outcome,
            "document_type": reading.document_type,
            "read_method": reading.read_method,
        },
    )
    return reading


def today_utc() -> date:
    return datetime.now(UTC).date()


def read_file(
    data: bytes,
    content_type: ContentType,
    document_id: uuid.UUID,
    listing_plate: str | None,
    model: DocumentModel,
    today: date,
) -> ReadResult:
    """Classify, extract and validate one file. Without `listing_plate` the other-car
    check is skipped (the smoke script has no listing)."""
    try:
        source = prepare_source(data, content_type)
    except (PdfCannotBeOpened, ImageCannotBeOpened):
        return unreadable(document_id, ReadMethod.image, UnreadableReason.illegible)
    if source.page_count == 0:
        return unreadable(document_id, source.read_method, UnreadableReason.empty)
    try:
        classification = model.classify(source)
        if classification.blank:
            return unreadable(document_id, source.read_method, UnreadableReason.empty)
        if classification.document_type == DocumentType.odometer_photo:
            return read_odometer(source, document_id, model, today)
        extraction = model.extract(source, classification.document_type)
    except ExtractionInvalid:
        return unreadable(document_id, source.read_method, UnreadableReason.extraction_invalid)
    return checked_reading(
        source, document_id, classification.document_type, extraction, listing_plate, today
    )


def checked_reading(
    source: DocumentSource,
    document_id: uuid.UUID,
    document_type: DocumentType,
    extraction: Extraction,
    listing_plate: str | None,
    today: date,
) -> ReadResult:
    page_texts = source.page_texts or extraction.transcript_pages()
    fields = validate_fields(document_type, extraction.extracted_fields(), page_texts, today)
    if listing_plate and is_other_car(document_type, fields, listing_plate):
        reading = DocumentReading(
            document_id=document_id,
            outcome=ReadOutcome.other_car,
            document_type=document_type,
            read_method=source.read_method,
        )
        return ReadResult(reading, page_texts)
    reading = DocumentReading(
        document_id=document_id,
        outcome=ReadOutcome.read,
        document_type=document_type,
        read_method=source.read_method,
        issue_date=document_issue_date(extraction.issue_date, today),
        issuer=extraction.issuer.strip() if extraction.issuer else None,
        summary=extraction.summary,
        fields=fields,
    )
    return ReadResult(reading, page_texts, tuple(extraction.personal_details))


def read_odometer(
    source: DocumentSource, document_id: uuid.UUID, model: DocumentModel, today: date
) -> ReadResult:
    """EX-4, D-10: two separate reads; the number is kept only when both are the same
    integer."""
    first = model.extract(source, DocumentType.odometer_photo)
    second = model.extract(source, DocumentType.odometer_photo)
    number = odometer_value(first)
    if number is None or number != odometer_value(second):
        return unreadable(document_id, source.read_method, UnreadableReason.illegible)
    return checked_reading(source, document_id, DocumentType.odometer_photo, first, None, today)


def odometer_value(extraction: Extraction) -> int | None:
    value = next((f.value for f in extraction.fields if f.name == "odometer"), None)
    return value if isinstance(value, int) and not isinstance(value, bool) else None


def is_other_car(document_type: DocumentType, fields: list[ReadField], listing_plate: str) -> bool:
    """VA-3, D-11. A licence is never "other car" here: listing-service compares it with the
    registry and blocks or marks it (006a E-2, F-5)."""
    if document_type == DocumentType.vehicle_licence:
        return False
    plate = next((f for f in fields if f.name == "plate"), None)
    return (
        plate is not None and plate.status == FieldStatus.verified and plate.value != listing_plate
    )


def document_issue_date(value: str | None, today: date) -> date | None:
    """The document's own date when it parses and is not in the future; else none, and
    listing-service falls back to the upload date (D-9)."""
    parsed = parse_date(value) if value else None
    return parsed if parsed is not None and parsed <= today else None


def unreadable(
    document_id: uuid.UUID, read_method: ReadMethod, reason: UnreadableReason
) -> ReadResult:
    reading = DocumentReading(
        document_id=document_id,
        outcome=ReadOutcome.unreadable,
        document_type=None,
        read_method=read_method,
        unreadable_reason=reason,
    )
    return ReadResult(reading, {})


def store_chunks(
    db: Session, bedrock: BedrockClient, request: ReadDocumentIn, result: ReadResult
) -> None:
    """Index redacted pages, or report an empty revision for a managed facts-only outcome."""
    reading = result.reading
    attempt = request.document_check_attempt
    revision = None
    if attempt is not None:
        revision = DocumentRevision(attempt, uuid.uuid4())
        reading.revision = revision.revision
    if reading.outcome != ReadOutcome.read or reading.document_type in NOT_CHUNKED:
        if revision is None:
            clear_legacy_chunks(db, request.document_id)
        return
    kept = car_identifiers(request.plate, reading.fields)
    document = DocumentIn(
        listing_id=request.listing_id,
        document_type=reading.document_type,
        issue_date=reading.issue_date,
        issuer=reading.issuer,
        pages=[
            PageIn(page=number, text=remove_personal_details(text, result.personal_details, kept))
            for number, text in result.page_texts.items()
        ],
    )
    store_document(db, bedrock, request.document_id, document, revision)


def car_identifiers(listing_plate: str, fields: list[ReadField]) -> list[str]:
    """PD-2: the listing's plate and the plate and VIN read from the document are facts of
    the car, never personal details."""
    read = [str(f.value) for f in fields if f.name in ("plate", "vin")]
    return [listing_plate, *read]
