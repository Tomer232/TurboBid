"""051b publication boundary. Use under the listing lock, before committing the evaluation."""

from __future__ import annotations

from dataclasses import dataclass, replace
from datetime import datetime
from uuid import UUID

from sqlalchemy import select, text
from sqlalchemy.exc import SQLAlchemyError
from sqlalchemy.orm import Session
from tb_common.errors import ProblemError

from listing import badge_rules, history_store
from listing.colour_checks import current_check, load_colour_evidence, photo_disagrees
from listing.disclosure import DisclosureEvaluation, evaluate_disclosure, evaluation_date
from listing.facts import submission_licence_block
from listing.history_events import Event
from listing.history_sources import validated_sources
from listing.history_store import Evidence, lock_vehicle, retain, vehicle_digest
from listing.listing_evidence import read_documents, with_registry_history
from listing.models import Document, Fact, Listing, ListingColourReview, ListingStatus
from listing.settings import Settings


@dataclass(frozen=True)
class HistoryEvaluation:
    revision: int | None
    disclosure: DisclosureEvaluation
    earlier: tuple[Event, ...]


def _identity(
    db: Session, listing: Listing, inputs: badge_rules.RuleInputs, settings: Settings | None
) -> tuple[UUID, str] | None:
    if not settings or settings.history_origin != "genuine" or not settings.history_key_v1:
        return None
    if listing.status not in (ListingStatus.checking, ListingStatus.live):
        return None
    vin = badge_rules.Evidence(inputs).value("vin")
    if not isinstance(vin, str) or badge_rules.normalize_vin(vin) != badge_rules.normalize_vin(
        listing.car.get("vin")
    ):
        return None
    digest = vehicle_digest(vin, settings.history_key_v1)
    if digest is None or submission_licence_block(db, listing.id):
        return None
    origin = db.scalar(
        text("""
        SELECT origin FROM listing.history_listings WHERE listing_id = :listing
    """),
        {"listing": listing.id},
    )
    if origin != "genuine":
        return None
    return lock_vehicle(db, digest), badge_rules.normalize_vin(vin)


def _publish(
    db: Session,
    vehicle: UUID,
    listing: Listing,
    sources: tuple[Evidence, ...],
    now: datetime,
    accepted_document: UUID | None,
) -> None:
    changed = False
    for source in sources:
        if listing.status == ListingStatus.live and source.source_id != accepted_document:
            continue
        if retain(db, vehicle, listing.id, source, now):
            changed = True
    if changed:
        history_store.advance(db, vehicle, now, publisher=listing.id)


def evaluate_history(
    db: Session,
    listing: Listing,
    now: datetime,
    *,
    first_publication: bool = False,
    accepted_document: UUID | None = None,
) -> HistoryEvaluation:
    """Reload the current source revisions. Neither replays nor nightly checks import history."""
    documents = read_documents(db, listing.id)
    facts = list(db.scalars(select(Fact).where(Fact.listing_id == listing.id)))
    colour, inputs = load_colour_evidence(
        db, listing.id, evaluation_date(now), documents=documents, facts=facts
    )
    check = current_check(colour, db.get(ListingColourReview, listing.id))
    inputs = with_registry_history(db, listing.plate, inputs)
    inputs = replace(inputs, photo_colour_mismatch=photo_disagrees(check))
    return evaluate_snapshot(
        db,
        listing,
        now,
        inputs,
        documents,
        facts,
        first_publication=first_publication,
        accepted_document=accepted_document,
    )


def evaluate_snapshot(
    db: Session,
    listing: Listing,
    now: datetime,
    inputs: badge_rules.RuleInputs,
    documents: list[Document],
    facts: list[Fact],
    *,
    first_publication: bool,
    accepted_document: UUID | None,
) -> HistoryEvaluation:
    """Use the same locked facts, document revisions and calendar day as the public pair."""
    try:
        identity = _identity(db, listing, inputs, db.info.get("settings"))
        if identity is None:
            return HistoryEvaluation(None, evaluate_disclosure(inputs), ())
        vehicle, vin = identity
        sources = tuple(validated_sources(documents, facts, inputs, vin))
        if (listing.status == ListingStatus.checking and first_publication) or (
            listing.status == ListingStatus.live and accepted_document is not None
        ):
            _publish(db, vehicle, listing, sources, now, accepted_document)
        snapshot = history_store.snapshot(db, vehicle)
        if first_publication or listing.status == ListingStatus.live:
            db.execute(
                text("""
                UPDATE listing.history_listings SET vehicle_id = :vehicle,
                    evaluated_revision = :revision WHERE listing_id = :listing
                    AND (vehicle_id IS DISTINCT FROM :vehicle
                         OR evaluated_revision IS DISTINCT FROM :revision)
            """),
                {"vehicle": vehicle, "revision": snapshot.revision, "listing": listing.id},
            )
    except SQLAlchemyError as exc:
        raise ProblemError(
            503, "history_unavailable", "Vehicle history is unavailable. Retry."
        ) from exc
    local = {source.event for source in sources}
    earlier = tuple(event for event in snapshot.events if event not in local)
    return HistoryEvaluation(
        snapshot.revision, evaluate_disclosure(inputs, history=earlier), earlier
    )


def check_history(
    db: Session,
    listing: Listing,
    now: datetime,
    *,
    first_publication: bool = False,
    accepted_document: UUID | None = None,
) -> None:
    """Keep legacy public badges during the staged rollout. 051d stores the shared result."""
    settings = db.info.get("settings")
    if settings and settings.history_origin == "genuine":
        evaluate_history(
            db,
            listing,
            now,
            first_publication=first_publication,
            accepted_document=accepted_document,
        )
