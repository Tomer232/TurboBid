"""The evidence both 051 verdicts read: ownership, basics, routine service and claims
coverage, each with the facts behind it (051a A1 to A4). Pure: no I/O, no model."""

from __future__ import annotations

import re
from dataclasses import dataclass
from datetime import date, timedelta
from itertools import groupby
from typing import Any, Literal

from listing.badge_rules import (
    ALLOWED_GAP_DAYS,
    CLAIMS_LAG_DAYS,
    COUNTED_BASES,
    DocumentEvidence,
    Evidence,
    Fact,
    LicenceCheck,
    Reading,
    RuleInputs,
    as_date,
    as_int,
    check_licence,
    station_number,
)
from listing.date_intervals import (
    DateRange,
    date_range,
    intersect,
    month_end,
    months_before,
    uncovered,
    union,
)

CLAIMS_MONTHS = 36
SERVICE_MONTHS = 24
PERIOD_PARTS = ("from", "to", "basis")
_CLAIMS_COUNT = re.compile(r"claims_period\.[1-9][0-9]*\.claims_count")
_VISIT_DATE = re.compile(r"service_visit\.[1-9][0-9]*\.date")


# ---------- ownership (A2) ----------


@dataclass(frozen=True)
class Ownership:
    """When the current ownership began: an exact day, or the first day of the registry's
    month as a lower bound."""

    start: date
    precision: Literal["day", "month"]
    fact_ids: tuple[str, ...]

    def includes(self, day: date) -> bool:
        """Within a tied month an event could belong to the previous owner, so it is not
        attributed to this one."""
        if self.precision == "day":
            return day >= self.start
        return day > month_end(self.start)


@dataclass(frozen=True)
class OwnershipMismatch:
    licence: Fact
    registry: Fact


def current_ownership(
    evidence: Evidence, licence: DocumentEvidence | None
) -> tuple[Ownership | None, OwnershipMismatch | None]:
    """The licence's day when its month agrees with the registry's, else the registry's
    month. Neither gives no ownership: there is no assumed three-year fallback."""
    registry = evidence.registry.get("last_owner_since")
    month = as_date(f"{registry.value}-01") if registry is not None else None
    licence_fact = licence.field("ownership_date") if licence is not None else None
    licence_day = as_date(licence_fact.value) if licence_fact is not None else None
    if licence_fact is not None and licence_day is not None:
        if month is None:
            return Ownership(licence_day, "day", (licence_fact.id,)), None
        if licence_day.replace(day=1) == month:
            return Ownership(licence_day, "day", (licence_fact.id, registry.id)), None
    if registry is not None and month is not None:
        mismatch = OwnershipMismatch(licence_fact, registry) if licence_day is not None else None
        return Ownership(month, "month", (registry.id,)), mismatch
    return None, None


# ---------- basics (A4) ----------


def consistent_with_timeline(reading: Reading, readings: list[Reading]) -> bool:
    """Not below the latest earlier reading and not above any later one. An older reversal
    elsewhere on the line stays a Car finding and does not void this reading."""
    earlier = [other for other in readings if other.on < reading.on]
    if earlier:
        latest_day = max(other.on for other in earlier)
        if reading.km < max(other.km for other in earlier if other.on == latest_day):
            return False
    return all(other.km >= reading.km for other in readings if other.on > reading.on)


@dataclass(frozen=True)
class Basics:
    licence: LicenceCheck | None
    odometer: Reading | None  # the newest odometer photo reading
    odometer_consistent: bool

    @property
    def licence_matched(self) -> bool:
        return self.licence is not None and self.licence.confirmed

    @property
    def odometer_accepted(self) -> bool:
        return self.odometer is not None and self.odometer_consistent

    @property
    def earned(self) -> bool:
        return self.licence_matched and self.odometer_accepted

    def licence_status(self) -> str:
        if self.licence is None:
            return "missing"
        if self.licence.different:
            return "different"
        return "unconfirmed" if self.licence.unconfirmed else "matched"

    def odometer_status(self) -> str:
        if self.odometer is None:
            return "missing"
        return "accepted" if self.odometer_consistent else "inconsistent"

    def fact_ids(self) -> tuple[str, ...]:
        licence_ids = tuple(fact.id for fact in self.licence.matched) if self.licence else ()
        return licence_ids + (self.odometer.fact_ids if self.odometer else ())


