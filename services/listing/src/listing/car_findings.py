"""What the evidence establishes about the vehicle itself (051a A6, 051 §2 Findings).

Every finding is kept; the verdict picks the colour. Public parameters name document types
and dates, never a file.
"""

from __future__ import annotations

import re
from collections import defaultdict
from dataclasses import dataclass
from datetime import date

from listing.badge_rules import (
    COMMERCIAL_ORIGINS,
    INSPECTION_VALID_DAYS,
    OTHER_SECTIONS,
    SAFETY_SECTIONS,
    DocumentEvidence,
    Evidence,
    Fact,
    Reading,
    as_date,
    find_rollback,
    station_number,
)
from listing.disclosure_evidence import DisclosureEvidence
from listing.disclosure_rules import Finding, finding
from listing.history_events import Event

REPAIR_SCOPES = ("cosmetic_only", "significant", "serious_structural", "unspecified")
SEVERE_LOSSES = ("total_loss", "theft")
REGISTRY_MODIFICATIONS = (
    "flag.colour_changed",
    "flag.tyre_changed",
    "flag.lpg_added",
    "flag.structural_change",
)
# 051c records the seller's answer to a long service gap as this seller fact.
SERVICE_GAP_RESPONSE = "service_gap_response"
_GROUP = re.compile(r"(claim|service_visit)\.([1-9][0-9]*)\.")


def _groups(document: DocumentEvidence, kind: str) -> list[str]:
    """The prefixes of one indexed group, such as `claim.2`, in index order."""
    found = {
        match[0].rstrip(".")
        for name in document.fields
        if (match := _GROUP.match(name)) and match[1] == kind
    }
    return sorted(found, key=lambda prefix: int(prefix.rpartition(".")[2]))


def _ids(*facts: Fact | None) -> tuple[str, ...]:
    return tuple(fact.id for fact in facts if fact is not None)


def _iso(day: date | None) -> str | None:
    return day.isoformat() if day else None


# ---------- incidents and repairs ----------


@dataclass(frozen=True)
class RepairRecord:
    scope: str | None  # None: a body repair whose record states no extent
    incident: date | None  # only as printed on the record
    repaired_on: date | None
    document_type: str | None
    fact_ids: tuple[str, ...]
    precision: str = "day"

    def params(self) -> dict[str, str | None]:
        dates = {
            "repair_date": _iso(self.repaired_on),
            "incident_date": _iso(self.incident),
        }
        if self.document_type is None:
            return dates | {"source": "vehicle_history", "precision": self.precision}
        return dates | {"document_type": self.document_type}


def repair_records(evidence: Evidence) -> list[RepairRecord]:
    records = []
    for document in evidence.documents:
        for prefix in _groups(document, "service_visit"):
            scope = document.field(f"{prefix}.repair_scope")
            kind = document.field(f"{prefix}.kind")
            stated = scope.value if scope is not None and scope.value in REPAIR_SCOPES else None
            if stated is None and (kind is None or kind.value != "body_repair"):
                continue
            incident = document.field(f"{prefix}.incident_date")
            repaired = document.field(f"{prefix}.date")
            records.append(
                RepairRecord(
                    scope=stated,
                    incident=as_date(incident.value) if incident else None,
                    repaired_on=as_date(repaired.value) if repaired else None,
                    document_type=document.document.document_type,
                    fact_ids=_ids(scope, kind, incident, repaired),
                )
            )
    return records


def cosmetic_incidents(records: list[RepairRecord]) -> set[date]:
    """Incidents whose every linked record explicitly limits the work to cosmetic damage.
    Any other linked record contradicts the limited scope."""
    linked: dict[date, list[RepairRecord]] = defaultdict(list)
    for record in records:
        if record.incident is not None:
            linked[record.incident].append(record)
    return {
        incident
        for incident, records_of_incident in linked.items()
        if all(record.scope == "cosmetic_only" for record in records_of_incident)
    }


def repair_findings(records: list[RepairRecord], cosmetic: set[date]) -> list[Finding]:
    findings = []
    for record in records:
        match record.scope:
            case "serious_structural":
                rule_id = "car.serious_structural_damage"
            case "significant":
                rule_id = "car.significant_damage"
            case "cosmetic_only" if record.incident is None or record.incident in cosmetic:
                rule_id = "car.cosmetic_repair"
            case "cosmetic_only":
                continue  # the contradicting record carries the finding
            case _:
                rule_id = "car.body_repair_unresolved"
        findings.append(finding(rule_id, record.fact_ids, **record.params()))
    return findings


