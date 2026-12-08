"""Badge rules (C-3 to C-8, C-12, C-13, C-17): facts in, badges out.

Pure functions only (B-8, C-10). This module imports nothing that reaches a database, the
network or Bedrock: the caller loads the facts, the registry history rows and the licensed
station lookup, and passes today's date. The colour tables are in `docs/requirements.md`
section 6; each row is one rule id in `RULES`.

Four readings of those tables are fixed here, so the rules can always give a badge:

- A badge on which no colour rule fires gets `<badge>.unconfirmed` (yellow), because a
  badge is never stored without a reason (C-9). This happens, for example, when a licence
  was read but its model field is missing.
- `history.no_claims_report` does not fire when `history.nothing_to_judge` does, so the
  grey History badge of a pre-2017 car with no documents can be reached.
- An adverse finding in a claims report is red at any age; only green needs a report that
  is still valid (C-6, C-17, spec 006a B-2).
- A claims report that is a scan or photo cannot back a green History badge (C-18): where
  `history.clean` would fire, `history.report_not_original` fires instead, and the nudge
  asks for that report again. A scan still counts as evidence of a problem, so its red
  rules fire as usual.
- A dashboard photo whose reading is far from the typed mileage keeps History from green
  (spec 019 MM-1, MM-2): `history.mileage_photo_mismatch` is yellow, so `history.clean`
  cannot fire beside it.
- A mileage with nothing behind it but the seller's word keeps History from green and from
  grey (spec 022 MU-2 to MU-4): `history.mileage_unverified` is yellow, and while it fires
  `history.nothing_to_judge` does not.
"""

from __future__ import annotations

import re
from collections import defaultdict
from dataclasses import dataclass
from datetime import date, datetime
from itertools import groupby
from typing import Any, Literal

RED = "red"
YELLOW = "yellow"
GREEN = "green"
GREY = "grey"
INFO = "info"  # added to the reasons, changes no colour

BADGES = ("identity", "history", "condition")

# Rule id -> the colour it gives. The badge is the part before the dot.
RULES: dict[str, str] = {
    "identity.colour_mismatch": RED,
    "identity.photo_colour_mismatch": YELLOW,
    "identity.ownership_date_mismatch": RED,
    "identity.no_licence": YELLOW,
    "identity.personal_import": YELLOW,
    "identity.mismatch_explained": YELLOW,
    "identity.unconfirmed": YELLOW,
    "identity.licence_matches": GREEN,
    "history.mileage_rollback": RED,
    "history.total_loss_or_theft": RED,
    "history.safety_recall_open": RED,
    "history.commercial_origin": YELLOW,
    "history.owner_is_business": YELLOW,
    "history.structure_or_lpg": YELLOW,
    "history.partial_claims": YELLOW,
    "history.no_claims_report": YELLOW,
    "history.document_expired": YELLOW,
    "history.report_not_original": YELLOW,
    "history.mileage_photo_mismatch": YELLOW,
    "history.mileage_unverified": YELLOW,
    "history.unconfirmed": YELLOW,
    "history.clean": GREEN,
    "history.service_recall_open": INFO,
    "history.nothing_to_judge": GREY,
    "condition.safety_fault": RED,
    "condition.inspection_expired": YELLOW,
    "condition.minor_findings": YELLOW,
    "condition.invoices_only": YELLOW,
    "condition.station_not_licensed": YELLOW,
    "condition.inspection_mismatch": YELLOW,
    "condition.unconfirmed": YELLOW,
    "condition.inspection_ok": GREEN,
    "condition.no_evidence": GREY,
}

COLOUR_PRECEDENCE = (RED, YELLOW, GREEN, GREY)

# C-17: how long a document counts from its issue date.
REPORT_VALID_DAYS = 30
INSPECTION_GREEN_DAYS = 90

# C-12: the possible sources of each badge.
COVERAGE_SOURCES: dict[str, tuple[str, ...]] = {
    "identity": ("registry", "vehicle_licence"),
    "history": ("registry", "claims_report"),
    "condition": ("inspection_report", "garage_invoice"),
}

# C-13: the documents that let a better rule fire, and how long each one stays current.
NUDGES: dict[str, tuple[tuple[str, int | None], ...]] = {
    "identity": (("vehicle_licence", None),),
    "history": (("claims_report", REPORT_VALID_DAYS),),
    "condition": (("inspection_report", INSPECTION_GREEN_DAYS),),
}

