"""Private seller actions on badge evidence (spec 051c). Pure policy, no I/O.

051a's evaluation names what is missing or contradicted; this module turns that into the
seller's single action list. An action's identity comes from what is missing, the
ownership episode and the last relevant evidence, never from the evaluation date, so a gap
the seller dismissed does not come back tomorrow only because the daily cutoff moved.
"""

from __future__ import annotations

import hashlib
import json
from dataclasses import dataclass, field, replace
from datetime import date, timedelta
from typing import Literal

from listing.badge_rules import RuleInputs, as_int
from listing.disclosure import ActionCandidate as EvaluatedCandidate
from listing.disclosure import DisclosureEvaluation, PublicCoverage, evaluate_disclosure
from listing.disclosure_evidence import gather

ActionKind = Literal["missing_evidence", "service_gap", "seller_conflict"]
Choice = Literal[
    "dismiss",
    "reopen",
    "serviced_without_records",
    "stored_unused",
    "missed_service",
    "acknowledge_conflict",
]
Consequence = Literal["disclosure_gain", "car_history", "seller_red", "service_question"]
Precision = Literal["day", "month"]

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
# The seller's answer 051a reads as an explicit confirmation of missed care.
MISSED_SERVICE_ANSWER = "no_service_performed"
DOCUMENTS_FOR_ITEM: dict[str, tuple[str, ...]] = {
    "vehicle_licence": ("vehicle_licence",),
    "odometer_photo": ("odometer_photo",),
    "ownership_date": ("vehicle_licence",),
    "claims_history": ("claims_report",),
    "routine_service": ("garage_invoice",),
    "photo_colour": ("vehicle_licence",),
    "mileage": ("odometer_photo",),
    "seller.licence_colour_mismatch": ("vehicle_licence",),
    "seller.licence_ownership_date_mismatch": ("vehicle_licence",),
}
GROUPS_FOR_ITEM: dict[str, frozenset[str]] = {
    "vehicle_licence": frozenset({"seller.basics"}),
    "odometer_photo": frozenset({"seller.basics"}),
    "ownership_date": frozenset({"seller.service", "seller.claims"}),
    "claims_history": frozenset({"seller.claims", "car"}),
    "routine_service": frozenset({"seller.service"}),
    "photo_colour": frozenset({"seller.basics"}),
}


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
    """One gap or contradiction, before deduplication."""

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

    @property
    def consequence(self) -> Consequence:
        if self.kind == "seller_conflict":
            return "seller_red"
        if self.kind == "service_gap":
            return "service_question"
        if any(group.startswith("seller.") for group in self.affected_groups):
            return "disclosure_gain"
        return "car_history"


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


def ownership_episode(coverage: PublicCoverage) -> str:
    if coverage.ownership_since is None:
        return "unknown"
    return f"{coverage.ownership_since.isoformat()}/{coverage.ownership_precision}"


# ---------- from 051a's evaluation ----------


def actions_for(inputs: RuleInputs) -> list[Action]:
    """The seller's actions for one evidence snapshot, with no model call (051c NFR)."""
    evaluation = evaluate_disclosure(inputs)
    checked = gather(inputs)
    seller = checked.evidence.seller.get("mileage")
    odometer = checked.basics.odometer
    mileage = mileage_contradiction(
        as_int(seller.value) if seller else None,
        odometer.km if odometer else None,
        ownership_episode(evaluation.seller.coverage),
    )
    if checked.evidence.conflicting_photos():
        mileage = ActionCandidate(
            kind="seller_conflict",
            item="mileage",
            reason_code="ambiguous_odometer",
            episode=ownership_episode(evaluation.seller.coverage),
            last_evidence=None,
            blocking=True,
            affected_groups=frozenset({"seller.basics"}),
            document_types=("odometer_photo",),
            source_values=tuple(
                SourceValue("document", "mileage", r.km, "odometer_photo")
                for r in checked.evidence.latest_photos()
            ),
        )
    return merge_candidates(candidates_from(evaluation, mileage))


def candidates_from(
    evaluation: DisclosureEvaluation, mileage: ActionCandidate | None = None
) -> list[ActionCandidate]:
    """Every action candidate of one evaluation, plus a seller mileage contradiction."""
    coverage = evaluation.seller.coverage
    episode = ownership_episode(coverage)
    found = [_from_evaluated(item, evaluation, episode) for item in evaluation.actions]
    quiet = _quiet_service_gap(evaluation, episode)
    return [*found, *([quiet] if quiet else []), *([mileage] if mileage else [])]