def claim_findings(evidence: Evidence, cosmetic: set[date]) -> list[Finding]:
    """A claim is never called an accident. Only a matched cosmetic-only repair reduces a
    partial claim to the repair's notice."""
    findings = []
    for document in evidence.documents:
        document_type = document.document.document_type
        claims = _groups(document, "claim")
        for prefix in claims:
            on_fact = document.field(f"{prefix}.date")
            damage = document.field(f"{prefix}.damage_type")
            on = as_date(on_fact.value) if on_fact else None
            ids = _ids(on_fact, damage)
            params = {"claim_date": _iso(on), "document_type": document_type}
            if damage is not None and damage.value in SEVERE_LOSSES:
                findings.append(
                    finding("car.total_loss_or_theft", ids, damage=damage.value, **params)
                )
            elif on is None or on not in cosmetic:
                findings.append(finding("car.claim_unresolved", ids, **params))
        counts = [fact for name, fact in document.fields.items() if _positive_count(name, fact)]
        if counts and not claims:
            total = sum(fact.value for fact in counts)
            findings.append(
                finding(
                    "car.claim_unresolved",
                    _ids(*counts),
                    claims_count=total,
                    document_type=document_type,
                )
            )
    return findings


def _positive_count(name: str, fact: Fact) -> bool:
    return name.endswith(".claims_count") and type(fact.value) is int and fact.value > 0


def licence_safety_repair(evidence: Evidence) -> list[Finding]:
    """The licence's printed date is the repair's, never an accident's."""
    for document in evidence.documents:
        if document.document.document_type != "vehicle_licence":
            continue
        annotation = document.field("safety_repair.annotation")
        repaired = document.field("safety_repair.date")
        if annotation is not None or repaired is not None:
            repair_date = as_date(repaired.value) if repaired else None
            return [
                finding(
                    "car.safety_damage_repaired",
                    _ids(annotation, repaired),
                    repair_date=_iso(repair_date),
                )
            ]
    return []


# ---------- inspection, registry and mileage ----------


def _inspection_date(inspection: DocumentEvidence) -> date | None:
    document = inspection.document
    return inspection.dated("inspection.date") or (
        document.issue_date if document.issue_date_found else None
    )


def _inspection_notices(evidence: Evidence, inspection: DocumentEvidence) -> list[Finding]:
    on = _inspection_date(inspection)
    params = {"inspection_date": _iso(on)}
    notices = []
    if on is None or not 0 <= (evidence.today - on).days <= INSPECTION_VALID_DAYS:
        notices.append(
            finding("car.inspection_expired", _ids(inspection.field("inspection.date")), **params)
        )
    station = inspection.field("inspection.station_licence_number")
    if station is None or station_number(station.value) not in evidence.licensed_stations:
        notices.append(finding("car.station_not_licensed", _ids(station), **params))
    return notices


def _inspection_faults(inspection: DocumentEvidence) -> list[Finding]:
    def found(sections: tuple[str, ...], level: str) -> list[Fact]:
        facts = [inspection.field(f"inspection.finding.{section}") for section in sections]
        return [fact for fact in facts if fact is not None and fact.value == level]

    params = {"inspection_date": _iso(_inspection_date(inspection))}
    faults = found(SAFETY_SECTIONS, "fault")
    if faults:
        sections = [fact.name.removeprefix("inspection.finding.") for fact in faults]
        return [finding("car.safety_fault", _ids(*faults), sections=sections, **params)]
    lesser = found(SAFETY_SECTIONS + OTHER_SECTIONS, "minor") + found(OTHER_SECTIONS, "fault")
    return [finding("car.minor_findings", _ids(*lesser), **params)] if lesser else []


def inspection_findings(evidence: Evidence) -> list[Finding]:
    """The faults of the newest eligible inspection, else the notices of the newest one."""
    inspections = sorted(
        (
            document
            for document in evidence.documents
            if document.document.document_type == "inspection_report"
            or any(name.startswith("inspection.") for name in document.fields)
        ),
        key=lambda inspection: _inspection_date(inspection) or date.min,
        reverse=True,
    )
    newest_notices: list[Finding] | None = None
    for inspection in inspections:
        notices = _inspection_notices(evidence, inspection)
        if not notices:
            return _inspection_faults(inspection)
        newest_notices = newest_notices or notices
    return newest_notices or []


