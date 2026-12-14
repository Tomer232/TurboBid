"""059G DF-1 to DF-3: a seller draft's private files, before the draft is a listing.

One file per request, owner-only, with the draft's expected revision and an operation ID,
as every 059F mutation. The seller lock serializes one owner's writes, so a multi-select is
a queue of single uploads, each with its own outcome and the revision the next one sends.
The validation and limits are the listing's own: a gallery of at most 8 JPEG or PNG images
of 5 MB, and at most 10 evidence files (odometer photos and documents) of 10 MB, a PDF
with at most 20 pages. No client ever names a storage key.

Uploading needs `SELLER_DRAFTS_ENABLED`; reading and deleting a file always work.
"""

from __future__ import annotations

import uuid
from datetime import datetime
from typing import Annotated

from fastapi import APIRouter, File, Form, Query, Request, Response, UploadFile
from fastapi.responses import StreamingResponse
from sqlalchemy import func, select
from sqlalchemy.orm import Session
from tb_common.errors import ProblemError
from tb_common.openapi import errors

from listing.auth import DB, CurrentUser
from listing.capture import capture_time
from listing.clock import Clock
from listing.documents import MAX_DOCUMENTS, read_document_file
from listing.draft_file_cleanup import owe_cleanup, retire_now, settle_cleanup
from listing.draft_gallery import (
    GALLERY,
    draft_files,
    draft_gallery_state,
    ensure_gallery_row,
    files_out,
    follow_gallery_change,
)
from listing.file_store import FileStore, draft_file_key
from listing.gallery_gate import request_review
from listing.models import (
    DraftFilePurpose,
    SellerDraft,
    SellerDraftFile,
    SellerDraftOperation,
    SellerDraftState,
    User,
)
from listing.photos import MAX_PHOTO_BYTES, MAX_PHOTOS, PHOTO_TYPES
from listing.schemas import DraftFileUploadOut, GalleryRetryIn, SellDraftOut
from listing.seller_draft_operations import earlier_operation, record_operation, request_digest
from listing.seller_draft_rules import draft_out
from listing.seller_drafts import (
    CONVERTED,
    DISABLED,
    NOT_FOUND,
    REUSED_OPERATION,
    STALE,
    PrivateDraftRoute,
    converted_conflict,
    owned_draft,
    require_draft_writes,
    require_revision,
)
from listing.seller_rules import lock_seller
from listing.uploads import UploadedFile, read_upload

router = APIRouter(tags=["sell drafts"], route_class=PrivateDraftRoute)

FILES_PATH = "/sell/drafts/{draft_id}/files"
FILE_NOT_FOUND = (404, "draft_file_not_found")
PurposeField = Annotated[DraftFilePurpose, Form(description="gallery, odometer or document")]
FILE_DESCRIPTION = (
    "Gallery: JPG or PNG, at most 5 MB. Evidence: PDF (at most 20 pages), JPG or PNG, at most 10 MB"
)


def _file_not_found() -> ProblemError:
    return ProblemError(404, "draft_file_not_found", "No such file in this draft.")


def _read_file(file: UploadFile, purpose: DraftFilePurpose) -> tuple[UploadedFile, int | None]:
    """DF-3: the same checks as the listing's photo and document uploads."""
    if purpose == DraftFilePurpose.gallery:
        return read_upload(file, MAX_PHOTO_BYTES, PHOTO_TYPES), None
    return read_document_file(file)


def _require_room(db: Session, draft: SellerDraft, purpose: DraftFilePurpose) -> int:
    """The next position for a file of this purpose, or 409 when the draft is full."""
    gallery = purpose == DraftFilePurpose.gallery
    same_kind = (
        SellerDraftFile.purpose == GALLERY if gallery else SellerDraftFile.purpose != GALLERY
    )
    count, last = db.execute(
        select(func.count(), func.max(SellerDraftFile.position)).where(
            SellerDraftFile.draft_id == draft.id, same_kind
        )
    ).one()
    if gallery and count >= MAX_PHOTOS:
        raise ProblemError(409, "too_many_photos", f"A listing has at most {MAX_PHOTOS} photos.")
    if not gallery and count >= MAX_DOCUMENTS:
        raise ProblemError(
            409, "too_many_documents", f"A listing has at most {MAX_DOCUMENTS} documents."
        )
    return (last or 0) + 1


def _require_new_evidence(db: Session, draft: SellerDraft, upload: UploadedFile) -> None:
    duplicate = db.scalar(
        select(SellerDraftFile.id).where(
            SellerDraftFile.draft_id == draft.id,
            SellerDraftFile.purpose != GALLERY,
            SellerDraftFile.sha256 == upload.sha256,
        )
    )
    if duplicate is not None:
        raise ProblemError(409, "duplicate_document", "This file is already in the draft.")


