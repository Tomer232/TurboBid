"""Evaluate (spec 006a E-1, E-2, spec 019 ME-1): run the badge rules on a listing and store
the result.

This module loads what the rules need and writes what they return; every decision is in
`badge_rules`. No model call.
"""

from __future__ import annotations

import uuid
from collections.abc import Sequence
from datetime import date, datetime

from fastapi import APIRouter
from sqlalchemy import delete, select
from sqlalchemy.orm import Session
from tb_common.errors import ProblemError
from tb_common.openapi import errors

from listing import badge_rules
from listing.auth import DB
from listing.check_attempts import CheckAttempt, require_current_attempt
from listing.clock import Clock
from listing.listing_card import CardInputs, render_card
from listing.listings import load_for_update
from listing.model_stats import model_ref
from listing.models import (
    Badge,
    Document,
    DocumentStatus,
    Fact,
    History,
    LicensedGarage,
    Listing,
    ListingStatus,
    ModelSpec,
    ReadMethod,
)
from listing.schemas import (
    BlockedOut,
    CoverageOut,
    EvaluateOut,
    LicenceMismatchOut,
    ReasonOut,
    SellerBadgeOut,
)
from listing.trust_rank import rank_key

internal_router = APIRouter(tags=["internal"])

NOT_EVALUABLE = {ListingStatus.draft.value, ListingStatus.closed.value}


def _rule_fact(fact: Fact) -> badge_rules.Fact:
    return badge_rules.Fact(
        id=str(fact.id),
        source=fact.source,
        name=fact.name,
        value=fact.value,
        status=fact.status,
        as_of=fact.as_of,
        document_id=str(fact.document_id) if fact.document_id else None,
    )


def _rule_document(document: Document) -> badge_rules.Document:
    return badge_rules.Document(
        id=str(document.id),
        document_type=document.document_type,
        issue_date=document.issue_date,
        issue_date_found=bool(document.issue_date_found),
        uploaded_at=document.created_at,
        read_method=document.read_method or ReadMethod.text.value,
    )


def _read_documents(db: Session, listing_id: uuid.UUID) -> list[Document]:
    return list(
        db.scalars(
            select(Document).where(
                Document.listing_id == listing_id, Document.status == DocumentStatus.read.value
            )
        )
    )


def _history(db: Session, plate: str) -> tuple[badge_rules.HistoryRow, ...]:
    rows = db.scalars(
        select(History).where(
            History.plate == plate, History.field.in_(["last_test_km", "last_test_date"])
        )
    )
    return tuple(badge_rules.HistoryRow(r.field, r.old_value, r.seen_until) for r in rows)


def _licensed_stations(db: Session, facts: Sequence[Fact]) -> frozenset[str]:
    """The inspection stations named in the facts that are on the ministry list (G-12)."""
    numbers = {
        badge_rules.station_number(fact.value)
        for fact in facts
        if fact.name == "station_licence_number"
    } - {None}
    if not numbers:
        return frozenset()
    found = db.scalars(
        select(LicensedGarage.licence_number).where(
            LicensedGarage.licence_number.in_([int(n) for n in numbers])
        )
    )
    return frozenset(str(number) for number in found)


def _licence_block(
    listing: Listing, facts: Sequence[Fact], documents: Sequence[Document]
) -> list[badge_rules.FieldMismatch]:
    """E-2 / C-2: the first read licence whose verified plate or VIN differs."""
    for document in documents:
        if document.document_type != "vehicle_licence":
            continue
        licence = {
            f.name: f.value
            for f in facts
            if f.document_id == document.id and f.status == "verified"
        }
        mismatches = badge_rules.licence_mismatches(licence, listing.plate, listing.car.get("vin"))
        if mismatches:
            return mismatches
    return []


def _mileage_evidence_missing(facts: Sequence[Fact], documents: Sequence[Document]) -> bool:
    """Spec 019 ME-1: a never-tested car, as stored at submit (ME-4), with no verified odometer
    reading from any read document. Unreadable and other-car documents are not read."""
    never_tested = any(
        f.source == "registry" and f.name == "never_tested" and f.value is True for f in facts
    )
    read_ids = {document.id for document in documents}
    has_reading = any(
        f.name == "odometer" and f.status == "verified" and f.document_id in read_ids for f in facts
    )
    return never_tested and not has_reading


