"""Private 051b ledger. The caller owns the transaction and holds the listing lock."""

from __future__ import annotations

import hmac
import re
from dataclasses import dataclass
from datetime import datetime
from uuid import UUID, uuid4

from sqlalchemy import text
from sqlalchemy.orm import Session
from tb_common.request_id import get_request_id

from listing.events import add_event
from listing.history_events import Event
from listing.registry_sources import normalize_vin
from listing.withdrawal import withdraw_citations


@dataclass(frozen=True)
class Evidence:
    source_id: UUID
    revision: UUID
    key: str
    event: Event
    category: str = "document"


@dataclass(frozen=True)
class Snapshot:
    revision: int
    events: tuple[Event, ...]


def vehicle_digest(vin: str | None, key: str) -> bytes | None:
    normalized = normalize_vin(vin)
    if not normalized or not re.fullmatch("[A-HJ-NPR-Z0-9]{17}", normalized):
        return None
    return hmac.digest(key.encode(), b"vehicle:v1:" + normalized.encode(), "sha256")


def lock_vehicle(db: Session, digest: bytes) -> UUID:
    db.execute(
        text("""
        INSERT INTO listing.history_vehicles (id, digest) VALUES (:id, :digest)
        ON CONFLICT (digest) DO NOTHING
    """),
        {"id": uuid4(), "digest": digest},
    )
    return db.execute(
        text("""
        SELECT id FROM listing.history_vehicles WHERE digest = :digest FOR UPDATE
    """),
        {"digest": digest},
    ).scalar_one()


def snapshot(db: Session, vehicle: UUID) -> Snapshot:
    # The vehicle row stays locked from identity resolution through publication.
    revision = db.execute(
        text("""
        SELECT revision FROM listing.history_vehicles WHERE id = :vehicle
    """),
        {"vehicle": vehicle},
    ).scalar_one()
    rows = db.execute(
        text("""
        SELECT occurred_on, kind, value, precision, incident_on FROM listing.history_events
        WHERE vehicle_id = :vehicle AND state = 'active'
        ORDER BY occurred_on, kind, value, precision, incident_on
    """),
        {"vehicle": vehicle},
    )
    return Snapshot(
        revision,
        tuple(
            Event(on, kind, int(value) if kind == "mileage" else value, precision, incident)
            for on, kind, value, precision, incident in rows
        ),
    )


def retain(db: Session, vehicle: UUID, listing: UUID, fact: Evidence, now: datetime) -> bool:
    """Return whether effective history changed. Never revive a retired source revision."""
    source = {"source": fact.source_id, "revision": fact.revision, "key": fact.key}
    if db.scalar(
        text("""
        SELECT id FROM listing.history_support
        WHERE source_id = :source AND source_revision = :revision AND fact_key = :key
    """),
        source,
    ):
        return False
    event = fact.event
    params = {
        "vehicle": vehicle,
        "kind": event.kind,
        "value": str(event.value),
        "on": event.on,
        "precision": event.precision,
        "incident": event.incident,
    }
    event_id = db.scalar(
        text("""
        SELECT id FROM listing.history_events WHERE vehicle_id = :vehicle
        AND kind = :kind AND value = :value AND occurred_on = :on
        AND precision = :precision AND state = 'active'
        AND incident_on IS NOT DISTINCT FROM :incident
    """),
        params,
    )
    created = event_id is None
    if created:
        event_id = uuid4()
        db.execute(
            text("""
            INSERT INTO listing.history_events
                (id, vehicle_id, kind, value, occurred_on, precision, incident_on, category,
                 rule_version, state, revision)
            VALUES (:id, :vehicle, :kind, :value, :on, :precision, :incident, :category,
                    1, 'active', 1)
        """),
            {**params, "id": event_id, "category": fact.category},
        )
    db.execute(
        text("""
        INSERT INTO listing.history_support
            (id, event_id, listing_id, source_id, source_revision, fact_key, ingested_at)
        VALUES (:id, :event, :listing, :source, :revision, :key, :now)
    """),
        {**source, "id": uuid4(), "event": event_id, "listing": listing, "now": now},
    )
    return created


def advance(db: Session, vehicle: UUID, now: datetime, *, publisher: UUID | None = None) -> int:
    """Advance once per batch. A correction also refreshes the originating listing."""
    revision = db.execute(
        text("""
        UPDATE listing.history_vehicles SET revision = revision + 1
        WHERE id = :vehicle RETURNING revision
    """),
        {"vehicle": vehicle},
    ).scalar_one()
    subscribers = db.execute(
        text("""
            SELECT h.listing_id, l.status FROM listing.history_listings h
            JOIN listing.listings l ON l.id = h.listing_id
            WHERE h.vehicle_id = :vehicle ORDER BY h.listing_id
        """),
        {"vehicle": vehicle},
    )
    for listing_id, status in subscribers:
        if publisher == listing_id:
            continue
        if publisher is None:
            withdraw_citations(db, listing_id)
            db.execute(
                text("""
                    UPDATE listing.badges SET colour = 'grey',
                        reasons = '[{"rule_id":"car.not_enough_shown","level":"colour",
                                     "params":{},"fact_ids":[]}]'
                    WHERE listing_id = :listing AND badge = 'car'
                    AND reasons @> '[{"params":{"source":"vehicle_history"}}]'
                """),
                {"listing": listing_id},
            )
        if status == "live":
            add_event(
                db,
                "listing.history_changed",
                {
                    "listing_id": str(listing_id),
                    "history_revision": revision,
                    "request_id": get_request_id(),
                },
                now,
            )
    return revision
