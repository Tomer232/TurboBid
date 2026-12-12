"""Private seller actions on badge evidence (spec 051c). Pure policy, no I/O.

An action tells one seller what they can do about one gap or contradiction before it
becomes public. Its identity comes from what is missing, the ownership episode and the
last relevant evidence, never from the evaluation date, so a gap the seller dismissed does
not come back tomorrow only because the daily cutoff moved.
"""

from __future__ import annotations

import calendar
import hashlib
import json
from dataclasses import dataclass, field, replace
from datetime import date, timedelta
from typing import Literal

ActionKind = Literal["missing_evidence", "service_gap", "seller_conflict"]
Choice = Literal[
    "dismiss",
    "reopen",
    "serviced_without_records",
    "stored_unused",
    "missed_service",
    "acknowledge_conflict",
]
Precision = Literal["day", "month"]

SERVICE_PROMPT_MONTHS = 24
SERVICE_RESPONSES: frozenset[Choice] = frozenset(
    {"serviced_without_records", "stored_unused", "missed_service"}
)
CHOICES_BY_KIND: dict[ActionKind, frozenset[Choice]] = {
    "missing_evidence": frozenset({"dismiss", "reopen"}),
    "service_gap": frozenset({"dismiss", "reopen"}) | SERVICE_RESPONSES,
    # A contradiction cannot be dismissed: correcting, replacing or acknowledging it are
    # the only ways out, and only the last is a choice made here.
    "seller_conflict": frozenset({"acknowledge_conflict"}),
}
# These choices change what buyers see, so the seller must confirm them explicitly.
CONSEQUENTIAL: frozenset[Choice] = frozenset({"missed_service", "acknowledge_conflict"})
# Once given, these answers stand: reopening cannot withdraw an adverse finding.
FINAL: frozenset[Choice] = frozenset({"missed_service", "acknowledge_conflict"})


@dataclass(frozen=True, order=True)
class DatePoint:
    on: date
    precision: Precision = "day"


@dataclass(frozen=True, order=True)
class Period:
    start: DatePoint
    end: DatePoint


@dataclass(frozen=True)
class SourceValue:
    """One side of a contradiction: where a value came from and what it says."""

    source: str  # seller | document | registry
    field: str
    value: str | int
    document_type: str | None = None


@dataclass(frozen=True)
class ActionCandidate:
    """One gap or contradiction found while evaluating, before deduplication."""

    kind: ActionKind
    reason_code: str
    item: str  # the missing evidence, or the contradicted field
    episode: str  # the ownership episode, e.g. "2024-07-01/month" or "unknown"
    last_evidence: str | None  # the latest evidence this gap is measured from
    affected_groups: frozenset[str]
    document_types: tuple[str, ...] = ()
    missing: tuple[Period, ...] = ()
    source_values: tuple[SourceValue, ...] = ()
    blocking: bool = False
    prompt: bool = True  # False: show the gap quietly, never ask, warn or notify

    @property
    def gap_key(self) -> str:
        return gap_identity(self)


@dataclass(frozen=True)
class Action:
    gap_key: str
    kind: ActionKind
    reason_code: str
    item: str
    affected_groups: frozenset[str]
    document_types: tuple[str, ...]
    missing: tuple[Period, ...]
    source_values: tuple[SourceValue, ...]
    blocking: bool
    prompt: bool
    allowed_choices: frozenset[Choice] = field(default_factory=frozenset)


@dataclass(frozen=True)
class ActionState:
    """What the seller has already said about one action."""

    dismissed: bool = False
    response: Choice | None = None


class ChoiceRejected(Exception):
    """A choice that cannot apply. `status` is the HTTP status the API answers with."""

    def __init__(self, status: int, code: str, message: str) -> None:
        super().__init__(message)
        self.status = status
        self.code = code
        self.message = message


# ---------- identity ----------


