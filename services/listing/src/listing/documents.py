"""Documents: the seller's evidence files, stored privately in S3 (D-1 to D-3, D-14, D-15).

This module stores files and announces them; reading them is spec 006. No route here, or
anywhere else, returns a document's bytes, bucket or key to the public API (D-12).
"""

from __future__ import annotations

import uuid
from datetime import datetime
from typing import Annotated

from fastapi import APIRouter, File, Request, UploadFile
from sqlalchemy import func, select
from sqlalchemy.orm import Session
from tb_common.errors import ProblemError
from tb_common.openapi import errors
from tb_common.request_id import get_request_id

from listing.auth import DB, CurrentUser
from listing.capture import capture_time
from listing.check_attempts import CheckAttempt, lock_document
from listing.clock import Clock
from listing.evaluation import evaluate_in_transaction
from listing.events import add_event, read_document_type
from listing.file_store import FileStore, document_key
from listing.gallery_gate import follow_evidence_change
from listing.listing_evidence import documents_with_facts, seller_document
from listing.listings import owned_for_update
from listing.live_documents import DOCUMENT_RECHECK, find_document, queue_document_check
from listing.mileage_review import review_for
from listing.models import (
    Document,
    DocumentCheckStatus,
    DocumentStatus,
    Fact,
    Listing,
    ListingStatus,
)
from listing.schemas import (
    CheckStatusIn,
    CheckStatusOut,
    DocumentList,
    DocumentOut,
    DocumentReceipt,
    InternalDocumentList,
    InternalDocumentOut,
)
from listing.uploads import (
    JPEG,
    MIB,
    PDF,
    PNG,
    UploadedFile,
    count_pdf_pages,
    read_upload,
)
from listing.withdrawal import withdraw_citations

router = APIRouter(tags=["documents"])
internal_router = APIRouter(tags=["internal"])

MAX_DOCUMENTS = 10
MAX_DOCUMENT_BYTES = 10 * MIB
MAX_PDF_PAGES = 20
DOCUMENT_TYPES = (PDF, JPEG, PNG)
DOCUMENTS_PATH = "/listings/{listing_id}/documents"

DOCUMENT_ADDED = "document.added"
DOCUMENT_REMOVED = "document.removed"

# D-up: documents may change while the listing is not being checked and not closed.
CHANGEABLE_STATUSES = {
    ListingStatus.draft.value,
    ListingStatus.check_failed.value,
    ListingStatus.live.value,
}


def _check_changeable(listing: Listing) -> None:
    if listing.status == ListingStatus.checking.value:
        raise ProblemError(409, "listing_busy", "The listing is being checked; try again later.")
    if listing.status not in CHANGEABLE_STATUSES:
        raise ProblemError(409, "listing_not_editable", "A closed listing cannot change.")


def read_document_file(file: UploadFile) -> tuple[UploadedFile, int | None]:
    """D-1.a / D-2.a: the file and, for a PDF, its page count."""
    upload = read_upload(file, MAX_DOCUMENT_BYTES, DOCUMENT_TYPES)
    if upload.file_type is not PDF:
        return upload, None
    page_count = count_pdf_pages(upload.data)
    if page_count > MAX_PDF_PAGES:
        raise ProblemError(
            422,
            "too_many_pages",
            f"A PDF document has at most {MAX_PDF_PAGES} pages.",
            extra={"max_pages": MAX_PDF_PAGES},
        )
    return upload, page_count


def _document_out(document: Document, facts: list[Fact], now: datetime) -> DocumentOut:
    receipt = DocumentReceipt.model_validate(document, from_attributes=True)
    result = seller_document(document, facts, now)
    return DocumentOut.model_validate(receipt.model_dump() | result.model_dump())


def _documents_of(db: Session, listing_id: uuid.UUID) -> list[Document]:
    return list(
        db.scalars(
            select(Document)
            .where(Document.listing_id == listing_id)
            .order_by(Document.created_at, Document.id)
        )
    )


