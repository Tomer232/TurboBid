"""Render searchable document chunks from verified catalogue facts (037a CK-1, CK-2)."""

from __future__ import annotations

from collections import defaultdict
from dataclasses import dataclass
from datetime import date

from agent.document_fields import INDEXED_FIELDS
from agent.schemas import DocumentReading, DocumentType, FieldStatus, ReadField, ReadOutcome

DOCUMENT_TYPE_NAMES = {
    DocumentType.claims_report: "Insurance claims report / דוח תביעות ביטוח",
    DocumentType.insurance_policy: "Insurance policy / פוליסת ביטוח",
    DocumentType.inspection_report: "Vehicle inspection report / דוח בדיקת רכב",
    DocumentType.garage_invoice: "Garage invoice / חשבונית מוסך",
    DocumentType.other: "Document / מסמך",
}

FIELD_LABELS = {
    "claims_period.insurer": "מבטח / Insurer",
    "claims_period.from": "תחילת תקופה / Period start",
    "claims_period.to": "סיום תקופה / Period end",
    "claims_period.claims_count": "מספר תביעות / Claim count",
    "claims_period.basis": "מקור המידע / Claims evidence",
    "policy_period.from": "תחילת ביטוח / Coverage start",
    "policy_period.to": "סיום ביטוח / Coverage end",
    "claim.date": "תאריך תביעה / Claim date",
    "claim.damage_type": "סוג נזק / Damage type",
    "claim.loss_of_value_percent": "אחוז ירידת ערך / Loss of value (%)",
    "service_visit.date": "תאריך טיפול / Service date",
    "service_visit.odometer": "מד מרחק / Odometer",
    "service_visit.garage_name": "שם מוסך / Garage name",
    "service_visit.garage_licence_number": "רישיון מוסך / Garage licence number",
    "service_visit.work": "תיאור העבודה / Work",
    "service_visit.kind": "סוג טיפול / Service kind",
    "service_visit.repair_scope": "היקף התיקון / Repair scope",
    "service_visit.incident_date": "תאריך אירוע / Incident date",
    "inspection.date": "תאריך בדיקה / Inspection date",
    "inspection.station_name": "מכון בדיקה / Inspection station",
    "inspection.station_licence_number": "רישיון מכון / Station licence number",
    "inspection.odometer": "מד מרחק / Odometer",
    "inspection.finding.engine": "מנוע / Engine",
    "inspection.finding.gearbox": "תיבת הילוכים / Gearbox",
    "inspection.finding.brakes": "בלמים / Brakes",
    "inspection.finding.suspension": "מתלים / Suspension",
    "inspection.finding.chassis_body": "שלדה ומרכב / Chassis and body",
    "inspection.finding.airbags": "כריות אוויר / Airbags",
    "equipment": "ציוד / Equipment",
    "note": "הערה על הרכב / Car note",
}


@dataclass(frozen=True)
class DocumentPiece:
    page: int
    position: int
    text: str
    embedded_text: str


def document_prefix(
    document_type: DocumentType, issue_date: date | None, issuer: str | None
) -> str:
    parts = [DOCUMENT_TYPE_NAMES[document_type]]
    if issue_date is not None:
        parts.append(issue_date.isoformat())
    if issuer:
        parts.append(issuer)
    return " | ".join(parts)


def document_pieces(reading: DocumentReading) -> list[DocumentPiece]:
    if reading.outcome != ReadOutcome.read or reading.document_type not in DOCUMENT_TYPE_NAMES:
        return []
    groups = verified_groups(reading.fields)
    prefix = document_prefix(reading.document_type, reading.issue_date, reading.issuer)
    pieces = []
    for group, fields in groups.items():
        if group.startswith("claim."):
            continue
        if group.startswith("claims_period."):
            fields = fields + claims_in_period(fields, groups)
        text = "\n".join(render_field(field) for field in fields)
        pieces.append(DocumentPiece(fields[0].page, len(pieces), text, f"{prefix}\n{text}"))
    return pieces


def verified_groups(fields: list[ReadField]) -> dict[str, list[ReadField]]:
    groups: dict[str, list[ReadField]] = defaultdict(list)
    for field in fields:
        kind, _, name = field.name.partition(".")
        if (
            not name
            or field.status != FieldStatus.verified
            or label_key(field.name) not in FIELD_LABELS
        ):
            continue
        if kind in INDEXED_FIELDS and kind != "equipment":
            group = f"{kind}.{name.partition('.')[0]}"
        else:
            group = kind
        groups[group].append(field)
    return groups


def claims_in_period(
    period: list[ReadField], groups: dict[str, list[ReadField]]
) -> list[ReadField]:
    dates = {field.name.rsplit(".", 1)[1]: str(field.value) for field in period}
    start, end = dates.get("from"), dates.get("to")
    if start is None or end is None:
        return []
    # Verified dates have the ISO format, so string order gives date order.
    return [
        field
        for group, fields in groups.items()
        if group.startswith("claim.")
        and any(f.name.endswith(".date") and start <= str(f.value) <= end for f in fields)
        for field in fields
    ]


def label_key(name: str) -> str:
    kind, _, suffix = name.partition(".")
    if kind in INDEXED_FIELDS:
        part = suffix.partition(".")[2]
        return f"{kind}.{part}" if part else kind
    return name


def render_field(field: ReadField) -> str:
    return f'{FIELD_LABELS[label_key(field.name)]}: {field.value}\n"{field.quote}"'