def _block(
    listing: Listing, facts: Sequence[Fact], documents: Sequence[Document]
) -> BlockedOut | None:
    """What stops a `checking` listing from going live; the licence first (spec 019 ME-2)."""
    mismatches = _licence_block(listing, facts, documents)
    if mismatches:
        fields = [
            LicenceMismatchOut(name=m.name, registry=str(m.registry), licence=str(m.licence))
            for m in mismatches
        ]
        return BlockedOut(code="licence_mismatch", fields=fields)
    if _mileage_evidence_missing(facts, documents):
        return BlockedOut(code="mileage_evidence_missing", fields=[])
    return None


def store_badges(
    db: Session, listing_id: uuid.UUID, badges: Sequence[badge_rules.BadgeResult], now: datetime
) -> None:
    """B-5 / C-9: a badge without a reason is refused here, and again by the database."""
    for badge in badges:
        if not badge.reasons:
            raise ValueError(f"the {badge.badge} badge has no reason")
    db.execute(delete(Badge).where(Badge.listing_id == listing_id))
    for badge in badges:
        db.add(
            Badge(
                listing_id=listing_id,
                badge=badge.badge,
                colour=badge.colour,
                reasons=[
                    {"rule_id": r.rule_id, "params": r.params, "fact_ids": list(r.fact_ids)}
                    for r in badge.reasons
                ],
                coverage={
                    "present": badge.coverage.present,
                    "possible": badge.coverage.possible,
                    "missing": list(badge.coverage.missing),
                },
                nudges=list(badge.nudges),
                evaluated_at=now,
            )
        )


def _seats(db: Session, car: dict) -> int | None:
    """Seat count is not on the car card; the spec sheet keeps it among its other columns."""
    key = (
        car.get("make_code"),
        car.get("model_code"),
        car.get("year"),
        car.get("model_type") or "",
    )
    if None in key[:3]:
        return None
    spec = db.get(ModelSpec, key)
    seats = (spec.extra or {}).get("mispar_moshavim") if spec else None
    return badge_rules.as_int(seats)


def badge_out(badge: badge_rules.BadgeResult) -> SellerBadgeOut:
    return SellerBadgeOut(
        badge=badge.badge,
        colour=badge.colour,
        reasons=[
            ReasonOut(rule_id=r.rule_id, params=r.params, fact_ids=list(r.fact_ids))
            for r in badge.reasons
        ],
        coverage=CoverageOut(
            present=badge.coverage.present,
            possible=badge.coverage.possible,
            missing=list(badge.coverage.missing),
        ),
        nudges=list(badge.nudges),
    )


def _newest_document_date(documents: Sequence[Document]) -> date | None:
    return max((d.issue_date for d in documents), default=None)


@internal_router.post(
    "/listings/{listing_id}/evaluate",
    response_model=EvaluateOut,
    responses=errors(
        (404, "listing_not_found"), (409, "listing_not_evaluable"), (409, "stale_check")
    ),
)
def evaluate_listing(
    listing_id: uuid.UUID, db: DB, clock: Clock, check_attempt: CheckAttempt = None
) -> EvaluateOut:
    """E-1: badges, rank_key and mileage_label in one transaction; the card text back.
    Safe to repeat: the same facts and date give the same result (NF-6). Spec 017 CA-3: a
    check's evaluate is refused once the listing has left that check."""
    listing = load_for_update(db, listing_id)
    require_current_attempt(listing, check_attempt)
    if listing.status in NOT_EVALUABLE:
        raise ProblemError(
            409, "listing_not_evaluable", f"A listing in {listing.status} is not evaluated."
        )
    now = clock()
    facts = list(db.scalars(select(Fact).where(Fact.listing_id == listing.id)))
    documents = _read_documents(db, listing.id)
    if listing.status == ListingStatus.checking.value:
        blocked = _block(listing, facts, documents)
        if blocked is not None:
            db.rollback()
            return EvaluateOut(blocked=blocked)

    result = badge_rules.evaluate(
        badge_rules.RuleInputs(
            facts=tuple(_rule_fact(f) for f in facts),
            documents=tuple(_rule_document(d) for d in documents),
            history=_history(db, listing.plate),
            licensed_stations=_licensed_stations(db, facts),
            today=now.date(),
        )
    )
    store_badges(db, listing.id, result.badges, now)
    listing.rank_key = rank_key(result.badges, _newest_document_date(documents))
    listing.mileage_label = result.mileage_label
    card_text = render_card(
        CardInputs(
            car=listing.car,
            seats=_seats(db, listing.car),
            mileage=listing.mileage,
            mileage_label=result.mileage_label,
            price=listing.current_price or listing.starting_price,
            badges=result.badges,
        )
    )
    db.commit()
    return EvaluateOut(
        blocked=None,
        badges=[badge_out(b) for b in result.badges],
        card_text=card_text,
        model=model_ref(listing.car),
    )