@router.post(
    DOCUMENTS_PATH,
    status_code=201,
    response_model=DocumentOut,
    responses=errors(
        (401, "not_authenticated"),
        (403, "not_owner"),
        (404, "listing_not_found"),
        (409, "listing_busy"),
        (409, "listing_not_editable"),
        (409, "too_many_documents"),
        (409, "duplicate_document"),
        (413, "file_too_large"),
        (415, "unsupported_file_type"),
        (422, "too_many_pages"),
    ),
)
def upload_document(
    listing_id: uuid.UUID,
    file: Annotated[UploadFile, File(description="PDF, JPG or PNG, at most 10 MB")],
    user: CurrentUser,
    db: DB,
    clock: Clock,
    request: Request,
) -> DocumentOut:
    """D-1 to D-3: the S3 object first, then the row (and the event) in one transaction."""
    listing = owned_for_update(db, listing_id, user)
    _check_changeable(listing)
    count = db.scalar(select(func.count()).where(Document.listing_id == listing.id))
    if count >= MAX_DOCUMENTS:
        raise ProblemError(
            409, "too_many_documents", f"A listing has at most {MAX_DOCUMENTS} documents."
        )
    upload, page_count = read_document_file(file)
    duplicate = db.scalar(
        select(Document.id).where(
            Document.listing_id == listing.id, Document.sha256 == upload.sha256
        )
    )
    if duplicate is not None:
        raise ProblemError(409, "duplicate_document", "This file is already on the listing.")

    now = clock()
    document_id = uuid.uuid4()
    document = Document(
        id=document_id,
        listing_id=listing.id,
        s3_key=document_key(listing.id, document_id, upload.file_type.extension),
        original_filename=file.filename or "",
        content_type=upload.file_type.content_type,
        size_bytes=len(upload.data),
        page_count=page_count,
        sha256=upload.sha256,
        status=DocumentStatus.uploaded.value,
        check_status=DocumentCheckStatus.pending.value,
        check_attempt=0,
        created_at=now,
        captured_at=capture_time(upload.data, now)
        if upload.file_type.content_type.startswith("image/")
        else None,
        submitted_at=now if listing.status == ListingStatus.live else None,
    )
    store: FileStore = request.app.state.file_store
    listing.mileage_receipt = None
    store.put(document.s3_key, upload.data, upload.file_type.content_type)
    try:
        db.add(document)
        if listing.status == ListingStatus.live:
            queue_document_check(db, document, DOCUMENT_ADDED, now)
        db.commit()
    except Exception:
        # D-orphan: no row points at the object, so it must not stay in the bucket.
        db.rollback()
        store.delete_or_log(document.s3_key)
        raise
    return _document_out(document, [], now)


@router.get(
    DOCUMENTS_PATH,
    response_model=DocumentList,
    responses=errors((401, "not_authenticated"), (403, "not_owner"), (404, "listing_not_found")),
)
def list_documents(listing_id: uuid.UUID, user: CurrentUser, db: DB, clock: Clock) -> DocumentList:
    """D-list: the seller only (NF-24)."""
    listing = db.get(Listing, listing_id)
    if listing is None:
        raise ProblemError(404, "listing_not_found", "No such listing.")
    if listing.seller_id != user.id:
        raise ProblemError(403, "not_owner", "Only the seller may do this.")
    now = clock()
    return DocumentList(
        items=[
            _document_out(document, facts, now)
            for document, facts in documents_with_facts(db, listing_id)
        ]
    )


@router.post(
    DOCUMENTS_PATH + "/{document_id}/recheck",
    status_code=202,
    response_model=DocumentOut,
    responses=errors(
        (401, "not_authenticated"),
        (403, "not_owner"),
        (404, "document_not_found"),
        (404, "document_file_missing"),
        (409, "listing_not_editable"),
        (409, "document_recheck_requires_live"),
        (503, "document_storage_unavailable"),
    ),
)
def recheck_document(
    listing_id: uuid.UUID,
    document_id: uuid.UUID,
    user: CurrentUser,
    db: DB,
    clock: Clock,
    request: Request,
) -> DocumentOut:
    """D-14: request another check of the stored document, without touching the auction."""
    listing = owned_for_update(db, listing_id, user, not_found_code="document_not_found")
    document = find_document(db, listing, document_id)
    if listing.status == ListingStatus.closed:
        raise ProblemError(409, "listing_not_editable", "A closed listing cannot change.")
    if listing.status != ListingStatus.live:
        raise ProblemError(
            409, "document_recheck_requires_live", "Submit the listing to check its documents."
        )

    now = clock()
    if not document.check_active(now):
        store: FileStore = request.app.state.file_store
        store.require_document(document.s3_key)
        queue_document_check(db, document, DOCUMENT_RECHECK, now)
    facts = list(db.scalars(select(Fact).where(Fact.document_id == document.id)))
    response = _document_out(document, facts, now)
    db.commit()
    return response