def _replayed_upload(
    db: Session, draft: SellerDraft, receipt: SellerDraftOperation, now: datetime
) -> DraftFileUploadOut:
    """The file an accepted upload created, as it is now. A file deleted since is not
    brought back."""
    file = db.get(SellerDraftFile, receipt.file_id) if receipt.file_id else None
    if file is None or file.draft_id != draft.id:
        raise _file_not_found()
    current = next(f for f in files_out(db, draft, now) if f.id == file.id)
    return DraftFileUploadOut(file=current, revision=draft.revision)


def _attach(
    db: Session,
    request: Request,
    owner: User,
    draft_id: uuid.UUID,
    new_file: SellerDraftFile,
    upload: UploadedFile,
    expected_revision: int,
    operation_id: uuid.UUID,
    digest: str,
) -> tuple[DraftFileUploadOut, bool]:
    """Store the object and its row under the seller lock. The flag says whether the
    object was used; a replay answers the earlier file and uses nothing."""
    now = new_file.created_at
    lock_seller(db, owner.id)
    earlier = earlier_operation(db, owner.id, operation_id, digest, now)
    draft = owned_draft(db, draft_id, owner, for_update=True)
    if draft.state == SellerDraftState.converted.value:
        raise converted_conflict(db, draft)
    if earlier is not None:
        return _replayed_upload(db, draft, earlier, now), False
    require_revision(draft, expected_revision)
    purpose = DraftFilePurpose(new_file.purpose)
    new_file.position = _require_room(db, draft, purpose)
    if purpose != DraftFilePurpose.gallery:
        _require_new_evidence(db, draft, upload)
    store: FileStore = request.app.state.file_store
    store.put(new_file.s3_key, upload.data, new_file.content_type)
    if not settle_cleanup(db, new_file.s3_key):
        raise ProblemError(503, "draft_storage_unavailable", "Try the upload again.")
    db.add(new_file)
    draft.revision += 1
    draft.updated_at = now
    record_operation(db, owner.id, operation_id, draft.id, digest, 201, now, file_id=new_file.id)
    if purpose == DraftFilePurpose.gallery:
        follow_gallery_change(db, draft, request, now)
    db.commit()
    current = next(f for f in files_out(db, draft, now) if f.id == new_file.id)
    return DraftFileUploadOut(file=current, revision=draft.revision), True


@router.post(
    FILES_PATH,
    status_code=201,
    response_model=DraftFileUploadOut,
    responses=errors(
        (401, "not_authenticated"),
        NOT_FOUND,
        FILE_NOT_FOUND,
        STALE,
        CONVERTED,
        REUSED_OPERATION,
        DISABLED,
        (409, "too_many_photos"),
        (409, "too_many_documents"),
        (409, "duplicate_document"),
        (413, "file_too_large"),
        (415, "unsupported_file_type"),
        (422, "too_many_pages"),
        (422, "validation_error"),
        (503, "draft_storage_unavailable"),
    ),
)
def upload_draft_file(
    draft_id: uuid.UUID,
    file: Annotated[UploadFile, File(description=FILE_DESCRIPTION)],
    purpose: PurposeField,
    expected_revision: Annotated[int, Form(ge=1)],
    operation_id: Annotated[uuid.UUID, Form(description="New for each file; reused on retry")],
    user: CurrentUser,
    db: DB,
    clock: Clock,
    request: Request,
) -> DraftFileUploadOut:
    """DF-2: add one file. A retry of an accepted upload answers that file, or 404 once it
    has been deleted; the same operation with another file, purpose or draft is a conflict."""
    require_draft_writes(request)
    upload, page_count = _read_file(file, purpose)
    digest = request_digest(
        "upload",
        draft_id,
        {
            "purpose": purpose.value,
            "sha256": upload.sha256,
            "expected_revision": expected_revision,
        },
    )
    now = clock()
    file_id = uuid.uuid4()
    image = upload.file_type.content_type.startswith("image/")
    evidence_image = image and purpose != DraftFilePurpose.gallery
    new_file = SellerDraftFile(
        id=file_id,
        draft_id=draft_id,
        purpose=purpose.value,
        s3_key=draft_file_key(draft_id, file_id, upload.file_type.extension),
        original_filename=file.filename or "",
        content_type=upload.file_type.content_type,
        size_bytes=len(upload.data),
        sha256=upload.sha256,
        page_count=page_count,
        created_at=now,
        captured_at=capture_time(upload.data, now) if evidence_image else None,
    )
    # Recorded and committed before the object exists, so a crash at any later point
    # leaves the object owned by a row or owed to the cleanup, never forgotten.
    owe_cleanup(db, [new_file.s3_key], now)
    db.commit()
    store: FileStore = request.app.state.file_store
    try:
        answer, used = _attach(
            db, request, user, draft_id, new_file, upload, expected_revision, operation_id, digest
        )
    except Exception:
        db.rollback()
        retire_now(db, store, [new_file.s3_key])
        raise
    if not used:
        retire_now(db, store, [new_file.s3_key])
    return answer


