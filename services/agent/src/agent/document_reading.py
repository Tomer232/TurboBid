"""Read an uploaded file, validate and scrub its facts, and stage its chunks (037a)."""

from __future__ import annotations

import logging
import uuid
from datetime import UTC, date, datetime
from typing import Any

from fastapi import APIRouter, Request
from sqlalchemy.orm import Session
from tb_common.openapi import errors

from agent.bedrock import BedrockClient
from agent.chunking import document_pieces
from agent.db import DB
from agent.document_fields import SHORT_TEXT_LIMIT
from agent.document_model import DocumentModel, Extraction, ExtractionInvalid
from agent.document_source import DocumentSource, PdfCannotBeOpened, prepare_source
from agent.documents import DocumentRevision, clear_legacy_chunks, store_document
from agent.field_validation import (
    field_quote_is_on_page,
    parse_date,
    quote_is_on_page,
    validate_fields,
)
from agent.image_scaling import ImageCannotBeOpened
from agent.personal_details import private_spans, scrub_fields
from agent.problems import EMBEDDING_ERROR_CODES
from agent.schemas import (
    ContentType,
    DocumentReading,
    DocumentType,
    FieldStatus,
    ReadDocumentIn,
    ReadField,
    ReadMethod,
    ReadOutcome,
    UnreadableReason,
)

log = logging.getLogger("agent.document_reading")
router = APIRouter(tags=["documents"])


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
            body.document_id,
        )
        reading = read_file(
            data, body.content_type, body.document_id, body.plate, model, today_utc()
        )
        store_chunks(db, bedrock, body, reading)
    except Exception as exc:
        bedrock.tracer.end(trace, error=type(exc).__name__)
        raise
    bedrock.tracer.end(trace, output=reading_trace_output(reading))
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


def reading_trace_output(reading: DocumentReading) -> dict[str, Any]:
    return reading.model_dump(mode="json", include={"document_type", "outcome", "fields"})


def today_utc() -> date:
    return datetime.now(UTC).date()


def read_file(
    data: bytes,
    content_type: ContentType,
    document_id: uuid.UUID,
    listing_plate: str | None,
    model: DocumentModel,
    today: date,
) -> DocumentReading:
    """Only the sanitised reading leaves the validation request."""
    try:
        source = prepare_source(data, content_type)
    except (PdfCannotBeOpened, ImageCannotBeOpened):
        return unreadable(document_id, ReadMethod.image, UnreadableReason.illegible)
    method = source.read_method
    if source.page_count == 0:
        return unreadable(document_id, method, UnreadableReason.empty)
    try:
        extraction = model.extract(source, method)
        if method == ReadMethod.text and broken_text_layer(source, extraction):
            method = ReadMethod.image
            extraction = model.extract(source, method)
        if extraction.blank:
            return unreadable(document_id, method, UnreadableReason.empty)
        if extraction.document_type == DocumentType.odometer_photo:
            second = model.extract(source, method)
            number = odometer_value(extraction)
            if second.blank or number is None or number != odometer_value(second):
                return unreadable(document_id, method, UnreadableReason.illegible)
            extraction.fields = [field for field in extraction.fields if field.name == "odometer"]
            # Listing-service dates an undated odometer photo by its original upload day.
            extraction.issue_date = None
    except ExtractionInvalid:
        return unreadable(document_id, method, UnreadableReason.extraction_invalid)

    pages = source.page_texts if method == ReadMethod.text else extraction.transcript_pages()
    return checked_reading(document_id, method, extraction, pages, listing_plate, today)


def broken_text_layer(source: DocumentSource, extraction: Extraction) -> bool:
    found = 0
    for field in extraction.extracted_fields():
        page_text = source.page_texts.get(field.page)
        # A quote can confirm the text layer is usable even if it fails to support its value.
        if quote_is_on_page(field.quote, page_text, allow_reordered=True) or (
            field.name in ("plate", "vin")
            and field_quote_is_on_page(field, page_text, allow_reordered=True)
        ):
            found += 1
    return not extraction.blank and found * 2 < len(extraction.fields)


def odometer_value(extraction: Extraction) -> int | None:
    value = next((field.value for field in extraction.fields if field.name == "odometer"), None)
    return value if type(value) is int else None


def checked_reading(
    document_id: uuid.UUID,
    method: ReadMethod,
    extraction: Extraction,
    page_texts: dict[int, str],
    listing_plate: str | None,
    today: date,
) -> DocumentReading:
    fields = validate_fields(
        extraction.extracted_fields(), page_texts, today, allow_reordered=method == ReadMethod.text
    )
    document_type = extraction.document_type
    if listing_plate and is_other_car(document_type, fields, listing_plate):
        return DocumentReading(
            document_id=document_id,
            outcome=ReadOutcome.other_car,
            document_type=document_type,
            read_method=method,
        )
    fields = scrub_fields(fields, extraction.personal_details, listing_plate)
    issuer = None
    if extraction.issuer is not None and len(extraction.issuer) <= SHORT_TEXT_LIMIT:
        issuer = discard_private_metadata(extraction.issuer, extraction.personal_details)
    issue_date = discard_private_metadata(extraction.issue_date, extraction.personal_details)
    if not fields and document_type != DocumentType.vehicle_licence:
        document_type = DocumentType.other
    return DocumentReading(
        document_id=document_id,
        outcome=ReadOutcome.read,
        document_type=document_type,
        read_method=method,
        issue_date=document_issue_date(issue_date, today),
        issuer=issuer,
        fields=fields,
    )


def is_other_car(document_type: DocumentType, fields: list[ReadField], listing_plate: str) -> bool:
    if document_type == DocumentType.vehicle_licence:
        return False
    return any(
        field.name == "plate"
        and field.status == FieldStatus.verified
        and field.value != listing_plate
        for field in fields
    )


def document_issue_date(value: str | None, today: date) -> date | None:
    parsed = parse_date(value) if value else None
    return parsed if parsed is not None and parsed <= today else None


def discard_private_metadata(value: str | None, personal_details: list[str]) -> str | None:
    text = value.strip() if value else ""
    return text if text and not private_spans(text, personal_details) else None


def unreadable(
    document_id: uuid.UUID, read_method: ReadMethod, reason: UnreadableReason
) -> DocumentReading:
    return DocumentReading(
        document_id=document_id,
        outcome=ReadOutcome.unreadable,
        document_type=None,
        read_method=read_method,
        unreadable_reason=reason,
    )


def store_chunks(
    db: Session, bedrock: BedrockClient, request: ReadDocumentIn, reading: DocumentReading
) -> None:
    attempt = request.document_check_attempt
    revision = None
    if attempt is not None:
        revision = DocumentRevision(attempt, uuid.uuid4())
        reading.revision = revision.revision
    pieces = document_pieces(reading)
    if pieces:
        store_document(db, bedrock, request.document_id, request.listing_id, pieces, revision)
    elif revision is None:
        clear_legacy_chunks(db, request.document_id)