def registry_findings(evidence: Evidence) -> list[Finding]:
    """A change flag is context only: it never establishes collision or structural damage."""
    registry = evidence.registry
    findings = []
    outcome = registry.get("lookup_outcome")
    if outcome is not None and outcome.value == "ok_personal_import":
        findings.append(finding("car.personal_import", _ids(outcome)))
    origin = registry.get("original_use")
    if origin is not None and origin.value in COMMERCIAL_ORIGINS:
        findings.append(finding("car.commercial_origin", _ids(origin), original_use=origin.value))
    for name in REGISTRY_MODIFICATIONS:
        flag = registry.get(name)
        if flag is not None and flag.value is True:
            findings.append(finding("car.registry_modification", _ids(flag), flag=name))
    recalls = {
        "safety_defect": "car.safety_recall_open",
        "service_campaign": "car.service_recall_open",
    }
    for name, fact in registry.items():
        if name.startswith("recall.") and fact.value in recalls:
            findings.append(
                finding(recalls[fact.value], _ids(fact), recall_id=name.removeprefix("recall."))
            )
    return findings


def _reading_params(reading: Reading) -> dict[str, object]:
    document = reading.document
    return {
        "km": reading.km,
        "date": reading.on.isoformat(),
        "source": reading.source,
        "document_type": document.document_type if document else None,
    }


def rollback_findings(evidence: Evidence, history: tuple[Event, ...] = ()) -> list[Finding]:
    """Two dated readings are needed: one reading never establishes a reversal."""
    retained = [
        Reading(int(event.value), event.on, "vehicle_history", ())
        for event in history
        if event.kind == "mileage" and event.precision == "day"
    ]
    rollback = find_rollback(evidence.readings + retained)
    if rollback is None:
        return []
    higher, lower = rollback
    source = {}
    if "vehicle_history" in (higher.source, lower.source):
        source = {"source": "vehicle_history", "precision": "day"}
    return [
        finding(
            "car.mileage_rollback",
            higher.fact_ids + lower.fact_ids,
            higher=_reading_params(higher),
            lower=_reading_params(lower),
            **source,
        )
    ]


def missed_service_findings(checked: DisclosureEvidence) -> list[Finding]:
    """Only the seller's explicit confirmation, during an open gap, establishes missed care.
    Missing paperwork, storage or a model's reading of free text never does."""
    response = checked.evidence.seller.get(SERVICE_GAP_RESPONSE)
    service = checked.service
    if response is None or response.value != "no_service_performed" or not service.gap_open:
        return []
    return [finding("car.missed_service_confirmed", _ids(response), since=_iso(service.gap_from))]


def retained_findings(history: tuple[Event, ...], cosmetic: set[date]) -> list[Finding]:
    findings = []
    for event in history:
        source = {"source": "vehicle_history", "precision": event.precision}
        day = event.on.isoformat()
        if event.kind == "claim":
            if event.value in SEVERE_LOSSES:
                findings.append(
                    finding("car.total_loss_or_theft", damage=event.value, claim_date=day, **source)
                )
            elif event.on not in cosmetic or event.precision != "day":
                findings.append(finding("car.claim_unresolved", claim_date=day, **source))
        elif event.kind == "safety":
            if event.value == "repaired_inspected":
                findings.append(finding("car.safety_damage_repaired", repair_date=day, **source))
            else:
                findings.append(finding("car.safety_fault", inspection_date=day, **source))
    return findings


def car_findings(checked: DisclosureEvidence, history: tuple[Event, ...] = ()) -> list[Finding]:
    evidence = checked.evidence
    records = repair_records(evidence)
    records.extend(
        RepairRecord(str(event.value), event.incident, event.on, None, (), event.precision)
        for event in history
        if event.kind == "repair"
    )
    cosmetic = cosmetic_incidents(records)
    return [
        *rollback_findings(evidence, history),
        *retained_findings(history, cosmetic),
        *claim_findings(evidence, cosmetic),
        *repair_findings(records, cosmetic),
        *licence_safety_repair(evidence),
        *inspection_findings(evidence),
        *registry_findings(evidence),
        *missed_service_findings(checked),
    ]