COMMERCIAL_ORIGINS = {"leasing", "rental", "driving_school", "state_fleet", "tourism"}
BUSINESS_OWNERS = {"dealer", "company"}
SAFETY_SECTIONS = ("chassis_body", "engine", "gearbox", "airbags")
OTHER_SECTIONS = ("brakes", "suspension")
FIRST_YEAR_WITH_HISTORY = 2017
# C-18: reports that give green on History only as the issuer's original PDF.
ORIGINAL_REQUIRED = ("claims_report",)
SCANNED = "image"  # the read_method of a scan or photo (spec 006b RD-2)
# Spec 019 MM-1: how far the typed mileage may be from the dashboard photo's reading.
PHOTO_MISMATCH_KM = 1000
# MM-4, spec 022 MU-5: History reasons that a dashboard photo clears.
CLEARED_BY_ODOMETER_PHOTO = ("history.mileage_photo_mismatch", "history.mileage_unverified")
_DAMAGE_TYPE = re.compile(r"^claim\.\d+\.damage_type$")


# ---------- inputs and outputs ----------


@dataclass(frozen=True)
class Fact:
    id: str
    source: str  # registry | document | seller
    name: str
    value: Any
    status: str  # verified | unverified
    as_of: date
    document_id: str | None = None


@dataclass(frozen=True)
class Document:
    """A document whose reading was stored with outcome `read`."""

    id: str
    document_type: str
    issue_date: date
    issue_date_found: bool
    uploaded_at: datetime
    read_method: str = "text"  # text | image (a scan or photo)


@dataclass(frozen=True)
class HistoryRow:
    """A previous registry value (registry.history)."""

    field: str
    old_value: str | None
    seen_until: date


@dataclass(frozen=True)
class RuleInputs:
    facts: tuple[Fact, ...]
    documents: tuple[Document, ...]
    history: tuple[HistoryRow, ...]
    licensed_stations: frozenset[str]  # station_number() values found in the licensed list
    today: date
    photo_colour_mismatch: bool = False


@dataclass(frozen=True)
class Reason:
    rule_id: str
    params: dict[str, Any]
    fact_ids: tuple[str, ...]


@dataclass(frozen=True)
class Coverage:
    present: int
    possible: int
    missing: tuple[str, ...]


@dataclass(frozen=True)
class BadgeResult:
    badge: str
    colour: str
    reasons: tuple[Reason, ...]
    coverage: Coverage
    nudges: tuple[str, ...]


@dataclass(frozen=True)
class Evaluation:
    badges: tuple[BadgeResult, ...]
    mileage_label: str


@dataclass(frozen=True)
class FieldMismatch:
    name: str
    registry: Any
    licence: Any


# ---------- normalisation (spec 006a E-3) ----------


def normalize_plate(value: Any) -> str:
    return re.sub(r"\D", "", str(value))


def station_number(value: Any) -> str | None:
    """A licence number as the licensed list keys it: digits, no leading zeros."""
    digits = normalize_plate(value)
    return str(int(digits)) if digits else None


def normalize_vin(value: Any) -> str:
    return re.sub(r"[^A-Z0-9]", "", str(value).upper())


def normalize_text(value: Any) -> str:
    return str(value).strip().casefold()


def as_date(value: Any) -> date | None:
    if isinstance(value, date):
        return value
    try:
        return date.fromisoformat(str(value))
    except ValueError:
        return None


def as_int(value: Any) -> int | None:
    if isinstance(value, bool):
        return None
    try:
        return int(value)
    except (TypeError, ValueError):
        return None


def licence_mismatches(
    licence: dict[str, Any], registry_plate: Any, registry_vin: Any
) -> list[FieldMismatch]:
    """C-2: the licence's plate and VIN against the registry's. A value missing on either
    side is not a mismatch."""
    checks = (
        ("plate", registry_plate, normalize_plate),
        ("vin", registry_vin, normalize_vin),
    )
    return [
        FieldMismatch(name, registry_value, licence[name])
        for name, registry_value, normalize in checks
        if licence.get(name) is not None
        and registry_value is not None
        and normalize(licence[name]) != normalize(registry_value)
    ]


# ---------- the evidence the rules read ----------