def gap_identity(candidate: ActionCandidate) -> str:
    """A stable key for one gap. A contradiction is identified by both sides' values, so
    a corrected or replaced value is a new conflict that needs a fresh decision."""
    if candidate.kind == "seller_conflict":
        parts: list[object] = [
            candidate.kind,
            candidate.item,
            sorted(
                [value.source, value.field, str(value.value), value.document_type or ""]
                for value in candidate.source_values
            ),
        ]
    else:
        parts = [candidate.kind, candidate.item, candidate.episode, candidate.last_evidence]
    digest = hashlib.sha256(json.dumps(parts, ensure_ascii=False).encode()).hexdigest()
    return digest[:32]


def ownership_episode(start: DatePoint | None) -> str:
    if start is None:
        return "unknown"
    return f"{start.on.isoformat()}/{start.precision}"


# ---------- the service gap (051 §2.3, C-17) ----------


def add_months(on: date, months: int) -> date:
    """Calendar months, clamped to the last day of a shorter month."""
    month_index = on.month - 1 + months
    year, month = on.year + month_index // 12, month_index % 12 + 1
    return date(year, month, min(on.day, calendar.monthrange(year, month)[1]))


def service_candidate(
    ownership_start: DatePoint | None,
    last_eligible_visit: date | None,
    last_visit_ref: str | None,
    today: date,
) -> ActionCandidate | None:
    """The service action for this ownership, or None when there is nothing to show.

    Within 24 calendar months of the later of ownership start and the last eligible
    routine visit the gap is shown quietly; one day later the seller is asked once. With
    neither date known there is no anchor to measure from: ownership clarification is a
    separate action.
    """
    start = _lower_bound(ownership_start)
    visit = DatePoint(last_eligible_visit) if last_eligible_visit else None
    anchors = [point for point in (start, visit) if point is not None]
    if not anchors:
        return None
    anchor = max(anchors)
    # A month-precision start could be its last day: never ask before 24 months can be sure.
    due = add_months(_upper_bound(anchor), SERVICE_PROMPT_MONTHS)
    if last_eligible_visit is not None and today <= due:
        return None  # the visit earns the service segment
    overdue = today > due
    return ActionCandidate(
        kind="service_gap" if overdue else "missing_evidence",
        reason_code="service_gap" if overdue else "service_not_shown",
        item="routine_service",
        episode=ownership_episode(ownership_start),
        last_evidence=last_visit_ref,
        affected_groups=frozenset({"seller.service"}),
        document_types=("garage_invoice",),
        missing=(Period(_gap_start(anchor, last_eligible_visit), DatePoint(today)),),
        prompt=overdue,
    )


def _lower_bound(point: DatePoint | None) -> DatePoint | None:
    if point is None or point.precision == "day":
        return point
    return DatePoint(point.on.replace(day=1), "month")


def _upper_bound(point: DatePoint) -> date:
    if point.precision == "day":
        return point.on
    return point.on.replace(day=calendar.monthrange(point.on.year, point.on.month)[1])


def _gap_start(anchor: DatePoint, last_visit: date | None) -> DatePoint:
    # The missing period starts the day after a visit, and when ownership began.
    if anchor.on == last_visit:
        return DatePoint(anchor.on + timedelta(days=1))
    return anchor


# ---------- claims and contradictions (051 §2.4, L-5 to L-7) ----------


def claims_candidate(
    ownership_start: DatePoint | None,
    uncovered: tuple[Period, ...],
    last_claims_evidence: str | None,
) -> ActionCandidate | None:
    """One request for every uncovered part of this ownership's claims window. The window
    never starts before ownership, so a previous owner's papers are never asked for."""
    if not uncovered:
        return None
    return ActionCandidate(
        kind="missing_evidence",
        reason_code="claims_period_uncovered",
        item="claims_report",
        episode=ownership_episode(ownership_start),
        last_evidence=last_claims_evidence,
        affected_groups=frozenset({"seller.claims", "car"}),
        document_types=("claims_report",),
        missing=uncovered,
    )


def conflict_candidate(
    field_name: str,
    seller_value: str | int,
    evidence: SourceValue,
    episode: str,
    *,
    blocking: bool,
) -> ActionCandidate:
    """A seller's entry that contradicts verified evidence, with both sources shown."""
    return ActionCandidate(
        kind="seller_conflict",
        reason_code=f"{field_name}_contradicts_{evidence.source}",
        item=field_name,
        episode=episode,
        last_evidence=None,
        affected_groups=frozenset({"seller.basics"}),
        document_types=(evidence.document_type,) if evidence.document_type else (),
        source_values=(SourceValue("seller", field_name, seller_value), evidence),
        blocking=blocking,
    )