def _from_evaluated(
    item: EvaluatedCandidate, evaluation: DisclosureEvaluation, episode: str
) -> ActionCandidate:
    coverage = evaluation.seller.coverage
    missing = (_period(item.period.start, item.period.end, coverage),) if item.period else ()
    if item.item == "resolve_conflict":
        return _licence_conflict(item.rule_ids[0], evaluation, episode)
    if item.item == "routine_service":
        latest = coverage.latest_visit
        return ActionCandidate(
            kind="service_gap",
            reason_code="service_gap",
            item=item.item,
            episode=episode,
            last_evidence=latest.isoformat() if latest else None,
            affected_groups=GROUPS_FOR_ITEM[item.item],
            document_types=DOCUMENTS_FOR_ITEM[item.item],
            missing=missing,
        )
    return ActionCandidate(
        kind="missing_evidence",
        reason_code=f"{item.item}_missing",
        item=item.item,
        episode=episode,
        last_evidence=_last_claims_evidence(coverage) if item.item == "claims_history" else None,
        affected_groups=GROUPS_FOR_ITEM[item.item],
        document_types=DOCUMENTS_FOR_ITEM[item.item],
        missing=missing,
    )


def _licence_conflict(
    rule_id: str, evaluation: DisclosureEvaluation, episode: str
) -> ActionCandidate:
    """A licence that contradicts the registry: both values, as 051a's reason states them."""
    reason = next(item for item in evaluation.seller.reasons if item.rule_id == rule_id)
    return ActionCandidate(
        kind="seller_conflict",
        reason_code=rule_id.removeprefix("seller."),
        item=rule_id,
        episode=episode,
        last_evidence=None,
        affected_groups=frozenset({"seller.basics"}),
        document_types=DOCUMENTS_FOR_ITEM[rule_id],
        source_values=(
            SourceValue("document", rule_id, str(reason.params["licence"]), "vehicle_licence"),
            SourceValue("registry", rule_id, str(reason.params["registry"])),
        ),
    )


def _quiet_service_gap(evaluation: DisclosureEvaluation, episode: str) -> ActionCandidate | None:
    """Within 24 months of ownership or the last visit an unearned service segment is
    shown without a request, warning or notification (051 §7)."""
    seller, coverage = evaluation.seller, evaluation.seller.coverage
    asked = any(item.item == "routine_service" for item in evaluation.actions)
    if "service" in seller.earned or asked or coverage.ownership_since is None:
        return None
    latest = coverage.latest_visit
    start = (
        DatePoint(latest + timedelta(days=1))
        if latest
        else DatePoint(coverage.ownership_since, coverage.ownership_precision or "day")
    )
    return ActionCandidate(
        kind="missing_evidence",
        reason_code="routine_service_not_shown",
        item="routine_service",
        episode=episode,
        last_evidence=latest.isoformat() if latest else None,
        affected_groups=GROUPS_FOR_ITEM["routine_service"],
        document_types=DOCUMENTS_FOR_ITEM["routine_service"],
        missing=(Period(start, DatePoint(evaluation.evaluated_on)),),
        prompt=False,
    )


def _period(start: date, end: date, coverage: PublicCoverage) -> Period:
    month_start = coverage.ownership_precision == "month" and start == coverage.ownership_since
    return Period(DatePoint(start, "month" if month_start else "day"), DatePoint(end))


def _last_claims_evidence(coverage: PublicCoverage) -> str | None:
    covered_until = max((part.end for part in coverage.covered), default=None)
    return covered_until.isoformat() if covered_until else None


def mileage_contradiction(
    seller_km: int | None, odometer_km: int | None, episode: str
) -> ActionCandidate | None:
    """052: even one kilometre changes the advertised reading."""
    if seller_km is None or odometer_km is None:
        return None
    if seller_km == odometer_km:
        return None
    return ActionCandidate(
        kind="seller_conflict",
        reason_code="mileage_contradicts_odometer",
        blocking=True,
        item="mileage",
        episode=episode,
        last_evidence=None,
        affected_groups=frozenset({"seller.basics"}),
        document_types=DOCUMENTS_FOR_ITEM["mileage"],
        source_values=(
            SourceValue("seller", "mileage", seller_km),
            SourceValue("document", "mileage", odometer_km, "odometer_photo"),
        ),
    )


# ---------- deduplication ----------


def merge_candidates(candidates: list[ActionCandidate]) -> list[Action]:
    """One action per gap, however many badges, groups or periods need the same evidence."""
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
    return sorted(merged.values(), key=display_order)


def _union(first: tuple[str, ...], second: tuple[str, ...]) -> tuple[str, ...]:
    return first + tuple(item for item in second if item not in first)


def display_order(action: Action) -> tuple[int, str, str]:
    rank = {"seller_conflict": 0, "service_gap": 1, "missing_evidence": 2}[action.kind]
    return rank, action.item, action.gap_key


def unacknowledged_conflicts(actions: list[Action], acknowledged: frozenset[str]) -> list[Action]:
    """Contradictions the seller has not acknowledged. An acknowledgement covers exactly the
    conflict it was given for: a corrected or replaced value has another key, and a
    blocking conflict can never be acknowledged away."""
    return [
        action
        for action in actions
        if action.kind == "seller_conflict"
        and (action.blocking or action.gap_key not in acknowledged)
    ]


# ---------- choices ----------


def allowed_choices(action: Action, state: ActionState) -> frozenset[Choice]:
    """What the seller can choose now, given what they already chose."""
    if state.response in FINAL:
        return frozenset()
    choices = set(action.allowed_choices)
    if action.blocking or action.item == "mileage":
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