@dataclass(frozen=True)
class DocumentEvidence:
    document: Document
    fields: dict[str, Fact]  # verified only

    def field(self, name: str) -> Fact | None:
        return self.fields.get(name)

    def is_current(self, today: date, days: int) -> bool:
        """B-2: a document whose issue date was not found is never current."""
        return self.document.issue_date_found and (today - self.document.issue_date).days <= days

    def is_scan(self) -> bool:
        return self.document.read_method == SCANNED

    def describe(self) -> dict[str, Any]:
        return {
            "document_id": self.document.id,
            "document_type": self.document.document_type,
            "issue_date": self.document.issue_date.isoformat(),
        }


@dataclass(frozen=True)
class Reading:
    """One dated odometer reading on the mileage timeline (C-7)."""

    km: int
    on: date
    source: str  # registry | registry_history | document | seller
    fact_ids: tuple[str, ...]
    document: Document | None = None

    def describe(self) -> dict[str, Any]:
        described: dict[str, Any] = {
            "km": self.km,
            "date": self.on.isoformat(),
            "source": self.source,
        }
        if self.document is not None:
            described["document_id"] = self.document.id
            described["document_type"] = self.document.document_type
        return described


class Evidence:
    """The verified facts of one listing, grouped the way the rules read them (E-4)."""

    def __init__(self, inputs: RuleInputs) -> None:
        verified = [fact for fact in inputs.facts if fact.status == "verified"]
        self.registry = {f.name: f for f in verified if f.source == "registry"}
        self.seller = {f.name: f for f in verified if f.source == "seller"}
        fields: dict[str, dict[str, Fact]] = defaultdict(dict)
        for fact in verified:
            if fact.source == "document" and fact.document_id is not None:
                fields[fact.document_id][fact.name] = fact
        newest_first = sorted(inputs.documents, key=lambda d: (d.issue_date, d.id), reverse=True)
        self.documents = [DocumentEvidence(d, fields[d.id]) for d in newest_first]
        self.licensed_stations = inputs.licensed_stations
        self.today = inputs.today
        self.photo_colour_mismatch = inputs.photo_colour_mismatch
        self.readings = mileage_readings(self, inputs.history)

    def newest(self, document_type: str) -> DocumentEvidence | None:
        return next((d for d in self.documents if d.document.document_type == document_type), None)

    def value(self, name: str) -> Any:
        fact = self.registry.get(name)
        return fact.value if fact is not None else None

    def has_registry_history(self) -> bool:
        """History's registry source: mileage (a reading, or "never tested") and owners."""
        has_mileage = "last_test_km" in self.registry or self.value("never_tested") is True
        return has_mileage and (as_int(self.value("owner_count")) or 0) > 0

    def has_registry_reading(self) -> bool:
        return any(reading.source == "registry" for reading in self.readings)

    def has_document_odometer(self) -> bool:
        """A verified odometer reading on any read document, dated or not."""
        return any(document.field("odometer") is not None for document in self.documents)


def _reason(rule_id: str, facts: list[Fact | None], **params: Any) -> Reason:
    return Reason(rule_id, params, tuple(f.id for f in facts if f is not None))


# ---------- mileage timeline (C-7, C-8) ----------


def _history_readings(history: tuple[HistoryRow, ...]) -> list[Reading]:
    """Earlier last-test readings. Each is dated by the test date replaced in the same load
    when there is one, otherwise by the last day the registry showed it."""
    test_dates = {
        row.seen_until: as_date(row.old_value) for row in history if row.field == "last_test_date"
    }
    readings = []
    for row in history:
        km = as_int(row.old_value) if row.field == "last_test_km" else None
        if km is not None and km > 0:
            on = test_dates.get(row.seen_until) or row.seen_until
            readings.append(Reading(km, on, "registry_history", ()))
    return readings


def _dated_well_enough(document: Document) -> bool:
    """B-3: an inspection or invoice without a found issue date stays off the timeline,
    because its upload day could place an old reading after a newer one (C-6). An odometer
    photo is dated by its upload day, which is when it was taken."""
    undated = not document.issue_date_found
    return not (undated and document.document_type in ("inspection_report", "garage_invoice"))


