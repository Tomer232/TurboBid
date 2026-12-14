"""Listing photos (L-11): stored privately in S3, served through listing-service.

Photo changes on live listings queue a colour review (C-20). With 056 J2's gallery review
on, an upload waits in `staged_photos` for its seller only, and the gallery `photos` holds
changes only when a review accepts the complete proposed set (`gallery_gate`).
"""

from __future__ import annotations

import uuid
from datetime import datetime
from typing import Annotated

from fastapi import APIRouter, File, Request, Response, UploadFile
from fastapi.responses import StreamingResponse
from sqlalchemy import func, select
from tb_common.errors import ProblemError
from tb_common.openapi import errors

from listing.auth import DB, CurrentUser, OptionalUser
from listing.clock import Clock
from listing.file_store import FileStore, photo_key
from listing.gallery import photo_url
from listing.gallery_gate import (
    after_change,
    current_row,
    gallery_open,
    gate_applies,
    owner_view,
    start_proposal,
)
from listing.listings import PUBLIC_STATUSES, announce_photo_change, owned_for_update
from listing.models import GalleryReview, Listing, ListingStatus, Photo, StagedPhoto, User
from listing.schemas import PhotoOut, PhotoUploadOut
from listing.uploads import JPEG, MIB, PNG, UploadedFile, read_upload

router = APIRouter(tags=["photos"])

MAX_PHOTOS = 8
MAX_PHOTO_BYTES = 5 * MIB
PHOTO_TYPES = (JPEG, PNG)
PHOTOS_PATH = "/listings/{listing_id}/photos"

# L-11.e: once submitted, a listing never has zero photos.
SUBMITTED_STATUSES = {ListingStatus.checking.value, ListingStatus.live.value}

PUBLIC_CACHE = "public, max-age=86400"
# 056 J2: while the gate holds, public membership can change at any review, so a cached copy
# is checked again (the ETag keeps that cheap) and a withdrawn photo stops at once.
REVALIDATE_CACHE = "public, no-cache"
PRIVATE_CACHE = "private, no-store"


def _check_not_closed(listing: Listing) -> None:
    if listing.status == ListingStatus.closed.value:
        raise ProblemError(409, "listing_not_editable", "A closed listing cannot change.")


def _photo_out(photo: Photo | StagedPhoto) -> PhotoOut:
    return PhotoOut(
        id=photo.id,
        url=photo_url(photo.listing_id, photo.id),
        content_type=photo.content_type,
        size_bytes=photo.size_bytes,
        created_at=photo.created_at,
    )


def _review_switched_off() -> ProblemError:
    return ProblemError(
        409, "photo_review_unavailable", "This gallery is under review; try again later."
    )


def _check_gallery_editable(listing: Listing, request: Request, now: datetime) -> None:
    """J2: a gallery under review changes only while the review is on, never during a
    listing check, and never once the auction has reached its end."""
    if not request.app.state.settings.gallery_review_enabled:
        raise _review_switched_off()
    if not gallery_open(listing, now):
        raise ProblemError(
            409, "listing_not_editable", f"A listing in {listing.status} cannot change photos."
        )


def _stage_upload(
    db: DB,
    listing: Listing,
    row: GalleryReview,
    upload: UploadedFile,
    request: Request,
    now: datetime,
) -> PhotoUploadOut:
    """J2: the file waits, private, for the review of the gallery it joins."""
    photo_id = uuid.uuid4()
    staged = StagedPhoto(
        id=photo_id,
        listing_id=listing.id,
        s3_key=photo_key(listing.id, photo_id, upload.file_type.extension),
        content_type=upload.file_type.content_type,
        size_bytes=len(upload.data),
        created_at=now,
    )
    store: FileStore = request.app.state.file_store
    store.put(staged.s3_key, upload.data, staged.content_type)
    try:
        db.add(staged)
        row.photo_ids = [*row.photo_ids, photo_id]
        after_change(db, listing, row, now, request.app.state.settings.gallery_review_settle_ms)
        db.commit()
    except Exception:
        db.rollback()
        store.delete_or_log(staged.s3_key)
        raise
    return PhotoUploadOut(
        **_photo_out(staged).model_dump(), gallery_review=owner_view(db, listing, now)
    )


