"""Evaluate (spec 006a E-1, E-2): run the badge rules on a listing and store the result.

A licence that contradicts the registry or has no verified identity stops a submission (041).
A mileage nobody verified lowers the Seller badge instead (spec 022 MU-1, spec 037b).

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

from listing import badge_actions, badge_rules, publication
from listing.auth import DB
from listing.badge_action_store import seller_answers, sync_actions
from listing.check_attempts import CheckAttempt, require_current_attempt
from listing.clock import Clock
from listing.colour_checks import (
    current_check,
    listing_photos,
    load_colour_evidence,
    photo_disagrees,
    refresh_review,
)
from listing.disclosure import evaluation_date
from listing.disclosure_rules import finding
from listing.events import announce_listing_change
from listing.facts import submission_licence_block
from listing.gallery_gate import colour_waits_for_gallery, gallery_paint
from listing.listing_card import CardInputs, render_card
from listing.listing_evidence import (
    badge_colours,
    badge_out,
    read_documents,
    with_registry_history,
)
from listing.listings import load_for_update
from listing.model_stats import model_ref
from listing.models import (
    CAR_DOCUMENT_TYPES,
    Badge,
    Document,
    Fact,
    Listing,
    ListingColourReview,
    ListingStatus,
)
from listing.presentation_disclosure import with_simulated_seller
from listing.registry import car_seat_count
from listing.schemas import BlockedOut, EvaluateOut, SellerBadgeOut
from listing.trust_rank import rank_key
from listing.vehicle_history import check_history, evaluate_snapshot

internal_router = APIRouter(tags=["internal"])

NOT_EVALUABLE = {ListingStatus.draft.value, ListingStatus.closed.value}
# Spec 051c: the seller resolves a contradiction before publication; the actions it
# produced are kept although the listing does not go live.
SELLER_REVIEW = "seller_review_required"


def store_badges(
    db: Session, listing_id: uuid.UUID, badges: Sequence[badge_rules.BadgeResult], now: datetime
) -> None:
    """B-5 / C-9: a badge without a reason is refused here, and again by the database."""
    for badge in badges:
        if not any(reason.level == "colour" for reason in badge.reasons):
            raise ValueError(f"the {badge.badge} badge has no colour reason")
    db.execute(delete(Badge).where(Badge.listing_id == listing_id))
    for badge in badges:
        db.add(
            Badge(
                listing_id=listing_id,
                badge=badge.badge,
                colour=badge.colour,
                reasons=[
                    {
                        "rule_id": r.rule_id,
                        "level": r.level,
                        "params": r.params,
                        "fact_ids": list(r.fact_ids),
                    }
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
    if listing.status == ListingStatus.checking.value and submission_licence_block(db, listing_id):
        return
    photos = listing_photos(db, listing_id)
    evidence, _ = load_colour_evidence(
        db,
        listing_id,
        now.date(),
        photo_ids=(photo.id for photo in photos),
    )
    if colour_waits_for_gallery(db, listing, request.app.state.settings, evidence.key(), now):
        return  # 056 J2: its paint arrives with the gallery review, which then announces it
    cached = db.get(ListingColourReview, listing_id)
    state = request.app.state
    refresh_review(
        db,
        listing_id,
        photos,
        evidence,
        cached,
        state.agent_client,
        state.file_store.bucket,
        now,
        reusable=gallery_paint(db, listing_id, evidence.key()),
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
    review = request.app.state.settings.seller_review_before_publish
    result = evaluate_in_transaction(db, listing, now, review_before_publish=review)
    if result.blocked is not None and result.blocked.code != SELLER_REVIEW:
        db.rollback()
    else:
        db.commit()
    return result


def _changed_badge_colours(
    previous: dict[str, str], results: Sequence[SellerBadgeOut]
) -> list[dict[str, str]]:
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
    review_before_publish: bool = False,
    accepted_document: uuid.UUID | None = None,
    first_publication: bool = False,
    migration: bool = False,
    mileage_changed: bool = False,
) -> EvaluateOut:
    """Evaluate the current evidence while the caller holds the listing lock. With
    `review_before_publish`, a checking listing with an unacknowledged contradiction stops
    for the seller's review (051c)."""
    if listing.status == ListingStatus.checking.value:
        blocked = submission_licence_block(db, listing.id)
        if blocked is not None:
            return EvaluateOut(blocked=blocked)

    mode = publication.mode(db)
    if mode == "legacy":
        check_history(db, listing, now, accepted_document=accepted_document)
    documents = read_documents(db, listing.id)
    facts = list(db.scalars(select(Fact).where(Fact.listing_id == listing.id).order_by(Fact.id)))
    day = now.date() if mode == "legacy" else evaluation_date(now)
    evidence, inputs = load_colour_evidence(db, listing.id, day, documents=documents, facts=facts)
    check = current_check(evidence, db.get(ListingColourReview, listing.id))
    inputs = replace(
        with_registry_history(db, listing.plate, inputs),
        photo_colour_mismatch=photo_disagrees(check),
    )
    result = badge_rules.evaluate(inputs)
    current = replace(inputs, today=evaluation_date(now))
    actions = badge_actions.actions_for(current)
    answers = seller_answers(
        db, listing.id, current_gaps={a.gap_key for a in actions if a.kind == "service_gap"}
    )
    current = replace(current, facts=current.facts + answers.facts)
    if (
        (review_before_publish or mode == "live" or any(a.item == "mileage" for a in actions))
        and listing.status == ListingStatus.checking.value
        and badge_actions.unacknowledged_conflicts(actions, answers.acknowledged)
    ):
        sync_actions(db, listing, actions, now)
        return EvaluateOut(blocked=BlockedOut(code=SELLER_REVIEW, fields=[]))

    previous = {}
    if listing.status == ListingStatus.live and not migration:
        previous = {b.badge: b.colour for b in badge_colours(db, [listing.id]).get(listing.id, [])}
    revision = None
    badges = [badge_out(b) for b in result.badges]
    changed, notify = True, False
    if mode != "legacy":
        history = evaluate_snapshot(
            db,
            listing,
            now,
            current,
            documents,
            facts,
            first_publication=first_publication,
            accepted_document=accepted_document,
        )
        history = with_simulated_seller(db, listing, history)
        if any(a.kind == "seller_conflict" and a.item == "mileage" for a in actions):
            # 051c also checks the entered reading against the accepted photo.
            seller = history.disclosure.seller
            conflict = finding("seller.mileage_contradicts_odometer")
            seller = replace(
                seller,
                colour="red",
                headline_code=conflict.rule_id,
                reasons=(conflict, *seller.reasons),
            )
            history = replace(history, disclosure=replace(history.disclosure, seller=seller))
        pair, number, changed, notify = publication.publish(
            db, listing, history, current, documents, result, now, migration=migration
        )
        if mode == "live":
            badges, revision = pair, number
    if changed:
        sync_actions(db, listing, actions, now, advance=mode == "legacy")
    if listing.status == ListingStatus.live and not migration and changed:
        changes = _changed_badge_colours(previous, badges)
        if mode == "live":
            document_before = document_before if document_before in CAR_DOCUMENT_TYPES else None
            document_after = document_after if document_after in CAR_DOCUMENT_TYPES else None
        announce_listing_change(
            db,
            listing,
            now,
            document_before=document_before,
            document_after=document_after,
            badge_changes=changes,
            evidence_changed=mileage_changed or (mode == "live" and notify),
        )
    if not migration and changed:
        store_badges(db, listing.id, result.badges, now)
        listing.rank_key = rank_key(result.badges, _newest_document_date(documents))
        listing.mileage_label = result.mileage_label
        listing.mileage_photo_verified = result.mileage_label == "confirmed_by_document"
    card_text = render_card(
        CardInputs(
            car=listing.car,
            seats=car_seat_count(db, listing.car),
            mileage=listing.mileage,
            mileage_label=result.mileage_label,
            price=listing.current_price or listing.starting_price,
            badges=tuple(badges) if revision else result.badges,
        )
    )
    return EvaluateOut(
        blocked=None,
        evaluation_revision=revision,
        badges=badges,
        card_text=card_text,
        model=model_ref(listing.car),
    )