def mileage_readings(evidence: Evidence, history: tuple[HistoryRow, ...]) -> list[Reading]:
    readings = []
    km_fact = evidence.registry.get("last_test_km")
    date_fact = evidence.registry.get("last_test_date")
    test_date = as_date(date_fact.value) if date_fact else None
    if km_fact is not None and as_int(km_fact.value) and test_date is not None:
        readings.append(
            Reading(as_int(km_fact.value), test_date, "registry", (km_fact.id, date_fact.id))
        )
    readings += _history_readings(history)
    for document in evidence.documents:
        if not _dated_well_enough(document.document):
            continue
        odometer = document.field("odometer")
        km = as_int(odometer.value) if odometer else None
        if km is not None:
            on = document.document.issue_date
            readings.append(Reading(km, on, "document", (odometer.id,), document.document))
    seller = evidence.seller.get("mileage")
    if seller is not None and as_int(seller.value) is not None:
        readings.append(Reading(as_int(seller.value), seller.as_of, "seller", (seller.id,)))
    return readings


def find_rollback(readings: list[Reading]) -> tuple[Reading, Reading] | None:
    """The first reading lower than an earlier-dated one, with the highest earlier reading.
    Readings on the same date are never compared with each other."""
    highest_before: Reading | None = None
    for _day, same_day in groupby(sorted(readings, key=lambda r: r.on), key=lambda r: r.on):
        same_day_readings = list(same_day)
        if highest_before is not None:
            lower = next((r for r in same_day_readings if r.km < highest_before.km), None)
            if lower is not None:
                return highest_before, lower
        best = max(same_day_readings, key=lambda r: r.km)
        if highest_before is None or best.km > highest_before.km:
            highest_before = best
    return None


def fits_timeline(reading: Reading, readings: list[Reading]) -> bool:
    return not any(
        (other.on < reading.on and other.km > reading.km)
        or (other.on > reading.on and other.km < reading.km)
        for other in readings
    )


def mileage_label(evidence: Evidence) -> str:
    """C-8 / B-4."""
    if evidence.has_registry_reading():
        return "registry"
    for reading in evidence.readings:
        document = reading.document
        if (
            document is not None
            and document.document_type in ("inspection_report", "garage_invoice")
            and document.issue_date_found
            and fits_timeline(reading, evidence.readings)
        ):
            return "confirmed_by_document"
    return "seller_reported"


# ---------- identity (C-3) ----------


_PAINT_BASE_COLOURS = {
    "לבן": "white",
    "white": "white",
    "שחור": "black",
    "black": "black",
    "אפור": "grey",
    "grey": "grey",
    "gray": "grey",
    "כסף": "silver",
    "כסוף": "silver",
    "silver": "silver",
    "אדום": "red",
    "red": "red",
    "כחול": "blue",
    "blue": "blue",
    "ירוק": "green",
    "green": "green",
    "צהוב": "yellow",
    "yellow": "yellow",
    "כתום": "orange",
    "orange": "orange",
    "חום": "brown",
    "brown": "brown",
    "בז": "beige",
    "beige": "beige",
    "זהב": "gold",
    "זהוב": "gold",
    "gold": "gold",
    "ברונזה": "bronze",
    "bronze": "bronze",
    "סגול": "purple",
    "purple": "purple",
    "ורוד": "pink",
    "pink": "pink",
    "טורקיז": "turquoise",
    "turquoise": "turquoise",
}
_PAINT_SHADES = {
    "שנהב לבן": ("white", "ivory"),
    "לבן שנהב": ("white", "ivory"),
    "ivory white": ("white", "ivory"),
    "ivory-white": ("white", "ivory"),
    "שן פיל": ("white", "ivory"),
    "תכלת": ("blue", "light"),
    "אפור פלדה": ("grey", "steel"),
    "steel grey": ("grey", "steel"),
    "steel gray": ("grey", "steel"),
}
_PAINT_SHADE_MODIFIERS = {"בהיר": "light", "light": "light", "כהה": "dark", "dark": "dark"}
_PAINT_FINISHES = frozenset({"מטל", "מטלי", "מטאלי", "פנינה", "metallic", "pearl"})


def _paint_colour(label: str) -> tuple[str, str | None] | None:
    """Recognize a whole single-colour label after removing known finish words."""
    label = " ".join(word for word in label.split() if word not in _PAINT_FINISHES)
    if label in _PAINT_SHADES:
        return _PAINT_SHADES[label]
    base, _, modifier = label.partition(" ")
    if base in _PAINT_SHADE_MODIFIERS:
        base, modifier = modifier, base
    family = _PAINT_BASE_COLOURS.get(base)
    shade = _PAINT_SHADE_MODIFIERS.get(modifier)
    if family is None or (modifier and shade is None):
        return None
    return family, shade


