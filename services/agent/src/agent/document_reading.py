"""Read an uploaded file, validate and scrub its facts, and stage its chunks (037a)."""

from __future__ import annotations

import logging
import uuid
from datetime import UTC, date, datetime
from typing import Any

from fastapi import APIRouter, Request
from sqlalchemy.orm import Session
from tb_common.openapi import errors
from tb_common.private_text import guard_text

from agent.bedrock import BedrockClient
from agent.chunking import document_pieces
from agent.db import DB
from agent.document_fields import SHORT_TEXT_LIMIT
from agent.document_model import DocumentModel, Extraction, ExtractionInvalid
from agent.document_source import DocumentSource, PdfCannotBeOpened, prepare_source
from agent.document_text import store_reader_terms
from agent.documents import DocumentRevision, clear_legacy_chunks, store_document
from agent.field_validation import (
    field_quote_is_on_page,
    identifier_in_text,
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
# What 037b compares between a licence and the registry, and the ownership date. A licence
# prints no model year, so a year is not worth a second reading (045 LQ-7).
LICENCE_MATCH_FIELDS = ("plate", "vin", "model", "validity_date", "ownership_date")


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
        reading, personal_details = read_file(
            data, body.content_type, body.document_id, body.plate, model, today_utc()
        )
        store_chunks(db, bedrock, body, reading)
        if reading.outcome == ReadOutcome.read:
            store_reader_terms(db, body.document_id, body.listing_id, personal_details)
    except Exception as exc:
        bedrock.tracer.end(trace, error=type(exc).__name__)
        raise
    bedrock.tracer.end(trace, output=reading_trace_output(reading, personal_details, body.plate))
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


def reading_trace_output(
    reading: DocumentReading, private_terms: list[str], listing_plate: str | None
) -> dict[str, Any]:
    """NF-26: the Langfuse copy of the reading passes the buyer guard (043 GD-1). The reading
    itself keeps the VIN for the seller (GD-5), and the reader's scrub misses a name after its
    label and an amount printed without a currency."""
    kept_values = [listing_plate] if listing_plate else []
    output = reading.model_dump(mode="json", include={"document_type", "outcome", "fields"})
    for field in output["fields"]:
        field["quote"] = guard_text(field["quote"], private_terms, kept_values)
        if isinstance(field["value"], str):
            field["value"] = guard_text(field["value"], private_terms, kept_values)
    return output


def today_utc() -> date:
    return datetime.now(UTC).date()


def read_file(
    data: bytes,
    content_type: ContentType,
    document_id: uuid.UUID,
    listing_plate: str | None,
    model: DocumentModel,
    today: date,
) -> tuple[DocumentReading, list[str]]:
    """Only the sanitised reading leaves the validation request. The personal details the
    model listed come back beside it, to be stored as private terms (043 TX-5)."""
    try:
        source = prepare_source(data, content_type)
    except (PdfCannotBeOpened, ImageCannotBeOpened):
        return unreadable(document_id, ReadMethod.image, UnreadableReason.illegible), []
    # The reading reports the file (045 OR-1); the quotes can still be checked against a
    # transcript when the file's text layer does not hold them.
    method = source.read_method
    if source.page_count == 0:
        return unreadable(document_id, method, UnreadableReason.empty), []
    quotes_from = method
    try:
        extraction = model.extract(source, quotes_from)
        if quotes_from == ReadMethod.text and (
            broken_text_layer(source, extraction)
            or licence_field_unconfirmed(source, extraction, today)
        ):
            quotes_from = ReadMethod.image
            extraction = model.extract(source, quotes_from)
        if extraction.blank:
            return unreadable(document_id, method, UnreadableReason.empty), []
        if extraction.document_type == DocumentType.odometer_photo:
            second = model.extract(source, quotes_from)
            number = odometer_value(extraction)
            if second.blank or number is None or number != odometer_value(second):
                return unreadable(document_id, method, UnreadableReason.illegible), []
            extraction.fields = [field for field in extraction.fields if field.name == "odometer"]
            # Listing-service dates an undated odometer photo by its original upload day.
            extraction.issue_date = None
    except ExtractionInvalid:
        return unreadable(document_id, method, UnreadableReason.extraction_invalid), []

    reading = checked_reading(document_id, source, quotes_from, extraction, listing_plate, today)
    return reading, extraction.personal_details


def licence_field_unconfirmed(source: DocumentSource, extraction: Extraction, today: date) -> bool:
    """A licence's text layer holds only the values, while the model quotes them with their
    printed labels, so a field can fail there and pass against a transcript (045 LQ-2)."""
    if extraction.document_type != DocumentType.vehicle_licence:
        return False
    fields = [f for f in extraction.extracted_fields() if f.name in LICENCE_MATCH_FIELDS]
    checked = validate_fields(fields, source.page_texts, today, allow_reordered=True)
    return any(field.status == FieldStatus.unverified for field in checked)


def broken_text_layer(source: DocumentSource, extraction: Extraction) -> bool:
    found = 0
    for field in extraction.extracted_fields():
        page_text = source.page_texts.get(field.page)
        # A quote can confirm the text layer is usable even if it fails to support its value.
        if quote_is_on_page(field.quote, page_text, allow_reordered=True) or field_quote_is_on_page(
            field, page_text, allow_reordered=True
        ):
            found += 1
    return not extraction.blank and found * 2 < len(extraction.fields)


def odometer_value(extraction: Extraction) -> int | None:
    value = next((field.value for field in extraction.fields if field.name == "odometer"), None)
    return value if type(value) is int else None


def checked_reading(
    document_id: uuid.UUID,
    source: DocumentSource,
    quotes_from: ReadMethod,
    extraction: Extraction,
    listing_plate: str | None,
    today: date,
) -> DocumentReading:
    transcript = extraction.transcript_pages()
    fields = checked_fields(source, quotes_from, extraction, today)
    document_type = extraction.document_type
    all_page_texts = [*source.page_texts.values(), *transcript.values()]
    if listing_plate and is_other_car(document_type, fields, listing_plate, all_page_texts):
        return DocumentReading(
            document_id=document_id,
            outcome=ReadOutcome.other_car,
            document_type=document_type,
            read_method=source.read_method,
        )
    if listing_plate:
        fields = [
            field.model_copy(update={"status": FieldStatus.unverified})
            if is_misnamed_number(field, document_type, listing_plate)
            else field
            for field in fields
        ]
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
        read_method=source.read_method,
        issue_date=document_issue_date(issue_date, today),
        issuer=issuer,
        fields=fields,
    )


