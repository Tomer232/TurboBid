"""The fixed field names of each document type (D-5, 006 overview section 3) and the kind of
value each one holds. The kind decides which validation rule applies (D-7)."""

from __future__ import annotations

import enum
import re

from agent.schemas import DocumentType


class FieldKind(enum.StrEnum):
    plate = "plate"
    vin = "vin"
    date = "date"
    # A date that may lie ahead: the licence's validity date, the end of a claims period (VA-1).
    date_may_be_future = "date_may_be_future"
    odometer = "odometer"
    count = "count"
    year = "year"
    text = "text"
    flag = "flag"
    damage_type = "damage_type"
    finding = "finding"


ENUM_VALUES = {
    FieldKind.damage_type: frozenset({"partial", "theft", "total_loss"}),
    FieldKind.finding: frozenset({"ok", "minor", "fault"}),
}

INSPECTION_SECTIONS = ("engine", "gearbox", "brakes", "suspension", "chassis_body", "airbags")

FIELDS: dict[DocumentType, dict[str, FieldKind]] = {
    DocumentType.vehicle_licence: {
        "plate": FieldKind.plate,
        "vin": FieldKind.vin,
        "make": FieldKind.text,
        "model": FieldKind.text,
        "year": FieldKind.year,
        "colour": FieldKind.text,
        "ownership_date": FieldKind.date,
        "validity_date": FieldKind.date_may_be_future,
        "tyre_front": FieldKind.text,
        "tyre_rear": FieldKind.text,
        "lien_remark": FieldKind.flag,
    },
    DocumentType.claims_report: {
        "plate": FieldKind.plate,
        "issue_date": FieldKind.date,
        "period_from": FieldKind.date,
        "period_to": FieldKind.date_may_be_future,
        "claims_count": FieldKind.count,
    },
    DocumentType.lien_report: {
        "plate": FieldKind.plate,
        "issue_date": FieldKind.date,
        "active_pledges": FieldKind.count,
    },
    DocumentType.inspection_report: {
        "plate": FieldKind.plate,
        "vin": FieldKind.vin,
        "date": FieldKind.date,
        "station_name": FieldKind.text,
        "station_licence_number": FieldKind.text,
        "odometer": FieldKind.odometer,
        **{f"finding.{section}": FieldKind.finding for section in INSPECTION_SECTIONS},
    },
    DocumentType.garage_invoice: {
        "plate": FieldKind.plate,
        "date": FieldKind.date,
        "garage_name": FieldKind.text,
        "odometer": FieldKind.odometer,
        "work_summary": FieldKind.text,
    },
    DocumentType.odometer_photo: {"odometer": FieldKind.odometer},
    DocumentType.other: {},
}

# A claims report repeats these per claim, as `claim.N.<part>` with N counted from 1.
CLAIM_PARTS = {
    "date": FieldKind.date,
    "damage_type": FieldKind.damage_type,
    "status": FieldKind.text,
}
CLAIM_NAME = re.compile(r"^claim\.[1-9][0-9]{0,2}\.(date|damage_type|status)$")


def field_kind(document_type: DocumentType, name: str) -> FieldKind | None:
    """The kind of a field name for this type, or None when the type has no such field."""
    if name in FIELDS[document_type]:
        return FIELDS[document_type][name]
    if document_type == DocumentType.claims_report:
        match = CLAIM_NAME.match(name)
        if match:
            return CLAIM_PARTS[match.group(1)]
    return None
