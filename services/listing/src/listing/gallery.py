"""The `photos` field of listing responses (L-11.c): every photo, or the cover only."""

from __future__ import annotations

import uuid

from sqlalchemy import select
from sqlalchemy.orm import Session

from listing import API_PREFIX
from listing.models import Photo
from listing.schemas import PhotoRef


def photo_url(listing_id: uuid.UUID, photo_id: uuid.UUID) -> str:
    return f"{API_PREFIX}/listings/{listing_id}/photos/{photo_id}"


def _ref(photo: Photo) -> PhotoRef:
    return PhotoRef(id=photo.id, url=photo_url(photo.listing_id, photo.id))


def photo_refs(db: Session, listing_id: uuid.UUID) -> list[PhotoRef]:
    """Every photo of one listing, in upload order."""
    photos = db.scalars(
        select(Photo).where(Photo.listing_id == listing_id).order_by(Photo.position)
    )
    return [_ref(photo) for photo in photos]


def cover_refs(db: Session, listing_ids: list[uuid.UUID]) -> dict[uuid.UUID, list[PhotoRef]]:
    """The cover of each listing, in one query; a listing without photos maps to []."""
    covers = db.scalars(
        select(Photo)
        .where(Photo.listing_id.in_(listing_ids))
        .order_by(Photo.listing_id, Photo.position)
        .distinct(Photo.listing_id)
    )
    found = {photo.listing_id: [_ref(photo)] for photo in covers}
    return {listing_id: found.get(listing_id, []) for listing_id in listing_ids}
