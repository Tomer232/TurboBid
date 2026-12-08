"""Listing photos (L-11): stored privately in S3, served through listing-service.

Photo changes on live listings queue a colour review (C-20).
"""

from __future__ import annotations

import uuid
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
from listing.listings import PUBLIC_STATUSES, announce_photo_change, owned_for_update
from listing.models import Listing, ListingStatus, Photo
from listing.schemas import PhotoOut
from listing.uploads import JPEG, MIB, PNG, read_upload

router = APIRouter(tags=["photos"])

MAX_PHOTOS = 8
MAX_PHOTO_BYTES = 5 * MIB
PHOTO_TYPES = (JPEG, PNG)
PHOTOS_PATH = "/listings/{listing_id}/photos"

# L-11.e: once submitted, a listing never has zero photos.
SUBMITTED_STATUSES = {ListingStatus.checking.value, ListingStatus.live.value}

PUBLIC_CACHE = "public, max-age=86400"
PRIVATE_CACHE = "private, no-store"


def _check_not_closed(listing: Listing) -> None:
    if listing.status == ListingStatus.closed.value:
        raise ProblemError(409, "listing_not_editable", "A closed listing cannot change.")


def _photo_out(photo: Photo) -> PhotoOut:
    return PhotoOut(
        id=photo.id,
        url=photo_url(photo.listing_id, photo.id),
        content_type=photo.content_type,
        size_bytes=photo.size_bytes,
        created_at=photo.created_at,
    )


@router.post(
    PHOTOS_PATH,
    status_code=201,
    response_model=PhotoOut,
    responses=errors(
        (401, "not_authenticated"),
        (403, "not_owner"),
        (404, "listing_not_found"),
        (409, "too_many_photos"),
        (409, "listing_not_editable"),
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
) -> PhotoOut:
    """L-11.a: added after the photos already there, so upload order is display order."""
    listing = owned_for_update(db, listing_id, user)
    _check_not_closed(listing)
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
    return _photo_out(photo)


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
        raise ProblemError(404, "photo_not_found", "No such photo.")
    photo, listing = row
    is_public = listing.status in PUBLIC_STATUSES
    if not is_public and (viewer is None or viewer.id != listing.seller_id):
        raise ProblemError(404, "photo_not_found", "No such photo.")

    # The bytes behind a photo id never change, so the id is a strong ETag.
    headers = {
        "ETag": f'"{photo.id}"',
        "Cache-Control": PUBLIC_CACHE if is_public else PRIVATE_CACHE,
    }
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
