"""Select independently dated events. No seller input or inherited evidence enters this path."""

from __future__ import annotations

import re
from collections import Counter
from collections.abc import Iterator, Sequence
from datetime import date
from uuid import UUID, uuid5

from listing import badge_rules as rules
from listing.car_findings import REPAIR_SCOPES, SEVERE_LOSSES, inspection_findings
from listing.history_events import Event
from listing.history_store import Evidence
from listing.listing_evidence import rule_document, rule_fact
from listing.models import Document, DocumentCheckStatus, Fact


def document_events(doc: rules.DocumentEvidence, today: date) -> Iterator[tuple[str, Event]]:
    """An invoice date is never an incident date. Ignore undated aggregate claims."""
    kind = doc.document.document_type
    if kind == "claims_report" and any(
        name.endswith(".basis") and fact.value not in rules.COUNTED_BASES
        for name, fact in doc.fields.items()
    ):
        # A declaration mixed with official periods has no reliable per-claim attribution.
        return
    if kind == "vehicle_licence" and doc.value("safety_repair.annotation"):
        repaired = doc.dated("safety_repair.date")
        if repaired and repaired <= today:
            yield "safety_repair.annotation", Event(repaired, "safety", "repaired_inspected")
    if kind == "odometer_photo" and doc.document.capture_day and doc.document.capture_day <= today:
        yield from _mileage(doc, "odometer", doc.document.capture_day)
    if kind == "inspection_report":
        inspected = doc.dated("inspection.date")
        if inspected and inspected <= today:
            yield from _mileage(doc, "inspection.odometer", inspected)
    if (
        kind in ("inspection_report", "garage_invoice")
        and doc.document.issue_date_found
        and doc.document.issue_date <= today
    ):
        yield from _mileage(doc, "odometer", doc.document.issue_date)
    for name in sorted(doc.fields):
        if not re.fullmatch(r"(claim|service_visit)\.[1-9][0-9]*\.date", name):
            continue
        day = doc.dated(name)
        if not day or day > today:
            continue
        prefix = name.removesuffix(".date")
        if prefix.startswith("claim.") and kind == "claims_report":
            damage = doc.value(prefix + ".damage_type")
            if damage in (*SEVERE_LOSSES, "partial"):
                yield prefix + ".damage_type", Event(day, "claim", damage)
        if prefix.startswith("service_visit.") and kind == "garage_invoice":
            yield from _visit(doc, prefix, day)


def _mileage(doc: rules.DocumentEvidence, key: str, day: date) -> Iterator[tuple[str, Event]]:
    km = doc.value(key)
    if type(km) is int and 0 < km <= 999999999:
        yield key, Event(day, "mileage", km)


def _visit(doc: rules.DocumentEvidence, prefix: str, day: date) -> Iterator[tuple[str, Event]]:
    yield from _mileage(doc, prefix + ".odometer", day)
    kind = doc.value(prefix + ".kind")
    if kind == "routine":
        yield prefix + ".kind", Event(day, "service", "routine")
    scope = doc.value(prefix + ".repair_scope")
    if scope in REPAIR_SCOPES or kind == "body_repair":
        incident = doc.dated(prefix + ".incident_date")
        if incident and incident > day:
            incident = None
        key = prefix + (".repair_scope" if scope in REPAIR_SCOPES else ".kind")
        value = scope if scope in REPAIR_SCOPES else "unspecified"
        yield key, Event(day, "repair", value, incident=incident)


def validated_sources(
    documents: Sequence[Document], facts: Sequence[Fact], inputs: rules.RuleInputs, vin: str
) -> Iterator[Evidence]:
    registry = rules.Evidence(inputs)
    for reading in registry.readings:
        if reading.source == "registry" and reading.on <= inputs.today:
            fact = registry.registry["last_test_km"]
            yield Evidence(
                UUID(fact.id),
                UUID(fact.id),
                fact.name,
                Event(reading.on, "mileage", reading.km),
                "registry",
            )
    for document in documents:
        if document.check_status != DocumentCheckStatus.done or document.licence_block:
            continue
        verified = [f for f in facts if f.document_id == document.id and f.status == "verified"]
        if any(count > 1 for count in Counter(f.name for f in verified).values()):
            continue
        fields = {f.name: rule_fact(f) for f in verified if f.page and f.quote and f.quote.strip()}
        doc = rules.DocumentEvidence(rule_document(document), fields)
        if rules.normalize_vin(doc.value("vin")) != vin:
            continue
        plate = doc.value("plate")
        if plate is not None and rules.normalize_plate(plate) != registry.value("plate"):
            continue
        # Submission reads have no chunk revision. Their immutable fact IDs change on reread.
        revision = document.reading_revision or uuid5(
            document.id, ",".join(sorted(f.id for f in fields.values()))
        )
        for key, event in document_events(doc, inputs.today):
            yield Evidence(document.id, revision, key, event)
        if document.document_type == "inspection_report":
            single = rules.Evidence(
                rules.RuleInputs(
                    tuple(fields.values()),
                    (doc.document,),
                    (),
                    inputs.licensed_stations,
                    inputs.today,
                )
            )
            for finding in inspection_findings(single):
                if finding.rule_id == "car.safety_fault":
                    day = date.fromisoformat(finding.params["inspection_date"])
                    yield Evidence(
                        document.id,
                        revision,
                        "inspection.finding",
                        Event(day, "safety", "serious_fault"),
                    )
