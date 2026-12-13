"""Committed public changes for the live feed (056 Demo F, ADR 015 "Public change feed").

Each accepted bid, first publication and close writes one `PublicEvent` in the same
transaction as the change, so a rolled-back or rejected change writes nothing. The payload
is built here field by field from public values only: no seller or bidder ID, plate, email,
reserve, document, preference text, internal URL or token. The internal outbox keeps
carrying the full events to the worker; this feed never relays an outbox payload.

Ordering. The row's position comes from the single `public_event_cursor` row, taken by the
transaction's last statement before COMMIT. A second writer waits on that row lock until the
first commits, then takes the next position, so positions become visible in commit order:
a reader that has seen position N has already been able to see every position below it.
"""

from __future__ import annotations

import json
import uuid
from datetime import datetime
from typing import Any

from sqlalchemy import text
from sqlalchemy.orm import Session

from listing.auction_rules import minimum_bid
from listing.gallery import cover_refs
from listing.live_match import match_facts
from listing.models import Bid, Listing, PublicEventType

_INSERT = text(
    """
    WITH next AS (
        UPDATE listing.public_event_cursor SET position = position + 1 WHERE id = 1
        RETURNING position
    )
    INSERT INTO listing.public_events
        (position, event_type, listing_id, source_id, payload, committed_at)
    SELECT next.position, :event_type, :listing_id, :source_id, CAST(:payload AS jsonb),
        :committed_at
    FROM next
    ON CONFLICT (event_type, source_id) DO NOTHING
    """
)


def _iso(value: datetime | None) -> str | None:
    return value.isoformat() if value else None


def record_public_event(
    db: Session,
    event_type: PublicEventType,
    listing_id: uuid.UUID,
    source_id: uuid.UUID,
    payload: dict[str, Any],
    committed_at: datetime,
) -> None:
    """Write the event as the transaction's last statement; the caller commits next.

    The pending ORM changes are flushed first, so the cursor row is locked only for the
    commit itself. A repeat of the same logical change (same type and source) adds nothing.
    """
    db.flush()
    db.execute(
        _INSERT,
        {
            "event_type": event_type.value,
            "listing_id": listing_id,
            "source_id": source_id,
            "payload": json.dumps(payload),
            "committed_at": committed_at,
        },
    )


def listing_live_payload(db: Session, listing: Listing) -> dict[str, Any]:
    """A first publication: what a banner and a watch need, and nothing else."""
    covers = cover_refs(db, [listing.id])[listing.id]
    cover = covers[0] if covers else None
    return {
        "revision": listing.check_attempt,
        "title": {"he": listing.title_he, "en": listing.title_en},
        "cover": {"id": str(cover.id), "url": cover.url} if cover else None,
        "opening_price": listing.starting_price,
        "ends_at": _iso(listing.ends_at),
        "match": match_facts(db, listing),
    }


def bid_accepted_payload(listing: Listing, bid: Bid, bidder_display_name: str) -> dict[str, Any]:
    """An accepted bid, with the public display name bid history already shows."""
    return {
        "bid_id": str(bid.id),
        "price": bid.amount,
        "minimum_bid": minimum_bid(listing.starting_price, listing.current_price),
        "bid_count": listing.bid_count,
        "ends_at": _iso(listing.ends_at),
        "accepted_at": _iso(bid.created_at),
        "bidder_display_name": bidder_display_name,
    }


def auction_closed_payload(listing: Listing) -> dict[str, Any]:
    """A close, with the same final price and outcome code the public listing shows."""
    return {
        "final_price": listing.final_price,
        "bid_count": listing.bid_count or 0,
        "ends_at": _iso(listing.ends_at),
        "outcome": listing.outcome,
    }