def compare_paint_colours(
    first: str, second: str
) -> Literal["compatible", "conflict", "uncertain"]:
    """Compare two paint labels without inferring a family for unknown or mixed colours."""
    first_paint = _paint_colour(normalize_text(first))
    second_paint = _paint_colour(normalize_text(second))
    if first_paint is None or second_paint is None:
        return "uncertain"
    first_family, first_shade = first_paint
    second_family, second_shade = second_paint
    if first_family == second_family and (
        first_shade is None or second_shade is None or first_shade == second_shade
    ):
        return "compatible"
    return "conflict"


def _same(name: str, licence_value: Any, registry_value: Any) -> bool:
    if name == "plate":
        return normalize_plate(licence_value) == normalize_plate(registry_value)
    if name == "vin":
        return normalize_vin(licence_value) == normalize_vin(registry_value)
    if name == "year":
        return as_int(licence_value) == as_int(registry_value)
    if name.endswith("_date"):
        return as_date(licence_value) == as_date(registry_value)
    licence_label = normalize_text(licence_value)
    registry_label = normalize_text(registry_value)
    return licence_label == registry_label or (
        name == "colour" and compare_paint_colours(licence_label, registry_label) == "compatible"
    )


def _explained_or_contradicted(
    evidence: Evidence, licence: DocumentEvidence, name: str, flag_name: str
) -> list[Reason]:
    """A licence value that differs from the registry: explained when the change flag is
    on; for the colour, red when the flag is off. An unknown flag gives neither (C-6)."""
    licence_fact = licence.field(name)
    registry_fact = evidence.registry.get(name)
    flag = evidence.registry.get(flag_name)
    if licence_fact is None or registry_fact is None or flag is None:
        return []
    if _same(name, licence_fact.value, registry_fact.value):
        return []
    used = [licence_fact, registry_fact, flag]
    values = {"field": name, "licence": licence_fact.value, "registry": registry_fact.value}
    if flag.value is True:
        return [_reason("identity.mismatch_explained", used, **values)]
    if name == "colour":
        return [_reason("identity.colour_mismatch", used, **values)]
    return []


def _ownership_date_mismatch(evidence: Evidence, licence: DocumentEvidence) -> list[Reason]:
    """The registry keeps owner periods by month, so the licence date is compared by month."""
    licence_fact = licence.field("ownership_date")
    registry_fact = evidence.registry.get("last_owner_since")
    licence_date = as_date(licence_fact.value) if licence_fact else None
    if licence_date is None or registry_fact is None:
        return []
    if licence_date.strftime("%Y-%m") == registry_fact.value:
        return []
    return [
        _reason(
            "identity.ownership_date_mismatch",
            [licence_fact, registry_fact],
            licence=licence_date.isoformat(),
            registry=registry_fact.value,
        )
    ]


# Licence field -> the registry facts it may match (spec 006a, identity.licence_matches).
LICENCE_MATCHES: dict[str, tuple[str, ...]] = {
    "plate": ("plate",),
    "vin": ("vin",),
    "model": ("model", "commercial_name"),
    "year": ("year",),
    "validity_date": ("test_valid_until",),
}


def _licence_matches(evidence: Evidence, licence: DocumentEvidence) -> list[Reason]:
    used: list[Fact] = []
    for name, registry_names in LICENCE_MATCHES.items():
        licence_fact = licence.field(name)
        match = next(
            (
                evidence.registry[r]
                for r in registry_names
                if r in evidence.registry
                and licence_fact is not None
                and _same(name, licence_fact.value, evidence.registry[r].value)
            ),
            None,
        )
        if match is None:
            return []
        used += [licence_fact, match]
    return [_reason("identity.licence_matches", used, document_id=licence.document.id)]


def identity_reasons(evidence: Evidence) -> list[Reason]:
    reasons = []
    if evidence.photo_colour_mismatch:
        reasons.append(_reason("identity.photo_colour_mismatch", []))
    outcome = evidence.registry.get("lookup_outcome")
    if outcome is not None and outcome.value == "ok_personal_import":
        reasons.append(_reason("identity.personal_import", [outcome]))
    licence = evidence.newest("vehicle_licence")
    if licence is None:
        return [*reasons, _reason("identity.no_licence", [])]
    reasons += _explained_or_contradicted(evidence, licence, "colour", "flag.colour_changed")
    for tyre in ("tyre_front", "tyre_rear"):
        reasons += _explained_or_contradicted(evidence, licence, tyre, "flag.tyre_changed")
    reasons += _ownership_date_mismatch(evidence, licence)
    reasons += _licence_matches(evidence, licence)
    return reasons


