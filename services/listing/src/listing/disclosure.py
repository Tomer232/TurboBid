"""The two 051 verdicts from one evidence snapshot (051a, ADR 011).

`evaluate_disclosure(inputs)` is pure: it reads no database, network or model. Callers
build `inputs` exactly as for `badge_rules.evaluate`, with `today` set by
`evaluation_date`. Until the 051d cutover the stored badges still come from
`badge_rules.evaluate`; this result is internal and its actions are private to the seller.
"""

from __future__ import annotations

from dataclasses import dataclass
from datetime import date, datetime
from typing import Literal

from babel.dates import get_timezone

from listing.badge_rules import RuleInputs, same_value
from listing.car_findings import car_findings
from listing.date_intervals import DateRange
from listing.disclosure_evidence import DisclosureEvidence, gather
from listing.disclosure_rules import (
    GREEN,
    GREY,
    NOTICE,
    RED,
    YELLOW,
    Finding,
    finding,
    strongest_first,
)
from listing.history_events import Event

ISRAEL_TIME = get_timezone("Asia/Jerusalem")
Group = Literal["basics", "service", "claims"]


def evaluation_date(now: datetime) -> date:
    """The Israel-local calendar day every date rule counts from."""
    return now.astimezone(ISRAEL_TIME).date()


@dataclass(frozen=True)
class PublicCoverage:
    """What both badges may show about the period checked. Month precision is disclosed."""

    ownership_since: date | None
    ownership_precision: Literal["day", "month"] | None
    requested: DateRange | None
    covered: tuple[DateRange, ...]
    uncovered: tuple[DateRange, ...]
    covered_days: int
    requested_days: int
    distinct_visits: int
    latest_visit: date | None


@dataclass(frozen=True)
class SellerVerdict:
    colour: str  # green | red | grey
    headline_code: str
    reasons: tuple[Finding, ...]
    notices: tuple[Finding, ...]
    coverage: PublicCoverage
    level: int | None  # None is the grey dash
    earned: tuple[Group, ...]


@dataclass(frozen=True)
class CarVerdict:
    colour: str  # red | yellow | green | grey
    headline_code: str
    reasons: tuple[Finding, ...]
    notices: tuple[Finding, ...]
    coverage: PublicCoverage


@dataclass(frozen=True)
class ActionCandidate:
    """One private request to the seller, keyed by the missing item and its period. 051c
    merges, words and records them; buyers never receive them."""

    item: str
    period: DateRange | None
    rule_ids: tuple[str, ...]


@dataclass(frozen=True)
class DisclosureEvaluation:
    evaluated_on: date
    seller: SellerVerdict
    car: CarVerdict
    actions: tuple[ActionCandidate, ...]


# ---------- Seller (A5) ----------


def seller_conflicts(checked: DisclosureEvidence) -> list[Finding]:
    """Verified contradictions between the seller's licence and the registry. A missing or
    unread file is never a conflict."""
    conflicts = []
    licence, registry = checked.licence, checked.evidence.registry
    colour, registry_colour = (licence.field("colour") if licence else None), registry.get("colour")
    flag = registry.get("flag.colour_changed")
    if (
        colour is not None
        and registry_colour is not None
        and flag is not None
        and flag.value is False
        and not same_value("colour", colour.value, registry_colour.value)
    ):
        conflicts.append(
            finding(
                "seller.licence_colour_mismatch",
                (colour.id, registry_colour.id, flag.id),
                licence=colour.value,
                registry=registry_colour.value,
            )
        )
    mismatch = checked.ownership_mismatch
    if mismatch is not None:
        conflicts.append(
            finding(
                "seller.licence_ownership_date_mismatch",
                (mismatch.licence.id, mismatch.registry.id),
                licence=mismatch.licence.value,
                registry=mismatch.registry.value,
            )
        )
    return conflicts


def _group_findings(checked: DisclosureEvidence) -> list[Finding]:
    basics, service, claims = checked.basics, checked.service, checked.claims
    ownership = checked.ownership.fact_ids if checked.ownership else ()
    basics_finding = (
        finding("seller.basics_earned", basics.fact_ids())
        if basics.earned
        else finding(
            "seller.basics_missing",
            basics.fact_ids(),
            licence=basics.licence_status(),
            odometer=basics.odometer_status(),
        )
    )
    service_rule = "seller.service_earned" if service.earned else "seller.service_not_earned"
    claims_rule = "seller.claims_earned" if claims.earned else "seller.claims_not_earned"
    claims_params = claims.params() | {"copies_not_counted": claims.copies_not_counted}
    return [
        basics_finding,
        finding(service_rule, ownership + service.fact_ids(), **service.params()),
        finding(claims_rule, ownership + claims.fact_ids, **claims_params),
    ]