def basics_of(evidence: Evidence, licence: DocumentEvidence | None) -> Basics:
    photos = [
        reading
        for reading in evidence.readings
        if reading.document is not None and reading.document.document_type == "odometer_photo"
    ]
    newest = max(photos, key=lambda reading: (reading.on, reading.km), default=None)
    return Basics(
        licence=check_licence(evidence, licence) if licence is not None else None,
        odometer=newest,
        odometer_consistent=newest is not None
        and consistent_with_timeline(newest, evidence.readings),
    )


# ---------- routine service (A4) ----------


@dataclass(frozen=True)
class ServiceVisit:
    on: date
    garage: str | None
    km: int | None
    fact_ids: tuple[str, ...]


def routine_visits(evidence: Evidence) -> list[ServiceVisit]:
    """Dated visits explicitly classified as routine. A repair is never a routine visit."""
    visits = []
    for document in evidence.documents:
        for name, date_fact in document.fields.items():
            on = as_date(date_fact.value) if _VISIT_DATE.fullmatch(name) else None
            prefix = name.removesuffix(".date")
            kind = document.field(f"{prefix}.kind")
            if on is None or on > evidence.today or kind is None or kind.value != "routine":
                continue
            garage = document.value(f"{prefix}.garage_licence_number")
            visits.append(
                ServiceVisit(
                    on,
                    station_number(garage) if garage is not None else None,
                    as_int(document.value(f"{prefix}.odometer")),
                    (date_fact.id, kind.id),
                )
            )
    return visits


def distinct_visits(visits: list[ServiceVisit]) -> list[ServiceVisit]:
    """One visit per garage and reading on a day. A same-day copy that lacks either could be
    any of them, so a day without a full identity counts once."""
    kept = []
    for _day, same_day in groupby(sorted(visits, key=lambda visit: visit.on), lambda v: v.on):
        copies = list(same_day)
        identified = {
            (visit.garage, visit.km): visit
            for visit in copies
            if visit.garage is not None and visit.km is not None
        }
        kept.extend(identified.values() if identified else copies[:1])
    return kept


@dataclass(frozen=True)
class ServiceHistory:
    visits: tuple[ServiceVisit, ...]  # distinct routine visits in this ownership, of any age
    earns_from: date  # the earliest visit date that earns the segment
    gap_from: date | None  # the later of ownership start and the latest visit
    gap_open: bool  # more than 24 calendar months since gap_from

    @property
    def latest(self) -> date | None:
        return max((visit.on for visit in self.visits), default=None)

    @property
    def earned(self) -> bool:
        return any(visit.on >= self.earns_from for visit in self.visits)

    def params(self) -> dict[str, Any]:
        latest = self.latest
        return {
            "since": self.earns_from.isoformat(),
            "distinct_visits": len(self.visits),
            "latest_visit": latest.isoformat() if latest else None,
        }

    def fact_ids(self) -> tuple[str, ...]:
        return tuple(fact_id for visit in self.visits for fact_id in visit.fact_ids)


def service_history(evidence: Evidence, ownership: Ownership | None) -> ServiceHistory:
    """Without a known ownership no visit can be attributed to this seller."""
    earns_from = months_before(evidence.today, SERVICE_MONTHS)
    if ownership is None:
        return ServiceHistory((), earns_from, None, False)
    visits = tuple(
        distinct_visits([v for v in routine_visits(evidence) if ownership.includes(v.on)])
    )
    gap_from = max([ownership.start, *(visit.on for visit in visits)])
    return ServiceHistory(visits, earns_from, gap_from, earns_from > gap_from)


# ---------- claims coverage (A3, C-18) ----------


@dataclass(frozen=True)
class ClaimsPeriod:
    days: DateRange  # as stated, capped at the issue date and today
    original: bool  # read from a PDF text layer
    fact_ids: tuple[str, ...]