# ---------- history (C-4) ----------


def _registry_history_reasons(evidence: Evidence) -> list[Reason]:
    reasons = []
    origin = evidence.registry.get("original_use")
    if origin is not None and origin.value in COMMERCIAL_ORIGINS:
        reasons.append(_reason("history.commercial_origin", [origin], original_use=origin.value))
    owner = evidence.registry.get("owner_type")
    if owner is not None and owner.value in BUSINESS_OWNERS:
        reasons.append(_reason("history.owner_is_business", [owner], owner_type=owner.value))
    for flag_name in ("flag.structural_change", "flag.lpg_added"):
        flag = evidence.registry.get(flag_name)
        if flag is not None and flag.value is True:
            reasons.append(_reason("history.structure_or_lpg", [flag], flag=flag_name))
    for name, fact in evidence.registry.items():
        if name.startswith("recall.") and fact.value == "safety_defect":
            reasons.append(_reason("history.safety_recall_open", [fact], recall_id=name[7:]))
        if name.startswith("recall.") and fact.value == "service_campaign":
            reasons.append(_reason("history.service_recall_open", [fact], recall_id=name[7:]))
    return reasons


def _nothing_to_judge(evidence: Evidence) -> bool:
    first = evidence.registry.get("first_registration")
    year = as_int(str(first.value)[:4]) if first else None
    return year is not None and year < FIRST_YEAR_WITH_HISTORY and not evidence.documents


def _expired(document: DocumentEvidence, today: date, days: int) -> list[Reason]:
    if document.is_current(today, days):
        return []
    return [Reason("history.document_expired", document.describe(), ())]


def _claims_reasons(evidence: Evidence) -> list[Reason]:
    report = evidence.newest("claims_report")
    if report is None:
        no_report = not _nothing_to_judge(evidence)
        return [_reason("history.no_claims_report", [])] if no_report else []
    damage = [f for name, f in report.fields.items() if _DAMAGE_TYPE.match(name)]
    severe = [f for f in damage if f.value in ("total_loss", "theft")]
    partial = [f for f in damage if f.value == "partial"]
    reasons = []
    if severe:
        reasons.append(_reason("history.total_loss_or_theft", severe, **report.describe()))
    if partial:
        reasons.append(_reason("history.partial_claims", partial, **report.describe()))
    return reasons + _expired(report, evidence.today, REPORT_VALID_DAYS)


def _clean(evidence: Evidence, reasons: list[Reason]) -> list[Reason]:
    """Green: registry history, a valid claims report with zero claims, nothing adverse."""
    if any(RULES[r.rule_id] in (RED, YELLOW) for r in reasons):
        return []
    report = evidence.newest("claims_report")
    if report is None or not evidence.has_registry_history():
        return []
    count = report.field("claims_count")
    has_claims = any(_DAMAGE_TYPE.match(name) for name in report.fields)
    zero_claims = count is not None and as_int(count.value) == 0 and not has_claims
    if not zero_claims or not report.is_current(evidence.today, REPORT_VALID_DAYS):
        return []
    scans = _scanned_reports(evidence)
    if scans:
        return [_reason("history.report_not_original", [], **scan.describe()) for scan in scans]
    used = [count, evidence.registry.get("owner_count"), evidence.registry.get("last_test_km")]
    return [_reason("history.clean", used, **report.describe())]


def _scanned_reports(evidence: Evidence) -> list[DocumentEvidence]:
    """C-18: the newest reports of the types in ORIGINAL_REQUIRED that are a scan or photo."""
    newest = [evidence.newest(document_type) for document_type in ORIGINAL_REQUIRED]
    return [report for report in newest if report is not None and report.is_scan()]


def _newest_photo_reading(evidence: Evidence) -> Fact | None:
    """MM-1: the verified reading of the most recently uploaded odometer photo that has one."""
    photos = [
        d
        for d in evidence.documents
        if d.document.document_type == "odometer_photo" and d.field("odometer") is not None
    ]
    newest = max(photos, key=lambda d: d.document.uploaded_at, default=None)
    return newest.field("odometer") if newest is not None else None