def seller_verdict(
    checked: DisclosureEvidence, conflicts: list[Finding], coverage: PublicCoverage
) -> SellerVerdict:
    """Grey dash without basics, else 1 plus each earned group. A conflict turns the colour
    red and keeps the level and earned groups."""
    earned: tuple[Group, ...] = tuple(
        group
        for group, done in (
            ("basics", checked.basics.earned),
            ("service", checked.service.earned),
            ("claims", checked.claims.earned),
        )
        if done
    )
    level = 1 + checked.service.earned + checked.claims.earned if checked.basics.earned else None
    if conflicts:
        colour, headline = RED, conflicts[0].rule_id
    elif level is not None:
        colour, headline = GREEN, f"seller.level_{level}"
    else:
        colour, headline = GREY, "seller.basics_missing"
    reasons = strongest_first(conflicts + _group_findings(checked))
    return SellerVerdict(colour, headline, reasons, (), coverage, level, earned)


# ---------- Car (A6) ----------


def _coverage_finding(checked: DisclosureEvidence) -> Finding:
    claims = checked.claims
    params = claims.params()
    if checked.basics.earned and claims.earned:
        return finding("car.history_covered", claims.fact_ids, **params)
    if claims.covered or checked.evidence.documents:
        return finding("car.partial_history", claims.fact_ids, **params)
    return finding("car.registry_only", (), **params)


def car_verdict(
    checked: DisclosureEvidence, coverage: PublicCoverage, history: tuple[Event, ...] = ()
) -> CarVerdict:
    """Any red finding outranks yellow, any yellow outranks incomplete evidence. Notices
    never set the colour."""
    findings = car_findings(checked, history)
    graded = [item for item in findings if item.severity != NOTICE]
    severities = {item.severity for item in graded}
    reasons = strongest_first([*graded, _coverage_finding(checked)])
    colour = next(
        (severity for severity in (RED, YELLOW) if severity in severities),
        GREEN if reasons[0].rule_id == "car.history_covered" else GREY,
    )
    notices = strongest_first([item for item in findings if item.severity == NOTICE])
    return CarVerdict(colour, reasons[0].rule_id, reasons, notices, coverage)


# ---------- coverage and private actions ----------


def public_coverage(checked: DisclosureEvidence) -> PublicCoverage:
    ownership, claims, service = checked.ownership, checked.claims, checked.service
    return PublicCoverage(
        ownership_since=ownership.start if ownership else None,
        ownership_precision=ownership.precision if ownership else None,
        requested=claims.requested,
        covered=claims.covered,
        uncovered=claims.uncovered,
        covered_days=claims.covered_days,
        requested_days=claims.requested_days,
        distinct_visits=len(service.visits),
        latest_visit=service.latest,
    )


def action_candidates(
    checked: DisclosureEvidence, conflicts: list[Finding], car: CarVerdict, inputs: RuleInputs
) -> tuple[ActionCandidate, ...]:
    """One candidate per missing item and period, naming every reason it would answer."""
    basics, claims, service = checked.basics, checked.claims, checked.service
    actions = [ActionCandidate("resolve_conflict", None, (item.rule_id,)) for item in conflicts]
    if not basics.licence_matched:
        actions.append(ActionCandidate("vehicle_licence", None, ("seller.basics_missing",)))
    if not basics.odometer_accepted:
        actions.append(ActionCandidate("odometer_photo", None, ("seller.basics_missing",)))
    if checked.ownership is None:
        rule_ids = ("seller.service_not_earned", "seller.claims_not_earned")
        actions.append(ActionCandidate("ownership_date", None, rule_ids))
    if not claims.earned:
        coverage_rule = next(r.rule_id for r in car.reasons if r.severity in (GREEN, GREY))
        rule_ids = ("seller.claims_not_earned", coverage_rule)
        actions.extend(ActionCandidate("claims_history", gap, rule_ids) for gap in claims.uncovered)
    if service.gap_open and service.gap_from is not None:
        period = DateRange(service.gap_from, inputs.today)
        actions.append(ActionCandidate("routine_service", period, ("seller.service_not_earned",)))
    # The licence asked for above settles the colour too, so it is asked for only once.
    if inputs.photo_colour_mismatch and basics.licence_matched:
        actions.append(ActionCandidate("photo_colour", None, ()))
    return tuple(actions)


def evaluate_disclosure(
    inputs: RuleInputs, *, history: tuple[Event, ...] = ()
) -> DisclosureEvaluation:
    checked = gather(inputs)
    coverage = public_coverage(checked)
    conflicts = seller_conflicts(checked)
    car = car_verdict(checked, coverage, history)
    return DisclosureEvaluation(
        evaluated_on=inputs.today,
        seller=seller_verdict(checked, conflicts, coverage),
        car=car,
        actions=action_candidates(checked, conflicts, car, inputs),
    )