def claims_periods(evidence: Evidence) -> list[ClaimsPeriod]:
    """Periods with an explicit claim count on a counted basis. Invalid, inverted and future
    periods are ignored."""
    periods = []
    for document in evidence.documents:
        metadata = document.document
        if not metadata.issue_date_found:
            continue
        for name, count in document.fields.items():
            if not _CLAIMS_COUNT.fullmatch(name) or type(count.value) is not int:
                continue
            prefix = name.removesuffix(".claims_count")
            start, end, basis = (document.field(f"{prefix}.{part}") for part in PERIOD_PARTS)
            if count.value < 0 or start is None or end is None or basis is None:
                continue
            stated_start, stated_end = as_date(start.value), as_date(end.value)
            if basis.value not in COUNTED_BASES or stated_start is None or stated_end is None:
                continue
            days = date_range(stated_start, min(stated_end, metadata.issue_date, evidence.today))
            if days is not None:
                ids = (start.id, end.id, count.id, basis.id)
                periods.append(ClaimsPeriod(days, metadata.read_method == "text", ids))
    return periods


@dataclass(frozen=True)
class ClaimsCoverage:
    requested: DateRange | None
    covered: tuple[DateRange, ...]  # actual covered days, merged
    uncovered: tuple[DateRange, ...]  # every actual gap, tolerated or not
    copies_not_counted: bool  # a photo or scan would have covered more days (C-18)
    fact_ids: tuple[str, ...]

    @property
    def requested_days(self) -> int:
        return self.requested.days if self.requested else 0

    @property
    def covered_days(self) -> int:
        return sum(part.days for part in self.covered)

    @property
    def earned(self) -> bool:
        """Positive coverage and no single gap over the 037b tolerance."""
        return self.covered_days > 0 and all(gap.days <= ALLOWED_GAP_DAYS for gap in self.uncovered)

    def params(self) -> dict[str, Any]:
        return {
            "requested": self.requested.params() if self.requested else None,
            "covered": [part.params() for part in self.covered],
            "uncovered": [gap.params() for gap in self.uncovered],
            "covered_days": self.covered_days,
            "requested_days": self.requested_days,
        }


def requested_claims_window(today: date, ownership: Ownership | None) -> DateRange | None:
    """From the later of ownership start and three calendar years ago through 30 days ago."""
    if ownership is None:
        return None
    start = max(ownership.start, months_before(today, CLAIMS_MONTHS))
    return date_range(start, today - timedelta(days=CLAIMS_LAG_DAYS))


def claims_coverage(evidence: Evidence, ownership: Ownership | None) -> ClaimsCoverage:
    requested = requested_claims_window(evidence.today, ownership)
    if requested is None:
        return ClaimsCoverage(None, (), (), False, ())
    inside = [
        (period, part)
        for period in claims_periods(evidence)
        if (part := intersect(period.days, requested)) is not None
    ]
    covered = union(part for period, part in inside if period.original)
    with_copies = union(part for _period, part in inside)
    return ClaimsCoverage(
        requested=requested,
        covered=tuple(covered),
        uncovered=tuple(uncovered(requested, covered)),
        copies_not_counted=sum(part.days for part in with_copies)
        > sum(part.days for part in covered),
        fact_ids=tuple(
            fact_id for period, _ in inside if period.original for fact_id in period.fact_ids
        ),
    )


# ---------- one snapshot ----------


@dataclass(frozen=True)
class DisclosureEvidence:
    evidence: Evidence
    licence: DocumentEvidence | None
    ownership: Ownership | None
    ownership_mismatch: OwnershipMismatch | None
    basics: Basics
    service: ServiceHistory
    claims: ClaimsCoverage


def gather(inputs: RuleInputs) -> DisclosureEvidence:
    evidence = Evidence(inputs)
    licence = evidence.newest("vehicle_licence")
    ownership, mismatch = current_ownership(evidence, licence)
    return DisclosureEvidence(
        evidence=evidence,
        licence=licence,
        ownership=ownership,
        ownership_mismatch=mismatch,
        basics=basics_of(evidence, licence),
        service=service_history(evidence, ownership),
        claims=claims_coverage(evidence, ownership),
    )