def _mileage_photo_mismatch(evidence: Evidence) -> list[Reason]:
    """MM-1, MM-6: the typed mileage against the dashboard photo only. Invoices and
    inspections are older than the listing and are judged by the timeline instead."""
    typed = evidence.seller.get("mileage")
    photo = _newest_photo_reading(evidence)
    typed_km = as_int(typed.value) if typed else None
    photo_km = as_int(photo.value) if photo else None
    if typed_km is None or photo_km is None or abs(typed_km - photo_km) <= PHOTO_MISMATCH_KM:
        return []
    return [
        _reason(
            "history.mileage_photo_mismatch",
            [typed, photo],
            typed_km=typed_km,
            photo_km=photo_km,
        )
    ]


def _mileage_unverified(evidence: Evidence) -> list[Reason]:
    """Spec 022 MU-2, MU-3: on any car, tested or not, a typed mileage that neither the
    registry nor a document backs is the seller's word only."""
    if evidence.has_registry_reading() or evidence.has_document_odometer():
        return []
    typed = evidence.seller.get("mileage")
    typed_km = as_int(typed.value) if typed else None
    return [_reason("history.mileage_unverified", [typed], mileage=typed_km)]


def history_reasons(evidence: Evidence) -> list[Reason]:
    reasons = []
    rollback = find_rollback(evidence.readings)
    if rollback is not None:
        higher, lower = rollback
        reasons.append(
            Reason(
                "history.mileage_rollback",
                {"higher": higher.describe(), "lower": lower.describe()},
                higher.fact_ids + lower.fact_ids,
            )
        )
    reasons += _mileage_photo_mismatch(evidence)
    unverified = _mileage_unverified(evidence)
    reasons += unverified
    reasons += _registry_history_reasons(evidence)
    reasons += _claims_reasons(evidence)
    if _nothing_to_judge(evidence) and not unverified:
        reasons.append(
            _reason("history.nothing_to_judge", [evidence.registry.get("first_registration")])
        )
    return reasons + _clean(evidence, reasons)


# ---------- condition (C-5) ----------


def _findings(inspection: DocumentEvidence, sections: tuple[str, ...], level: str) -> list[Fact]:
    found = [inspection.field(f"finding.{section}") for section in sections]
    return [fact for fact in found if fact is not None and fact.value == level]


def _station_licensed(evidence: Evidence, inspection: DocumentEvidence) -> bool:
    number = inspection.field("station_licence_number")
    return number is not None and station_number(number.value) in evidence.licensed_stations


def _odometer_fits(evidence: Evidence, inspection: DocumentEvidence) -> bool | None:
    """None when the inspection carries no verified odometer reading."""
    reading = next((r for r in evidence.readings if r.document == inspection.document), None)
    return None if reading is None else fits_timeline(reading, evidence.readings)


def _inspection_mismatch(evidence: Evidence, inspection: DocumentEvidence) -> list[Reason]:
    vin = inspection.field("vin")
    registry_vin = evidence.registry.get("vin")
    odometer = inspection.field("odometer")
    vin_differs = (
        vin is not None
        and registry_vin is not None
        and not _same("vin", vin.value, registry_vin.value)
    )
    odometer_off = _odometer_fits(evidence, inspection) is False
    if not vin_differs and not odometer_off:
        return []
    return [
        _reason(
            "condition.inspection_mismatch",
            [vin, registry_vin, odometer],
            vin_differs=vin_differs,
            odometer_off_timeline=odometer_off,
            **inspection.describe(),
        )
    ]


def _matches_registry(evidence: Evidence, inspection: DocumentEvidence, name: str) -> bool:
    document_fact = inspection.field(name)
    registry_fact = evidence.registry.get(name)
    if document_fact is None or registry_fact is None:
        return False
    return _same(name, document_fact.value, registry_fact.value)


def _inspection_ok(evidence: Evidence, inspection: DocumentEvidence) -> list[Reason]:
    if (
        not inspection.is_current(evidence.today, INSPECTION_GREEN_DAYS)
        or not _station_licensed(evidence, inspection)
        or not _matches_registry(evidence, inspection, "plate")
        or not _matches_registry(evidence, inspection, "vin")
        or _odometer_fits(evidence, inspection) is not True
        or _findings(inspection, SAFETY_SECTIONS, "fault")
    ):
        return []
    used_names = ("plate", "vin", "odometer", "station_licence_number")
    used = [inspection.field(name) for name in used_names]
    return [_reason("condition.inspection_ok", used, **inspection.describe())]


