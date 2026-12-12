"""Transactional outbox events and the public evidence changes worth announcing."""

from __future__ import annotations

import uuid
from collections.abc import Sequence
from datetime import datetime
from typing import Any

from sqlalchemy.orm import Session
from tb_common.request_id import get_request_id

from listing.models import Document, DocumentStatus, Listing, ListingStatus, Outbox


def add_event(db: Session, event_type: str, payload: dict[str, Any], now: datetime) -> uuid.UUID:
    """ADR 001: the event as an outbox row, in the caller's transaction."""
    event_id = uuid.uuid4()
    db.add(
        Outbox(
            id=event_id,
            event_type=event_type,
            payload={"event_id": str(event_id), **payload, "occurred_at": now.isoformat()},
            created_at=now,
        )
    )
    return event_id


def read_document_type(document: Document) -> str | None:
    return document.document_type if document.status == DocumentStatus.read else None


def announce_listing_change(
    db: Session,
    listing: Listing,
    now: datetime,
    *,
    document_before: str | None = None,
    document_after: str | None = None,
    evidence_changed: bool = False,
    badge_changes: Sequence[dict[str, str]] = (),
) -> None:
    """ME-6 to ME-8: announce visibility transitions and badge colours together."""
    if listing.status != ListingStatus.live:
        return
    added = [document_after] if document_before is None and document_after is not None else []
    removed = [document_before] if document_before is not None and document_after is None else []
    if added or removed or badge_changes or evidence_changed:
        add_event(
            db,
            "listing.changed",
            {
                "listing_id": str(listing.id),
                "documents_added": added,
                "documents_removed": removed,
                "badge_changes": list(badge_changes),
                **({"evidence_changed": True} if evidence_changed else {}),
                "request_id": get_request_id(),
            },
            now,
        )