def acknowledged_conflicts(
    candidates: list[ActionCandidate], acknowledged_keys: frozenset[str]
) -> frozenset[str]:
    """The current conflicts the seller acknowledged. An acknowledgement covers exactly the
    conflict it was given for: a corrected or replaced value has another key, and a
    blocking conflict can never be acknowledged away."""
    return frozenset(
        candidate.gap_key
        for candidate in candidates
        if candidate.kind == "seller_conflict"
        and not candidate.blocking
        and candidate.gap_key in acknowledged_keys
    )


# ---------- deduplication ----------


def merge_candidates(candidates: list[ActionCandidate]) -> list[Action]:
    """One action per gap, however many badges or groups need the same evidence."""
    merged: dict[str, Action] = {}
    for candidate in candidates:
        key = candidate.gap_key
        existing = merged.get(key)
        if existing is None:
            merged[key] = Action(
                gap_key=key,
                kind=candidate.kind,
                reason_code=candidate.reason_code,
                item=candidate.item,
                affected_groups=candidate.affected_groups,
                document_types=candidate.document_types,
                missing=candidate.missing,
                source_values=candidate.source_values,
                blocking=candidate.blocking,
                prompt=candidate.prompt,
                allowed_choices=CHOICES_BY_KIND[candidate.kind],
            )
            continue
        merged[key] = replace(
            existing,
            affected_groups=existing.affected_groups | candidate.affected_groups,
            document_types=_union(existing.document_types, candidate.document_types),
            missing=tuple(sorted(set(existing.missing) | set(candidate.missing))),
            blocking=existing.blocking or candidate.blocking,
            prompt=existing.prompt or candidate.prompt,
        )
    return sorted(merged.values(), key=_display_order)


def _union(first: tuple[str, ...], second: tuple[str, ...]) -> tuple[str, ...]:
    return first + tuple(item for item in second if item not in first)


def _display_order(action: Action) -> tuple[int, str, str]:
    rank = {"seller_conflict": 0, "service_gap": 1, "missing_evidence": 2}[action.kind]
    return rank, action.item, action.gap_key


# ---------- choices ----------


def allowed_choices(action: Action, state: ActionState) -> frozenset[Choice]:
    """What the seller can choose now, given what they already chose."""
    if state.response in FINAL:
        return frozenset()
    choices = set(action.allowed_choices)
    if action.blocking:
        choices.discard("acknowledge_conflict")
    if state.dismissed or state.response is not None:
        choices.discard("dismiss")
    else:
        choices.discard("reopen")
    if state.dismissed:
        choices -= SERVICE_RESPONSES
    return frozenset(choices)


def apply_choice(
    action: Action, state: ActionState, choice: Choice, confirmed: bool
) -> ActionState:
    """The state after `choice`, or ChoiceRejected. Repeating the choice that produced the
    current state returns that state, so a double click has a single effect."""
    if choice not in CHOICES_BY_KIND[action.kind]:
        raise ChoiceRejected(
            422, "unsupported_choice", f"{choice} does not apply to a {action.kind} action."
        )
    if choice in CONSEQUENTIAL and not confirmed:
        raise ChoiceRejected(
            422, "confirmation_required", f"Confirm {choice} explicitly before it applies."
        )
    if _already_applied(state, choice):
        return state
    if choice not in allowed_choices(action, state):
        raise ChoiceRejected(
            409, "invalid_badge_action", f"{choice} cannot apply to this action now."
        )
    if choice == "dismiss":
        return ActionState(dismissed=True)
    if choice == "reopen":
        return ActionState()
    return ActionState(response=choice)


def _already_applied(state: ActionState, choice: Choice) -> bool:
    if choice == "dismiss":
        return state.dismissed
    if choice == "reopen":
        return state == ActionState()
    return state.response == choice