def condition_reasons(evidence: Evidence) -> list[Reason]:
    inspection = evidence.newest("inspection_report")
    if inspection is None:
        if evidence.newest("garage_invoice") is not None:
            return [_reason("condition.invoices_only", [])]
        return [_reason("condition.no_evidence", [])]
    described = inspection.describe()
    reasons = []
    faults = _findings(inspection, SAFETY_SECTIONS, "fault")
    if faults:
        sections = [f.name.removeprefix("finding.") for f in faults]
        reasons.append(_reason("condition.safety_fault", faults, sections=sections, **described))
    if not inspection.is_current(evidence.today, INSPECTION_GREEN_DAYS):
        reasons.append(_reason("condition.inspection_expired", [], **described))
    lesser = _findings(inspection, SAFETY_SECTIONS + OTHER_SECTIONS, "minor")
    lesser += _findings(inspection, OTHER_SECTIONS, "fault")
    if lesser:
        reasons.append(_reason("condition.minor_findings", lesser, **described))
    if not _station_licensed(evidence, inspection):
        station = inspection.field("station_licence_number")
        reasons.append(_reason("condition.station_not_licensed", [station], **described))
    reasons += _inspection_mismatch(evidence, inspection)
    return reasons + _inspection_ok(evidence, inspection)


# ---------- combining: colour, coverage, nudges ----------


def coverage(evidence: Evidence, badge: str) -> Coverage:
    present_registry = {
        "identity": "lookup_outcome" in evidence.registry,
        "history": evidence.has_registry_history(),
    }
    missing = [
        source
        for source in COVERAGE_SOURCES[badge]
        if not (
            present_registry.get(badge, False)
            if source == "registry"
            else evidence.newest(source) is not None
        )
    ]
    possible = len(COVERAGE_SOURCES[badge])
    return Coverage(possible - len(missing), possible, tuple(missing))


def nudges(
    evidence: Evidence, badge: str, colour: str, reasons: tuple[Reason, ...]
) -> tuple[str, ...]:
    """C-13: documents that are missing, or no longer current, for a badge that is not green.
    MM-4, spec 022 MU-5: a dashboard photo that agrees clears a disagreeing photo or a
    mileage nobody verified."""
    if colour == GREEN:
        return ()

    def wanted(document_type: str, valid_days: int | None) -> bool:
        document = evidence.newest(document_type)
        if document is None:
            return True
        if document_type in ORIGINAL_REQUIRED and document.is_scan():
            return True  # C-18: the original PDF from the issuer
        return valid_days is not None and not document.is_current(evidence.today, valid_days)

    wanted_documents = tuple(name for name, valid_days in NUDGES[badge] if wanted(name, valid_days))
    if any(r.rule_id in CLEARED_BY_ODOMETER_PHOTO for r in reasons):
        wanted_documents += ("odometer_photo",)
    return wanted_documents


def combine(badge: str, fired: list[Reason]) -> tuple[str, tuple[Reason, ...]]:
    """The worst colour any firing rule gives; its reasons, plus the informational ones."""
    colours = {RULES[reason.rule_id] for reason in fired}
    colour = next((c for c in COLOUR_PRECEDENCE if c in colours), None)
    if colour is None:
        fired = [Reason(f"{badge}.unconfirmed", {}, ()), *fired]
        colour = YELLOW
    return colour, tuple(r for r in fired if RULES[r.rule_id] in (colour, INFO))


BADGE_RULES = {
    "identity": identity_reasons,
    "history": history_reasons,
    "condition": condition_reasons,
}


def evaluate(inputs: RuleInputs) -> Evaluation:
    evidence = Evidence(inputs)
    badges = []
    for badge in BADGES:
        colour, reasons = combine(badge, BADGE_RULES[badge](evidence))
        badges.append(
            BadgeResult(
                badge,
                colour,
                reasons,
                coverage(evidence, badge),
                nudges(evidence, badge, colour, reasons),
            )
        )
    return Evaluation(tuple(badges), mileage_label(evidence))
