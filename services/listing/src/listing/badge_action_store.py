"""Spec 051c: store the seller's private badge actions and what they answered.

Evaluation calls `sync_actions` while it holds the listing lock and reads `seller_answers`.
The seller reads `owner_actions` on their listing detail; `badge_action_routes` takes their
choices. Nothing here reaches a buyer response, the card, MCP or the assistant.
"""

from __future__ import annotations

import uuid
from dataclasses import dataclass
from datetime import date, datetime
from typing import Any, cast

from sqlalchemy import select
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.orm import Session

from listing import badge_actions
from listing.badge_actions import Action, ActionState, DatePoint, Period, SourceValue
from listing.badge_rules import Fact
from listing.car_findings import SERVICE_GAP_RESPONSE
from listing.models import BadgeAction, EvaluationRevision, Listing
from listing.schemas import (
    BadgeActionDateOut,
    BadgeActionOut,
    BadgeActionPeriodOut,
    BadgeActionSourceOut,
)


@dataclass(frozen=True)
class SellerAnswers:
    """What the seller's choices add to the next evaluation."""

    facts: tuple[Fact, ...]
    acknowledged: frozenset[str]


# ---------- the evaluation revision ----------


def evaluation_revision(db: Session, listing_id: uuid.UUID) -> int:
    revision = db.scalar(
        select(EvaluationRevision.revision).where(EvaluationRevision.listing_id == listing_id)
    )
    return revision or 0


def advance_revision(db: Session, listing_id: uuid.UUID) -> int:
    """The next revision. The caller holds the listing lock."""
    statement = (
        insert(EvaluationRevision)
        .values(listing_id=listing_id, revision=1)
        .on_conflict_do_update(
            index_elements=[EvaluationRevision.listing_id],
            set_={"revision": EvaluationRevision.revision + 1},
        )
        .returning(EvaluationRevision.revision)
    )
    return db.execute(statement).scalar_one()


# ---------- evaluation side ----------


def seller_answers(
    db: Session, listing_id: uuid.UUID, *, current_gaps: set[str] | None = None
) -> SellerAnswers:
    """Confirmed missed service becomes a seller fact 051a reads; acknowledgements are kept
    by conflict key, so a corrected or replaced value is not covered. During evaluation,
    match against the incoming snapshot, including a previously inactive gap that returned.
    """
    rows = db.scalars(
        select(BadgeAction).where(
            BadgeAction.listing_id == listing_id, BadgeAction.response.is_not(None)
        )
    ).all()
    facts = tuple(
        Fact(
            id=str(row.answer_fact_id),
            source="seller",
            name=SERVICE_GAP_RESPONSE,
            value=badge_actions.MISSED_SERVICE_ANSWER,
            status="verified",
            as_of=row.responded_at.date() if row.responded_at else date.min,
        )
        for row in rows
        if (row.active if current_gaps is None else row.gap_key in current_gaps)
        and row.response == "missed_service"
        and row.answer_fact_id is not None
    )
    acknowledged = frozenset(row.gap_key for row in rows if row.response == "acknowledge_conflict")
    return SellerAnswers(facts, acknowledged)


def sync_actions(
    db: Session, listing: Listing, actions: list[Action], now: datetime, *, advance: bool = True
) -> None:
    """Make the stored actions match the current evaluation and advance the revision. A
    gap that returns keeps its earlier dismissal or answer; one that left is inactive."""
    existing = {
        row.gap_key: row
        for row in db.scalars(select(BadgeAction).where(BadgeAction.listing_id == listing.id))
    }
    current = {action.gap_key for action in actions}
    for action in actions:
        row = existing.get(action.gap_key)
        if row is None:
            row = BadgeAction(
                id=uuid.uuid4(),
                listing_id=listing.id,
                seller_id=listing.seller_id,
                gap_key=action.gap_key,
                dismissed=False,
                created_at=now,
            )
            db.add(row)
        row.kind = action.kind
        row.reason_code = action.reason_code
        row.item = action.item
        row.detail = _detail(action)
        row.active = True
        row.updated_at = now
    for gap_key, row in existing.items():
        if gap_key not in current and row.active:
            row.active = False
            row.updated_at = now
    if advance:
        advance_revision(db, listing.id)


def _detail(action: Action) -> dict[str, Any]:
    return {
        "affected_groups": sorted(action.affected_groups),
        "document_types": list(action.document_types),
        "missing": [_period_json(period) for period in action.missing],
        "source_values": [
            {
                "source": value.source,
                "field": value.field,
                "value": value.value,
                "document_type": value.document_type,
            }
            for value in action.source_values
        ],
        "blocking": action.blocking,
        "prompt": action.prompt,
    }


def _period_json(period: Period) -> dict[str, Any]:
    return {
        "start": {"date": period.start.on.isoformat(), "precision": period.start.precision},
        "end": {"date": period.end.on.isoformat(), "precision": period.end.precision},
    }


# ---------- seller side ----------


def action_of(row: BadgeAction) -> Action:
    detail = row.detail
    kind = cast(badge_actions.ActionKind, row.kind)
    return Action(
        gap_key=row.gap_key,
        kind=kind,
        reason_code=row.reason_code,
        item=row.item,
        affected_groups=frozenset(detail["affected_groups"]),
        document_types=tuple(detail["document_types"]),
        missing=tuple(
            Period(_date_point(period["start"]), _date_point(period["end"]))
            for period in detail["missing"]
        ),
        source_values=tuple(SourceValue(**value) for value in detail["source_values"]),
        blocking=detail["blocking"],
        prompt=detail["prompt"],
        allowed_choices=badge_actions.CHOICES_BY_KIND[kind],
    )


def _date_point(value: dict[str, str]) -> DatePoint:
    precision = "month" if value["precision"] == "month" else "day"
    return DatePoint(date.fromisoformat(value["date"]), precision)


def state_of(row: BadgeAction) -> ActionState:
    response = cast(badge_actions.Choice | None, row.response)
    return ActionState(dismissed=row.dismissed, response=response)


def action_out(row: BadgeAction) -> BadgeActionOut:
    action, state = action_of(row), state_of(row)
    return BadgeActionOut(
        id=row.id,
        kind=action.kind,
        reason_code=action.reason_code,
        item=action.item,
        affected_groups=sorted(action.affected_groups),
        document_types=list(action.document_types),
        missing=[
            BadgeActionPeriodOut(
                start=BadgeActionDateOut(date=p.start.on, precision=p.start.precision),
                end=BadgeActionDateOut(date=p.end.on, precision=p.end.precision),
            )
            for p in action.missing
        ],
        source_values=[BadgeActionSourceOut(**value) for value in row.detail["source_values"]],
        blocking=action.blocking,
        prompt=action.prompt,
        consequence=action.consequence,
        allowed_choices=sorted(badge_actions.allowed_choices(action, state)),
        dismissed=state.dismissed,
        response=state.response,
    )


def owner_actions(db: Session, listing_id: uuid.UUID) -> list[BadgeActionOut]:
    """The active actions, conflicts first, in the policy's display order."""
    rows = db.scalars(
        select(BadgeAction).where(BadgeAction.listing_id == listing_id, BadgeAction.active)
    ).all()
    ranked = sorted(rows, key=lambda row: badge_actions.display_order(action_of(row)))
    return [action_out(row) for row in ranked]
