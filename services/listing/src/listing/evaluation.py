"""Evaluate (spec 006a E-1, E-2): run the badge rules on a listing and store the result.

Only a licence that contradicts the registry stops a listing. A mileage nobody verified does
not: it lowers the History badge instead (spec 022 MU-1).

This module loads what the rules need and writes what they return; every decision is in
`badge_rules`. An explicit evidence refresh may read exterior photos before evaluation.
"""

from __future__ import annotations

import uuid
from collections.abc import Sequence
from dataclasses import replace
from datetime import date, datetime

from fastapi import APIRouter, Request
from sqlalchemy import delete, func, select
from sqlalchemy.orm import Session
from tb_common.errors import ProblemError
from tb_common.openapi import errors

from listing import badge_rules
from listing.auth import DB
from listing.check_attempts import CheckAttempt, require_current_attempt
from listing.clock import Clock
from listing.colour_checks import (
    current_check,
    listing_photos,
    load_colour_evidence,
    photo_disagrees,
    refresh_review,
)
from listing.events import announce_listing_change
from listing.listing_card import CardInputs, render_card
from listing.listing_evidence import badge_colours, read_documents
from listing.listings import load_for_update
from listing.model_stats import model_ref
from listing.models import (
    Badge,
    Document,
    Fact,
    History,
    LicensedGarage,
    Listing,
    ListingColourReview,
    ListingStatus,
)
from listing.registry import car_seat_count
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


def _block(
    listing: Listing, facts: Sequence[Fact], documents: Sequence[Document]
) -> BlockedOut | None:
    """What stops a `checking` listing from going live: a contradicting licence (C-2)."""
    mismatches = _licence_block(listing, facts, documents)
    if mismatches:
        fields = [
            LicenceMismatchOut(name=m.name, registry=str(m.registry), licence=str(m.licence))
            for m in mismatches
        ]
        return BlockedOut(code="licence_mismatch", fields=fields)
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


def _check_evaluable(listing: Listing, check_attempt: int | None) -> None:
    require_current_attempt(listing, check_attempt)
    if listing.status in NOT_EVALUABLE:
        raise ProblemError(
            409, "listing_not_evaluable", f"A listing in {listing.status} is not evaluated."
        )


def _prepare_colour_review(
    listing_id: uuid.UUID, db: Session, check_attempt: int | None, request: Request, now: datetime
) -> None:
    # Serialize vision attempts without locking the auction row while waiting on Bedrock.
    db.execute(select(func.pg_advisory_xact_lock(func.hashtext(f"colour-review:{listing_id}"))))
    listing = db.get(Listing, listing_id)
    if listing is None:
        raise ProblemError(404, "listing_not_found", "No such listing.")
    _check_evaluable(listing, check_attempt)
    facts = list(db.scalars(select(Fact).where(Fact.listing_id == listing_id)))
    documents = read_documents(db, listing_id)
    cached = db.get(ListingColourReview, listing_id)
    if listing.status == ListingStatus.checking.value and _block(listing, facts, documents):
        return
    photos = listing_photos(db, listing_id)
    evidence, _ = load_colour_evidence(
        db,
        listing_id,
        now.date(),
        facts=facts,
        documents=documents,
        photo_ids=(photo.id for photo in photos),
    )
    state = request.app.state
    refresh_review(
        db, listing_id, photos, evidence, cached, state.agent_client, state.file_store.bucket, now
    )


@internal_router.post(
    "/listings/{listing_id}/evaluate",
    response_model=EvaluateOut,
    responses=errors(
        (404, "listing_not_found"), (409, "listing_not_evaluable"), (409, "stale_check")
    ),
)
def evaluate_listing(
    listing_id: uuid.UUID,
    db: DB,
    clock: Clock,
    request: Request,
    check_attempt: CheckAttempt = None,
    review_colour: bool = False,
) -> EvaluateOut:
    """E-1: badges, rank_key and mileage_label in one transaction; the card text back.
    Safe to repeat: the same facts and date give the same result (NF-6). Spec 017 CA-3: a
    check's evaluate is refused once the listing has left that check."""
    now = clock()
    if review_colour:
        _prepare_colour_review(listing_id, db, check_attempt, request, now)
    listing = load_for_update(db, listing_id)
    _check_evaluable(listing, check_attempt)
    if review_colour:
        # Autoflush is off. Make a newly created review visible to the following lookup.
        db.flush()
    result = evaluate_in_transaction(db, listing, now)
    if result.blocked is not None:
        db.rollback()
    else:
        db.commit()
    return result


def _changed_badge_colours(
    db: Session, listing_id: uuid.UUID, results: Sequence[badge_rules.BadgeResult]
) -> list[dict[str, str]]:
    previous = {b.badge: b.colour for b in badge_colours(db, [listing_id]).get(listing_id, [])}
    return [
        {"badge": b.badge, "from": previous[b.badge], "to": b.colour}
        for b in results
        if b.badge in previous and previous[b.badge] != b.colour
    ]


def evaluate_in_transaction(
    db: Session,
    listing: Listing,
    now: datetime,
    *,
    document_before: str | None = None,
    document_after: str | None = None,
) -> EvaluateOut:
    """Evaluate the current evidence while the caller holds the listing lock."""
    facts = list(db.scalars(select(Fact).where(Fact.listing_id == listing.id)))
    documents = read_documents(db, listing.id)
    if listing.status == ListingStatus.checking.value:
        blocked = _block(listing, facts, documents)
        if blocked is not None:
            return EvaluateOut(blocked=blocked)

    evidence, inputs = load_colour_evidence(
        db, listing.id, now.date(), facts=facts, documents=documents
    )
    check = current_check(evidence, db.get(ListingColourReview, listing.id))
    result = badge_rules.evaluate(
        replace(
            inputs,
            history=_history(db, listing.plate),
            licensed_stations=_licensed_stations(db, facts),
            photo_colour_mismatch=photo_disagrees(check),
        )
    )
    if listing.status == ListingStatus.live:
        announce_listing_change(
            db,
            listing,
            now,
            document_before=document_before,
            document_after=document_after,
            badge_changes=_changed_badge_colours(db, listing.id, result.badges),
        )
    store_badges(db, listing.id, result.badges, now)
    listing.rank_key = rank_key(result.badges, _newest_document_date(documents))
    listing.mileage_label = result.mileage_label
    card_text = render_card(
        CardInputs(
            car=listing.car,
            seats=car_seat_count(db, listing.car),
            mileage=listing.mileage,
            mileage_label=result.mileage_label,
            price=listing.current_price or listing.starting_price,
            badges=result.badges,
        )
    )
    return EvaluateOut(
        blocked=None,
        badges=[badge_out(b) for b in result.badges],
        card_text=card_text,
        model=model_ref(listing.car),
    )