def _owned_file(db: Session, draft: SellerDraft, file_id: uuid.UUID) -> SellerDraftFile:
    file = db.get(SellerDraftFile, file_id)
    if file is None or file.draft_id != draft.id:
        raise _file_not_found()
    return file


@router.get(
    FILES_PATH + "/{file_id}",
    response_class=StreamingResponse,
    responses={
        200: {
            "content": {"image/jpeg": {}, "image/png": {}, "application/pdf": {}},
            "description": "The file, exactly as uploaded",
        },
        304: {"description": "Not modified (If-None-Match matched the ETag)"},
        **errors((401, "not_authenticated"), NOT_FOUND, FILE_NOT_FOUND),
    },
)
def read_draft_file(
    draft_id: uuid.UUID, file_id: uuid.UUID, user: CurrentUser, db: DB, request: Request
) -> Response:
    """DF-2: the owner's own file. Anyone else gets 404, a conditional request included."""
    file = _owned_file(db, owned_draft(db, draft_id, user), file_id)
    # The bytes behind a file ID never change, so the ID is a strong ETag.
    headers = {"ETag": f'"{file.id}"'}
    if request.headers.get("if-none-match") == headers["ETag"]:
        return Response(status_code=304, headers=headers)
    store: FileStore = request.app.state.file_store
    return StreamingResponse(
        store.read_chunks(file.s3_key), media_type=file.content_type, headers=headers
    )


@router.delete(
    FILES_PATH + "/{file_id}",
    status_code=204,
    responses=errors(
        (401, "not_authenticated"), NOT_FOUND, FILE_NOT_FOUND, STALE, CONVERTED, REUSED_OPERATION
    ),
)
def delete_draft_file(
    draft_id: uuid.UUID,
    file_id: uuid.UUID,
    user: CurrentUser,
    db: DB,
    clock: Clock,
    request: Request,
    expected_revision: Annotated[int, Query(ge=1)],
    operation_id: uuid.UUID,
) -> None:
    """DF-3: remove one file. The object goes after the commit; if storage fails it stays
    owed to the cleanup. A retry changes nothing and brings nothing back."""
    now = clock()
    lock_seller(db, user.id)
    digest = request_digest(
        "delete_file", draft_id, {"file_id": str(file_id), "expected_revision": expected_revision}
    )
    if earlier_operation(db, user.id, operation_id, digest, now) is not None:
        return
    draft = owned_draft(db, draft_id, user, for_update=True)
    if draft.state == SellerDraftState.converted.value:
        raise converted_conflict(db, draft)
    require_revision(draft, expected_revision)
    file = _owned_file(db, draft, file_id)
    db.delete(file)
    owe_cleanup(db, [file.s3_key], now)
    draft.revision += 1
    draft.updated_at = now
    record_operation(db, user.id, operation_id, draft.id, digest, 204, now, file_id=file.id)
    if file.purpose == GALLERY:
        follow_gallery_change(db, draft, request, now)
    db.commit()
    retire_now(db, request.app.state.file_store, [file.s3_key])


@router.post(
    FILES_PATH + "/review-retry",
    response_model=SellDraftOut,
    responses=errors(
        (401, "not_authenticated"),
        NOT_FOUND,
        CONVERTED,
        (409, "gallery_changed"),
        (409, "photo_review_unavailable"),
    ),
)
def retry_draft_gallery_review(
    draft_id: uuid.UUID,
    body: GalleryRetryIn,
    user: CurrentUser,
    db: DB,
    clock: Clock,
    request: Request,
) -> SellDraftOut:
    """056 J2's retry for a draft: ask again for the review of this gallery revision.
    Idempotent: an outstanding or finished review is answered as it is, with no new job."""
    if not request.app.state.settings.gallery_review_enabled:
        raise ProblemError(409, "photo_review_unavailable", "Photo review is switched off.")
    now = clock()
    lock_seller(db, user.id)
    draft = owned_draft(db, draft_id, user, for_update=True)
    if draft.state == SellerDraftState.converted.value:
        raise converted_conflict(db, draft)
    row = ensure_gallery_row(db, draft, now)
    files = draft_files(db, draft.id)
    state = draft_gallery_state(draft, files, row, now)
    if body.revision != state.revision:
        raise ProblemError(409, "gallery_changed", "The gallery changed; read it again.")
    if state.ids:
        request_review(db, draft, row, state.revision, now, 0)
    db.commit()
    return draft_out(draft, now, files_out(db, draft, now, files))
