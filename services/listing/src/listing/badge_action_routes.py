"""Spec 051c: the seller's choice on one private badge action."""

from __future__ import annotations

import uuid
from datetime import datetime

from fastapi import APIRouter
from sqlalchemy import select
from sqlalchemy.orm import Session
from tb_common.errors import ProblemError
from tb_common.openapi import errors

from listing import badge_actions
from listing.auth import DB, CurrentUser
from listing.badge_action_store import (
    action_of,
    advance_revision,
    evaluation_revision,
    owner_actions,
    state_of,
)
from listing.clock import Clock
from listing.events import add_event
from listing.listings import load_for_update
from listing.models import BadgeAction, Listing, ListingStatus
from listing.schemas import BadgeActionChoiceIn, BadgeActionsOut

router = APIRouter(tags=["listings"])

BADGE_ACTIONS_CHANGED = "listing.badge_actions_changed"
# Choices that change what the evaluation reads, so a live listing is re-evaluated.
REEVALUATING_CHOICES = frozenset({"missed_service"})


@router.put(
    "/listings/{listing_id}/badge-actions/{action_id}",
    response_model=BadgeActionsOut,
    responses=errors(
        (401, "not_authenticated"),
        (404, "listing_not_found"),
        (404, "badge_action_not_found"),
        (409, "listing_closed"),
        (409, "stale_badge_action"),
        (409, "invalid_badge_action"),
        (422, "unsupported_choice"),
        (422, "confirmation_required"),
        (422, "validation_error"),
    ),
)
def choose_badge_action(
    listing_id: uuid.UUID,
    action_id: uuid.UUID,
    body: BadgeActionChoiceIn,
    user: CurrentUser,
    db: DB,
    clock: Clock,
) -> BadgeActionsOut:
    """The seller's answer to one private action. Repeating an accepted choice made on the
    same revision returns its result again; any other choice on an older revision is
    `409 stale_badge_action` and needs a refresh."""
    listing = load_for_update(db, listing_id)
    if listing.seller_id != user.id:
        raise ProblemError(404, "listing_not_found", "No such listing.")
    row = db.scalar(
        select(BadgeAction)
        .where(
            BadgeAction.id == action_id,
            BadgeAction.listing_id == listing.id,
            BadgeAction.active,
        )
        .with_for_update()
    )
    if row is None:
        raise ProblemError(404, "badge_action_not_found", "No such action.")
    if listing.status == ListingStatus.closed.value:
        raise ProblemError(409, "listing_closed", "A closed listing's actions cannot change.")
    if row.last_choice == body.choice and row.last_choice_revision == body.evaluation_revision:
        db.rollback()
        return _current(db, listing)
    if body.evaluation_revision != evaluation_revision(db, listing.id):
        raise ProblemError(
            409, "stale_badge_action", "The evidence changed. Refresh and choose again."
        )
    _apply(db, listing, row, body, clock())
    db.commit()
    return _current(db, listing)


def _apply(
    db: Session, listing: Listing, row: BadgeAction, body: BadgeActionChoiceIn, now: datetime
) -> None:
    try:
        state = badge_actions.apply_choice(
            action_of(row), state_of(row), body.choice, body.confirmed
        )
    except badge_actions.ChoiceRejected as rejected:
        raise ProblemError(rejected.status, rejected.code, rejected.message) from rejected
    if state == state_of(row):
        return
    row.dismissed = state.dismissed
    row.response = state.response
    row.responded_at = now if state.response else None
    row.answer_fact_id = uuid.uuid4() if state.response == "missed_service" else None
    row.last_choice = body.choice
    row.last_choice_revision = body.evaluation_revision
    row.updated_at = now
    revision = advance_revision(db, listing.id)
    if body.choice in REEVALUATING_CHOICES and listing.status == ListingStatus.live.value:
        add_event(
            db,
            BADGE_ACTIONS_CHANGED,
            {"listing_id": str(listing.id), "evaluation_revision": revision},
            now,
        )


def _current(db: Session, listing: Listing) -> BadgeActionsOut:
    return BadgeActionsOut(
        evaluation_revision=evaluation_revision(db, listing.id),
        badge_actions=owner_actions(db, listing.id),
    )