@router.delete(
    DOCUMENTS_PATH + "/{document_id}",
    status_code=204,
    responses=errors(
        (401, "not_authenticated"),
        (403, "not_owner"),
        (404, "document_not_found"),
        (409, "listing_busy"),
        (409, "listing_not_editable"),
    ),
)
def delete_document(
    listing_id: uuid.UUID,
    document_id: uuid.UUID,
    user: CurrentUser,
    db: DB,
    clock: Clock,
    request: Request,
) -> None:
    """D-15.a: the row (and the event) first; the object after the commit, so a failure
    can leave an orphan object but never a row without its file."""
    listing = owned_for_update(db, listing_id, user, not_found_code="document_not_found")
    _check_changeable(listing)
    document = find_document(db, listing, document_id)
    if listing.status == ListingStatus.live and document.status == DocumentStatus.read:
        if document.document_type == "odometer_photo" and review_for(db, listing, clock()):
            # The conflict action disappears on re-evaluation. Keep one manual save
            # available to the owner who just disputed the photo.
            listing.mileage_review_open = True
        withdraw_citations(db, listing.id, document)
    listing.mileage_receipt = None
    db.delete(document)
    now = clock()
    # A draft was never checked. After any check, even a failed one, agent-service may hold
    # the document's chunks and text, which the event removes (043 RT-1).
    if listing.status != ListingStatus.draft:
        add_event(
            db,
            DOCUMENT_REMOVED,
            {
                "listing_id": str(listing.id),
                "document_id": str(document.id),
                "request_id": get_request_id(),
            },
            now,
        )
    if listing.status == ListingStatus.live:
        db.flush()
        evaluate_in_transaction(db, listing, now, document_before=read_document_type(document))
    # 056 J2: removing the accepted licence changes the reviewed evidence.
    follow_evidence_change(db, listing, now)
    db.commit()
    store: FileStore = request.app.state.file_store
    store.delete_or_log(document.s3_key)


@internal_router.get(
    DOCUMENTS_PATH,
    response_model=InternalDocumentList,
    responses=errors((404, "listing_not_found")),
)
def list_documents_internal(
    listing_id: uuid.UUID, db: DB, request: Request
) -> InternalDocumentList:
    """For the worker and agent-service: where each object is, so they can read it."""
    if db.get(Listing, listing_id) is None:
        raise ProblemError(404, "listing_not_found", "No such listing.")
    bucket = request.app.state.file_store.bucket
    return InternalDocumentList(
        items=[
            InternalDocumentOut(
                **DocumentReceipt.model_validate(document, from_attributes=True).model_dump(),
                document_type=document.document_type,
                issue_date=document.issue_date if document.issue_date_found else None,
                issuer=document.issuer,
                check_attempt=document.check_attempt,
                sha256=document.sha256,
                s3_bucket=bucket,
                s3_key=document.s3_key,
            )
            for document in _documents_of(db, listing_id)
        ]
    )


@internal_router.put(
    "/documents/{document_id}/check-status",
    response_model=CheckStatusOut,
    responses=errors((404, "document_not_found"), (409, "stale_check"), (422, "validation_error")),
)
def set_check_status(
    document_id: uuid.UUID, body: CheckStatusIn, db: DB, check_attempt: CheckAttempt = None
) -> CheckStatusOut:
    """C-15 (spec 016 CP-2): the worker reports each document's progress for the seller.
    Setting the current value again changes nothing (NF-6). Spec 017 CA-3: refused for a
    check the listing has left."""
    document = lock_document(db, document_id, check_attempt)
    document.check_status = body.status
    document.check_failure = None
    db.commit()
    return CheckStatusOut(status=document.check_status)
