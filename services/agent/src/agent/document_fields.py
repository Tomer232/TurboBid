"""The type-independent fact catalogue (037 overview, section 3)."""

from __future__ import annotations

import enum
import re


class FieldKind(enum.StrEnum):
    plate = "plate"
    vin = "vin"
    vin_ending = "vin_ending"
    date = "date"
    date_may_be_future = "date_may_be_future"
    odometer = "odometer"
    count = "count"
    percent = "percent"
    year = "year"
    text = "text"
    short_text = "short_text"
    equipment = "equipment"
    note_or_work = "note_or_work"
    damage_type = "damage_type"
    claims_basis = "claims_basis"
    service_kind = "service_kind"
    repair_scope = "repair_scope"
    use = "use"
    finding = "finding"


ENUM_VALUES = {
    FieldKind.damage_type: ("partial", "theft", "total_loss"),
    FieldKind.claims_basis: (
        "official_report",
        "insurer_report",
        "insurer_record",
        "previous_insurer_letter",
        "declaration",
        "not_verified",
    ),
    FieldKind.service_kind: ("routine", "repair", "body_repair"),
    # 051a A1: the extent a repair record states. The badge rules decide what it means.
    FieldKind.repair_scope: ("cosmetic_only", "significant", "serious_structural", "unspecified"),
    FieldKind.use: ("private", "commercial"),
    FieldKind.finding: ("ok", "minor", "fault"),
}

TEXT_LIMITS = {FieldKind.equipment: 80, FieldKind.note_or_work: 200}
SHORT_TEXT_LIMIT = 80
INSPECTION_SECTIONS = ("engine", "gearbox", "brakes", "suspension", "chassis_body", "airbags")

FIELDS = {
    "plate": FieldKind.plate,
    "vin": FieldKind.vin,
    "vin_ending": FieldKind.vin_ending,
    "make": FieldKind.short_text,
    "model": FieldKind.short_text,
    "year": FieldKind.year,
    "colour": FieldKind.short_text,
    "ownership_date": FieldKind.date,
    "validity_date": FieldKind.date_may_be_future,
    # The period the document's own policy covers; never claims evidence (spec 042 PC-1).
    "policy_period.from": FieldKind.date_may_be_future,
    "policy_period.to": FieldKind.date_may_be_future,
    "tyre_front": FieldKind.text,
    "tyre_rear": FieldKind.text,
    "use": FieldKind.use,
    "odometer": FieldKind.odometer,
    "inspection.date": FieldKind.date,
    "inspection.station_name": FieldKind.short_text,
    "inspection.station_licence_number": FieldKind.text,
    "inspection.odometer": FieldKind.odometer,
    **{f"inspection.finding.{section}": FieldKind.finding for section in INSPECTION_SECTIONS},
    # 051a A1: a vehicle licence's record of repaired and inspected safety damage. The date
    # belongs to the repair, never to the accident.
    "safety_repair.annotation": FieldKind.note_or_work,
    "safety_repair.date": FieldKind.date,
}

INDEXED_FIELDS: dict[str, tuple[int, dict[str, FieldKind]]] = {
    "claims_period": (
        10,
        {
            ".insurer": FieldKind.short_text,
            ".from": FieldKind.date,
            ".to": FieldKind.date_may_be_future,
            ".claims_count": FieldKind.count,
            ".basis": FieldKind.claims_basis,
        },
    ),
    "claim": (
        20,
        {
            ".date": FieldKind.date,
            ".damage_type": FieldKind.damage_type,
            ".loss_of_value_percent": FieldKind.percent,
        },
    ),
    "service_visit": (
        20,
        {
            ".date": FieldKind.date,
            ".odometer": FieldKind.odometer,
            ".garage_name": FieldKind.short_text,
            ".garage_licence_number": FieldKind.text,
            ".work": FieldKind.note_or_work,
            ".kind": FieldKind.service_kind,
            ".repair_scope": FieldKind.repair_scope,
            # The incident the repair refers to, only as printed; never the visit date.
            ".incident_date": FieldKind.date,
        },
    ),
    "equipment": (20, {"": FieldKind.equipment}),
    "note": (10, {"": FieldKind.note_or_work}),
}

_INDEXED_NAME = re.compile(r"([a-z_]+)\.([1-9][0-9]*)(.*)")


def field_kind(name: str) -> FieldKind | None:
    """Look up a field without regard to the document's label."""
    if name in FIELDS:
        return FIELDS[name]
    match = _INDEXED_NAME.fullmatch(name)
    if match and match[1] in INDEXED_FIELDS:
        return INDEXED_FIELDS[match[1]][1].get(match[3])
    return None


def exceeds_catalogue_limit(name: str) -> bool:
    match = _INDEXED_NAME.fullmatch(name)
    if not match or match[1] not in INDEXED_FIELDS:
        return False
    limit, parts = INDEXED_FIELDS[match[1]]
    index = match[2]
    # Comparing lengths first also handles arbitrarily long strings from malformed replies.
    return match[3] in parts and (len(index) > len(str(limit)) or int(index) > limit)