@router.post(
    PHOTOS_PATH,
    status_code=201,
    response_model=PhotoUploadOut,
    responses=errors(
        (401, "not_authenticated"),
        (403, "not_owner"),
        (404, "listing_not_found"),
        (409, "too_many_photos"),
        (409, "listing_not_editable"),
        (409, "photo_review_unavailable"),
        (413, "file_too_large"),
        (415, "unsupported_file_type"),
    ),
)
def upload_photo(
    listing_id: uuid.UUID,
    file: Annotated[UploadFile, File(description="JPG or PNG, at most 5 MB")],
    user: CurrentUser,
    db: DB,
    clock: Clock,
    request: Request,
    response: Response,
) -> PhotoUploadOut:
    """L-11.a: added after the photos already there, so upload order is display order."""
    listing = owned_for_update(db, listing_id, user)
    _check_not_closed(listing)
    row = current_row(db, listing.id)
    if gate_applies(request.app.state.settings, row):
        now = clock()
        _check_gallery_editable(listing, request, now)
        response.headers["Cache-Control"] = PRIVATE_CACHE
        row = start_proposal(db, listing, now)
        if len(row.photo_ids) >= MAX_PHOTOS:
            raise ProblemError(
                409, "too_many_photos", f"A listing has at most {MAX_PHOTOS} photos."
            )
        upload = read_upload(file, MAX_PHOTO_BYTES, PHOTO_TYPES)
        return _stage_upload(db, listing, row, upload, request, now)
    count, last_position = db.execute(
        select(func.count(), func.max(Photo.position)).where(Photo.listing_id == listing.id)
    ).one()
    if count >= MAX_PHOTOS:
        raise ProblemError(409, "too_many_photos", f"A listing has at most {MAX_PHOTOS} photos.")
    upload = read_upload(file, MAX_PHOTO_BYTES, PHOTO_TYPES)

    photo_id = uuid.uuid4()
    photo = Photo(
        id=photo_id,
        listing_id=listing.id,
        s3_key=photo_key(listing.id, photo_id, upload.file_type.extension),
        content_type=upload.file_type.content_type,
        size_bytes=len(upload.data),
        position=(last_position or 0) + 1,
        created_at=clock(),
    )
    store: FileStore = request.app.state.file_store
    store.put(photo.s3_key, upload.data, photo.content_type)
    try:
        db.add(photo)
        announce_photo_change(db, listing, photo.created_at)
        db.commit()
    except Exception:
        # No row points at the object, so it must not stay in the bucket.
        db.rollback()
        store.delete_or_log(photo.s3_key)
        raise
    return PhotoUploadOut(**_photo_out(photo).model_dump())


@router.get(
    PHOTOS_PATH + "/{photo_id}",
    response_class=StreamingResponse,
    responses={
        200: {"content": {"image/jpeg": {}, "image/png": {}}, "description": "The image"},
        304: {"description": "Not modified (If-None-Match matched the ETag)"},
        **errors((404, "photo_not_found")),
    },
)
def get_photo(
    listing_id: uuid.UUID, photo_id: uuid.UUID, viewer: OptionalUser, db: DB, request: Request
) -> Response:
    """L-11.d: public once the listing is live or closed; before that, the seller only."""
    row = db.execute(
        select(Photo, Listing)
        .join(Listing, Listing.id == Photo.listing_id)
        .where(Photo.id == photo_id, Photo.listing_id == listing_id)
    ).first()
    if row is None:
        row = db.execute(
            select(StagedPhoto, Listing)
            .join(Listing, Listing.id == StagedPhoto.listing_id)
            .where(StagedPhoto.id == photo_id, StagedPhoto.listing_id == listing_id)
        ).first()
        # J2: an upload under review is never public, whatever the listing's status.
        if row is None or not _is_seller(viewer, row[1]):
            raise ProblemError(404, "photo_not_found", "No such photo.")
        return _image(row[0], PRIVATE_CACHE, request)
    photo, listing = row
    if listing.status not in PUBLIC_STATUSES:
        if not _is_seller(viewer, listing):
            raise ProblemError(404, "photo_not_found", "No such photo.")
        return _image(photo, PRIVATE_CACHE, request)
    gated = gate_applies(request.app.state.settings, current_row(db, listing.id))
    return _image(photo, REVALIDATE_CACHE if gated else PUBLIC_CACHE, request)