def checked_fields(
    source: DocumentSource, quotes_from: ReadMethod, extraction: Extraction, today: date
) -> list[ReadField]:
    """After a PDF with a text layer is read again with a transcript, a field passes on either
    one: the transcript can print a value differently from the file's own layer (045 LQ-4)."""
    extracted = extraction.extracted_fields()
    if quotes_from == ReadMethod.text:
        return validate_fields(extracted, source.page_texts, today, allow_reordered=True)
    on_transcript = validate_fields(extracted, extraction.transcript_pages(), today)
    if source.read_method != ReadMethod.text:
        return on_transcript
    on_text_layer = validate_fields(extracted, source.page_texts, today, allow_reordered=True)
    return [
        layer if layer.status == FieldStatus.verified else transcribed
        for layer, transcribed in zip(on_text_layer, on_transcript, strict=True)
    ]


def is_other_car(
    document_type: DocumentType,
    fields: list[ReadField],
    listing_plate: str,
    all_page_texts: list[str],
) -> bool:
    """A certificate can print other 7- or 8-digit numbers beside the plate, so a document
    that prints the listing's plate is this car's whatever the reply named (045 OC-1)."""
    if document_type == DocumentType.vehicle_licence:
        return False
    return any(is_another_plate(field, listing_plate) for field in fields) and not any(
        identifier_in_text(listing_plate, text) for text in all_page_texts
    )


def is_misnamed_number(field: ReadField, document_type: DocumentType, listing_plate: str) -> bool:
    """A number that must not be published as verified under the name the reply gave it. On
    a document printing the listing's plate, another plate is some other number on the page
    (045 OC-1). A chassis number equal to the plate is the plate, printed under a label such
    as "licence/chassis number" (045 OC-3)."""
    if field.name in ("vin", "vin_ending"):
        return field.value == listing_plate
    return document_type != DocumentType.vehicle_licence and is_another_plate(field, listing_plate)


def is_another_plate(field: ReadField, listing_plate: str) -> bool:
    return (
        field.name == "plate"
        and field.status == FieldStatus.verified
        and field.value != listing_plate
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
