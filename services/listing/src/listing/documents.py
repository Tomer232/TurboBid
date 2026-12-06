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
from listing.check_attempts import CheckAttempt, lock_document
from listing.clock import Clock
from listing.file_store import FileStore, document_key
from listing.listings import add_event, owned_for_update
from listing.models import Document, DocumentCheckStatus, DocumentStatus, Listing, ListingStatus
from listing.schemas import (
    CheckStatusIn,
    CheckStatusOut,
    DocumentList,
    DocumentOut,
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

router = APIRouter(tags=["documents"])
internal_router = APIRouter(tags=["internal"])

MAX_DOCUMENTS = 10
MAX_DOCUMENT_BYTES = 10 * MIB
MAX_PDF_PAGES = 5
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


def _read_document(file: UploadFile) -> tuple[UploadedFile, int | None]:
    """D-1.a / D-2.a: the file and, for a PDF, its page count."""
    upload = read_upload(file, MAX_DOCUMENT_BYTES, DOCUMENT_TYPES)
    if upload.file_type is not PDF:
        return upload, None
    page_count = count_pdf_pages(upload.data)
    if page_count > MAX_PDF_PAGES:
        raise ProblemError(
            422, "too_many_pages", f"A PDF document has at most {MAX_PDF_PAGES} pages."
        )
    return upload, page_count


def _document_out(document: Document) -> DocumentOut:
    return DocumentOut.model_validate(document, from_attributes=True)


def _documents_of(db: Session, listing_id: uuid.UUID) -> list[Document]:
    return list(
        db.scalars(
            select(Document)
            .where(Document.listing_id == listing_id)
            .order_by(Document.created_at, Document.id)
        )
    )


def _announce(
    db: Session, event_type: str, listing: Listing, document_id: uuid.UUID, now: datetime
) -> None:
    """D-14.a / D-15.a: only a live listing announces document changes. Files added to a
    draft or check_failed listing are picked up when it is submitted."""
    if listing.status != ListingStatus.live.value:
        return
    add_event(
        db,
        event_type,
        {
            "listing_id": str(listing.id),
            "document_id": str(document_id),
            "request_id": get_request_id(),
        },
        now,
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
    upload, page_count = _read_document(file)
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
        created_at=now,
    )
    store: FileStore = request.app.state.file_store
    store.put(document.s3_key, upload.data, upload.file_type.content_type)
    try:
        db.add(document)
        _announce(db, DOCUMENT_ADDED, listing, document.id, now)
        db.commit()
    except Exception:
        # D-orphan: no row points at the object, so it must not stay in the bucket.
        db.rollback()
        store.delete_or_log(document.s3_key)
        raise
    return _document_out(document)


@router.get(
    DOCUMENTS_PATH,
    response_model=DocumentList,
    responses=errors((401, "not_authenticated"), (403, "not_owner"), (404, "listing_not_found")),
)
def list_documents(listing_id: uuid.UUID, user: CurrentUser, db: DB) -> DocumentList:
    """D-list: the seller only (NF-24)."""
    listing = db.get(Listing, listing_id)
    if listing is None:
        raise ProblemError(404, "listing_not_found", "No such listing.")
    if listing.seller_id != user.id:
        raise ProblemError(403, "not_owner", "Only the seller may do this.")
    return DocumentList(items=[_document_out(d) for d in _documents_of(db, listing_id)])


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
    document = db.get(Document, document_id)
    if document is None or document.listing_id != listing.id:
        raise ProblemError(404, "document_not_found", "No such document on this listing.")
    db.delete(document)
    _announce(db, DOCUMENT_REMOVED, listing, document.id, clock())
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
                **_document_out(document).model_dump(),
                document_type=document.document_type,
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
    db.commit()
    return CheckStatusOut(status=document.check_status)