def _is_seller(viewer: User | None, listing: Listing) -> bool:
    return viewer is not None and viewer.id == listing.seller_id


def _image(photo: Photo | StagedPhoto, cache_control: str, request: Request) -> Response:
    """Membership is decided before this is called, so a 304 never reveals a photo."""
    # The bytes behind a photo id never change, so the id is a strong ETag.
    headers = {"ETag": f'"{photo.id}"', "Cache-Control": cache_control}
    if request.headers.get("if-none-match") == headers["ETag"]:
        return Response(status_code=304, headers=headers)
    store: FileStore = request.app.state.file_store
    return StreamingResponse(
        store.read_chunks(photo.s3_key), media_type=photo.content_type, headers=headers
    )


@router.delete(
    PHOTOS_PATH + "/{photo_id}",
    status_code=204,
    responses=errors(
        (401, "not_authenticated"),
        (403, "not_owner"),
        (404, "photo_not_found"),
        (409, "photo_required"),
        (409, "listing_not_editable"),
    ),
)
def delete_photo(
    listing_id: uuid.UUID,
    photo_id: uuid.UUID,
    user: CurrentUser,
    db: DB,
    request: Request,
    clock: Clock,
) -> None:
    """L-11.e: the row first, the object after the commit, so a failure can leave an
    orphan object but never a row without its file. The next photo becomes the cover."""
    listing = owned_for_update(db, listing_id, user, not_found_code="photo_not_found")
    _check_not_closed(listing)
    if gate_applies(request.app.state.settings, current_row(db, listing.id)):
        now = clock()
        _check_gallery_editable(listing, request, now)
        _remove_from_proposal(db, listing, photo_id, request, now)
        return
    photo = db.get(Photo, photo_id)
    if photo is None or photo.listing_id != listing.id:
        raise ProblemError(404, "photo_not_found", "No such photo on this listing.")
    if listing.status in SUBMITTED_STATUSES:
        count = db.scalar(select(func.count()).where(Photo.listing_id == listing.id))
        if count <= 1:
            raise ProblemError(
                409, "photo_required", "A submitted listing must keep at least one photo."
            )
    db.delete(photo)
    announce_photo_change(db, listing, clock())
    db.commit()
    store: FileStore = request.app.state.file_store
    store.delete_or_log(photo.s3_key)


def _remove_from_proposal(
    db: DB, listing: Listing, photo_id: uuid.UUID, request: Request, now: datetime
) -> None:
    """J2: an upload under review goes at once. An accepted photo of a live listing stays
    public until a new accepted set replaces it; elsewhere it goes at once too."""
    row = start_proposal(db, listing, now)
    if photo_id not in row.photo_ids:
        raise ProblemError(404, "photo_not_found", "No such photo on this listing.")
    if listing.status == ListingStatus.live.value and len(row.photo_ids) <= 1:
        raise ProblemError(409, "photo_required", "A live listing must keep at least one photo.")
    removed: Photo | StagedPhoto | None = db.get(StagedPhoto, photo_id)
    if removed is None and listing.status != ListingStatus.live.value:
        removed = db.get(Photo, photo_id)
    if removed is not None:
        db.delete(removed)
    row.photo_ids = [kept for kept in row.photo_ids if kept != photo_id]
    after_change(db, listing, row, now, request.app.state.settings.gallery_review_settle_ms)
    db.commit()
    if removed is not None:
        request.app.state.file_store.delete_or_log(removed.s3_key)
