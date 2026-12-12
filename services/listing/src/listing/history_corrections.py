"""051b AC-14. Internal correction by reference only. Never accept a proposed event value."""

from dataclasses import dataclass
from datetime import datetime
from uuid import UUID

from sqlalchemy import text
from sqlalchemy.orm import Session

from listing.history_store import advance, lock_vehicle, vehicle_digest
from listing.models import Listing
from listing.settings import Settings


class InvalidCorrection(ValueError):
    """No unique current, independently supported correction for this target."""


@dataclass(frozen=True)
class Correction:
    listing_id: UUID
    event_id: UUID
    expected_revision: int
    source_id: UUID
    corrected_revision: UUID


def _validated_change(db: Session, vehicle: UUID, request: Correction) -> tuple[UUID, UUID, str]:
    # Only an accepted re-read of the original upload, with a distinct supporting
    # upload or registry reading. The target is never inferred from a plate or date alone.
    changes = db.execute(
        text("""
        SELECT DISTINCT revised.id, proof.id, revised_event.kind, original.kind
        FROM listing.history_events original
        JOIN listing.history_support prior ON prior.event_id = original.id
        JOIN listing.history_support revised ON revised.source_id = prior.source_id
            AND revised.fact_key = prior.fact_key AND revised.listing_id = prior.listing_id
        JOIN listing.documents d ON d.id = revised.source_id AND d.listing_id = revised.listing_id
            AND d.reading_revision = revised.source_revision
        JOIN listing.history_events revised_event ON revised_event.id = revised.event_id
        JOIN listing.history_support proof ON proof.event_id = revised_event.id
            AND proof.source_id <> revised.source_id
        LEFT JOIN listing.documents other ON other.id = proof.source_id
        WHERE original.vehicle_id = :vehicle AND original.id = :target
          AND original.state = 'active' AND original.revision = :expected
          AND prior.source_id = :source AND prior.listing_id = :listing
          AND NOT EXISTS (
              SELECT 1 FROM listing.history_support ambiguous
              WHERE ambiguous.event_id = original.id AND ambiguous.source_id = prior.source_id
                AND ambiguous.fact_key <> prior.fact_key)
          AND revised.source_revision = :revision AND revised.event_id <> original.id
          AND revised_event.vehicle_id = original.vehicle_id AND revised_event.state = 'active'
          AND revised_event.occurred_on = original.occurred_on
          AND revised_event.precision = original.precision
          AND revised_event.incident_on IS NOT DISTINCT FROM original.incident_on
          AND d.status = 'read' AND d.check_status = 'done' AND d.licence_block IS NULL
          AND ((other.sha256 <> d.sha256 AND other.status = 'read'
                AND other.check_status = 'done' AND other.licence_block IS NULL
                AND (other.reading_revision IS NULL
                     OR other.reading_revision = proof.source_revision))
            OR EXISTS (
              SELECT 1 FROM listing.facts f WHERE f.id = proof.source_id
              AND f.source = 'registry' AND f.status = 'verified'))
          AND NOT EXISTS (SELECT 1 FROM listing.history_corrections c
                          WHERE c.support_id IN (prior.id, revised.id, proof.id))
    """),
        {
            "vehicle": vehicle,
            "target": request.event_id,
            "expected": request.expected_revision,
            "source": request.source_id,
            "listing": request.listing_id,
            "revision": request.corrected_revision,
        },
    ).all()
    if len({row[0] for row in changes}) != 1:
        raise InvalidCorrection("A unique independently corroborated revision is required")
    revised, proof, kind, previous = changes[0]
    if kind != previous and {kind, previous} != {"repair", "service"}:
        raise InvalidCorrection("Unrelated event")
    return revised, proof, "superseded" if kind == previous else "invalidated"


def correct_history(db: Session, request: Correction, now: datetime) -> int:
    """Lock in publication order. Keep every original value and unaffected source."""
    settings: Settings | None = db.info.get("settings")
    if not settings or settings.history_origin != "genuine" or not settings.history_key_v1:
        raise InvalidCorrection("Unknown origin")
    listing = db.get(Listing, request.listing_id, with_for_update=True, populate_existing=True)
    if not listing:
        raise InvalidCorrection("Unknown origin")
    digest = vehicle_digest(listing.car.get("vin"), settings.history_key_v1)
    if not digest:
        raise InvalidCorrection("No verified vehicle")
    vehicle = lock_vehicle(db, digest)
    if not db.scalar(
        text("""
        SELECT 1 FROM listing.history_listings WHERE listing_id=:listing
        AND origin='genuine' AND vehicle_id=:vehicle
    """),
        {"listing": listing.id, "vehicle": vehicle},
    ):
        raise InvalidCorrection("Unmatched source listing")
    revised, proof, reason = _validated_change(db, vehicle, request)
    _record_correction(db, request, now, revised, proof, reason)
    return advance(db, vehicle, now)


def _record_correction(
    db: Session, request: Correction, now: datetime, revised: UUID, proof: UUID, reason: str
) -> None:
    # Repeated reads of the same upload are not independent support.
    params = {
        "event": request.event_id,
        "source": request.source_id,
        "expected": request.expected_revision,
        "reason": reason,
        "corrected": revised,
        "replacement": revised if reason == "superseded" else None,
        "validation": proof,
        "now": now,
    }
    db.execute(
        text("""
        INSERT INTO listing.history_corrections
            (support_id, expected_revision, reason, corrected_id, replacement_id,
             validation_id, corrected_at)
        SELECT s.id, :expected, :reason, :corrected, :replacement, :validation, :now
        FROM listing.history_support s
        WHERE s.event_id=:event AND s.source_id=:source
          AND NOT EXISTS (SELECT 1 FROM listing.history_corrections c WHERE c.support_id=s.id)
    """),
        params,
    )
    db.execute(
        text("""
        UPDATE listing.history_events SET revision = revision + 1,
            state = CASE WHEN EXISTS (
                SELECT 1 FROM listing.history_support s
                LEFT JOIN listing.history_corrections c ON c.support_id = s.id
                WHERE s.event_id=:event AND c.support_id IS NULL
            ) THEN 'active' ELSE :reason END
        WHERE id=:event
    """),
        params,
    )
