"""Evaluate verified catalogue and registry facts without I/O (037b, C-10)."""

from __future__ import annotations

import re
from collections import Counter, defaultdict
from dataclasses import dataclass
from datetime import UTC, date, datetime, timedelta
from itertools import groupby, pairwise
from typing import Any, Literal
from zoneinfo import ZoneInfo

ISRAEL = ZoneInfo("Asia/Jerusalem")

RED = "red"
YELLOW = "yellow"
GREEN = "green"
GREY = "grey"
NOTICE = "notice"
BADGES = ("seller", "car")

RULES: dict[str, str] = {
    "seller.licence_colour_mismatch": RED,
    "seller.licence_ownership_date_mismatch": RED,
    "seller.no_licence": YELLOW,
    "seller.licence_incomplete": YELLOW,
    "seller.photo_colour_mismatch": YELLOW,
    "seller.claims_not_covered": YELLOW,
    "seller.claims_report_not_original": YELLOW,
    "seller.mileage_unverified": YELLOW,
    "seller.no_service_records": YELLOW,
    "seller.inspection_expired": NOTICE,
    "seller.station_not_licensed": NOTICE,
    "seller.complete": GREEN,
    "car.licence_colour_mismatch": RED,
    "car.licence_ownership_date_mismatch": RED,
    "car.mileage_rollback": RED,
    "car.total_loss_or_theft": RED,
    "car.safety_recall_open": RED,
    "car.safety_fault": RED,
    "car.claims_found": YELLOW,
    "car.structure_or_lpg": YELLOW,
    "car.body_repair": YELLOW,
    "car.service_overdue": YELLOW,
    "car.minor_findings": YELLOW,
    "car.personal_import": NOTICE,
    "car.licence_mismatch_explained": NOTICE,
    "car.commercial_origin": NOTICE,
    "car.service_recall_open": NOTICE,
    "car.clean": GREEN,
    "car.not_enough_shown": GREY,
}

COLOUR_PRECEDENCE = (RED, YELLOW, GREEN, GREY)
CLAIMS_LAG_DAYS = 30
ALLOWED_GAP_DAYS = 31
SERVICE_INTERVAL_DAYS = 457
INSPECTION_VALID_DAYS = 90
COUNTED_BASES = {"official_report", "insurer_report", "insurer_record", "previous_insurer_letter"}
COMMERCIAL_ORIGINS = {"leasing", "rental", "driving_school", "state_fleet", "tourism"}
SAFETY_SECTIONS = ("chassis_body", "engine", "gearbox", "airbags")
OTHER_SECTIONS = ("brakes", "suspension")
_DAMAGE_TYPE = re.compile(r"claim\.[1-9][0-9]*\.damage_type")
_CLAIMS_COUNT = re.compile(r"claims_period\.[1-9][0-9]*\.claims_count")
_VISIT_DATE = re.compile(r"service_visit\.[1-9][0-9]*\.date")
_GARAGE_LICENCE = re.compile(r"service_visit\.[1-9][0-9]*\.garage_licence_number")
NUDGES = {
    "seller.licence_colour_mismatch": ("vehicle_licence",),
    "seller.licence_ownership_date_mismatch": ("vehicle_licence",),
    "seller.no_licence": ("vehicle_licence",),
    "seller.licence_incomplete": ("vehicle_licence",),
    "seller.photo_colour_mismatch": ("vehicle_licence",),
    "seller.claims_not_covered": ("claims_report",),
    "seller.claims_report_not_original": ("claims_report",),
    "seller.mileage_unverified": ("odometer_photo",),
    "seller.no_service_records": ("garage_invoice",),
    "car.not_enough_shown": ("claims_report",),
}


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
    read_method: str | None  # text | image (a scan or photo)
    captured_at: datetime | None = None
    submitted_at: datetime | None = None

    @property
    def dated_at(self) -> datetime:
        """The usable capture instant, otherwise the upload instant (052 amendment of
        13 December 2026). Rows stored without a capture time need no migration."""
        captured = self.captured_at
        if not captured or captured > self.uploaded_at:
            return self.uploaded_at
        if self.submitted_at and captured > self.submitted_at:
            return self.uploaded_at
        return captured

    @property
    def capture_day(self) -> date:
        return self.dated_at.astimezone(ISRAEL).date()

    @property
    def fresh(self) -> bool:
        return bool(
            self.submitted_at
            and self.submitted_at.astimezone(UTC) - self.dated_at.astimezone(UTC)
            <= timedelta(days=7)
        )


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

    @property
    def level(self) -> Literal["colour", "notice"]:
        return "notice" if RULES[self.rule_id] == NOTICE else "colour"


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

    def value(self, name: str) -> Any:
        fact = self.field(name)
        return fact.value if fact is not None else None

    def dated(self, name: str) -> date | None:
        return as_date(self.value(name))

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
        counts = Counter(f.document_id for f in verified if f.name == "odometer")
        self.photos = [
            doc
            for doc in self.documents
            if doc.document.document_type == "odometer_photo"
            and counts[doc.document.id] == 1
            and type(doc.value("odometer")) is int
            and 0 < doc.value("odometer") <= 999999
            and not licence_mismatches(
                {name: doc.value(name) for name in ("plate", "vin")},
                self.value("plate"),
                self.value("vin"),
            )
        ]
        self.licensed_stations = inputs.licensed_stations
        self.today = inputs.today
        self.photo_colour_mismatch = inputs.photo_colour_mismatch
        self.readings = mileage_readings(self, inputs.history)

    def newest(self, document_type: str) -> DocumentEvidence | None:
        return next((d for d in self.documents if d.document.document_type == document_type), None)

    def value(self, name: str) -> Any:
        fact = self.registry.get(name)
        return fact.value if fact is not None else None

    def latest_photos(self) -> list[Reading]:
        photos = [
            r for r in self.readings if r.document and r.document.document_type == "odometer_photo"
        ]
        latest = max((r.document.dated_at for r in photos), default=None)
        return [r for r in photos if r.document.dated_at == latest]

    def conflicting_photos(self) -> bool:
        return len({r.km for r in self.latest_photos()}) > 1

    def current_photo(self) -> Reading | None:
        latest = self.latest_photos()
        if len({r.km for r in latest}) != 1:
            return None
        return next((r for r in latest if r.document.fresh), None)

    def mileage_evidence(self) -> Reading | None:
        photo = self.current_photo()
        seller = self.seller.get("mileage")
        if not photo or (seller and photo.km != seller.value):
            return None
        return photo if consistent_with_timeline(photo, self.readings) else None


def consistent_with_timeline(reading: Reading, readings: list[Reading]) -> bool:
    """Not below the latest earlier reading and not above any later one. An older reversal
    elsewhere on the line stays a Car finding and does not void this reading."""
    if any(earlier_capture(other, reading) and other.km > reading.km for other in readings):
        return False
    earlier = [other for other in readings if other.on < reading.on]
    if earlier:
        latest_day = max(other.on for other in earlier)
        if reading.km < max(other.km for other in earlier if other.on == latest_day):
            return False
    return all(other.km >= reading.km for other in readings if other.on > reading.on)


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


def _document_readings(document: DocumentEvidence) -> list[Reading]:
    metadata = document.document
    issue_date = metadata.issue_date if metadata.issue_date_found else None
    dates = {
        "odometer": issue_date,
        "inspection.odometer": document.dated("inspection.date") or issue_date,
    }
    dates.update(
        {
            name.removesuffix(".date") + ".odometer": as_date(fact.value)
            for name, fact in document.fields.items()
            if _VISIT_DATE.fullmatch(name)
        }
    )
    readings = []
    for name, on in dates.items():
        odometer = document.field(name)
        km = as_int(odometer.value) if odometer else None
        if on is not None and odometer is not None and km is not None and km > 0:
            date_fact = document.field(name.removesuffix(".odometer") + ".date")
            fact_ids = (odometer.id, date_fact.id) if date_fact is not None else (odometer.id,)
            readings.append(Reading(km, on, "document", fact_ids, metadata))
    return readings


def mileage_readings(evidence: Evidence, history: tuple[HistoryRow, ...]) -> list[Reading]:
    readings = _history_readings(history)
    km_fact = evidence.registry.get("last_test_km")
    date_fact = evidence.registry.get("last_test_date")
    km = as_int(km_fact.value) if km_fact else None
    test_date = as_date(date_fact.value) if date_fact else None
    if km_fact is not None and date_fact is not None and km is not None and km > 0 and test_date:
        readings.append(Reading(km, test_date, "registry", (km_fact.id, date_fact.id)))
    for document in evidence.documents:
        if document.document.document_type != "odometer_photo":
            readings.extend(_document_readings(document))
    for photo in evidence.photos:
        readings.append(
            Reading(
                photo.value("odometer"),
                photo.document.capture_day,
                "document",
                (photo.field("odometer").id,),
                photo.document,
            )
        )
    seller = evidence.seller.get("mileage")
    seller_km = as_int(seller.value) if seller else None
    if (
        seller is not None
        and seller_km is not None
        and not any(photo.document.fresh for photo in evidence.photos)
    ):
        readings.append(Reading(seller_km, seller.as_of, "seller", (seller.id,)))
    return readings


def earlier_capture(first: Reading, second: Reading) -> bool:
    """Only two photos' dating instants establish order within a day."""
    return bool(
        first.on == second.on
        and first.document
        and second.document
        and first.document.document_type == second.document.document_type == "odometer_photo"
        and first.document.dated_at < second.document.dated_at
    )


def find_rollback(readings: list[Reading]) -> tuple[Reading, Reading] | None:
    """The first reading lower than an earlier-dated one, with the highest earlier reading.
    Same-day observations need known capture times."""
    highest_before: Reading | None = None
    for _day, same_day in groupby(sorted(readings, key=lambda r: r.on), key=lambda r: r.on):
        same_day_readings = list(same_day)
        if highest_before is not None:
            lower = next((r for r in same_day_readings if r.km < highest_before.km), None)
            if lower is not None:
                return highest_before, lower
        for first in same_day_readings:
            for second in same_day_readings:
                if earlier_capture(first, second) and first.km > second.km:
                    return first, second
        best = max(same_day_readings, key=lambda r: r.km)
        if highest_before is None or best.km > highest_before.km:
            highest_before = best
    return None


def mileage_label(evidence: Evidence) -> str:
    """C-8 / B-4."""
    if evidence.mileage_evidence():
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


def canonical_paint(label: str) -> str | None:
    """The vision vocabulary's label for a single recognised colour ("לבן שנהב" is "ivory
    white"), or None for an unknown, mixed or unlisted shade: never a guess (056 J2)."""
    paint = _paint_colour(normalize_text(label))
    if paint is None:
        return None
    family, shade = paint
    if shade is None:
        return family
    if shade == "ivory":
        return "ivory white"
    if shade in ("light", "dark"):
        return f"{shade} {family}"
    return None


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


def same_value(name: str, licence_value: Any, registry_value: Any) -> bool:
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


# In the order `seller.licence_incomplete` names the fields that failed. A licence prints no
# model year, so `year` is compared only when the licence shows one (045 LQ-7).
LICENCE_MATCHES = {
    "plate": ("plate",),
    "vin": ("vin",),
    "model": ("model", "commercial_name"),
    "validity_date": ("test_valid_until",),
}


@dataclass(frozen=True)
class LicenceCheck:
    """The licence's match fields against the registry (C-2, 045 LI-1)."""

    matched: list[Fact]  # the licence and registry facts of every field that matches
    unconfirmed: list[str]  # no verified value on the licence, or none in the registry
    different: list[tuple[Fact, Fact]]  # (licence, registry) facts that disagree

    @property
    def confirmed(self) -> bool:
        return not self.unconfirmed and not self.different

    def params(self) -> dict[str, Any]:
        return {
            "unconfirmed": self.unconfirmed,
            "different": [
                {"field": licence.name, "licence": licence.value, "registry": registry.value}
                for licence, registry in self.different
            ],
        }


def check_licence(evidence: Evidence, licence: DocumentEvidence) -> LicenceCheck:
    matched: list[Fact] = []
    unconfirmed: list[str] = []
    different: list[tuple[Fact, Fact]] = []
    for name, registry_names in LICENCE_MATCHES.items():
        field = licence.field(name)
        registry = [evidence.registry[key] for key in registry_names if key in evidence.registry]
        if field is None or not registry:
            unconfirmed.append(name)
            continue
        match = next((fact for fact in registry if same_value(name, field.value, fact.value)), None)
        if match is None:
            different.append((field, registry[0]))
        else:
            matched.extend((field, match))
    year, registry_year = licence.field("year"), evidence.registry.get("year")
    if (
        year is not None
        and registry_year is not None
        and not same_value("year", year.value, registry_year.value)
    ):
        different.append((year, registry_year))
    return LicenceCheck(matched, unconfirmed, different)


def _licence_findings(evidence: Evidence, licence: DocumentEvidence) -> list[Reason]:
    reasons = []
    for name, flag_name in (
        ("colour", "flag.colour_changed"),
        ("tyre_front", "flag.tyre_changed"),
        ("tyre_rear", "flag.tyre_changed"),
    ):
        field = licence.field(name)
        registry = evidence.registry.get(name)
        flag = evidence.registry.get(flag_name)
        if (
            field is None
            or registry is None
            or flag is None
            or same_value(name, field.value, registry.value)
        ):
            continue
        values = {"field": name, "licence": field.value, "registry": registry.value}
        if flag.value is True:
            reasons.append(
                _reason("car.licence_mismatch_explained", [field, registry, flag], **values)
            )
        elif name == "colour" and flag.value is False:
            reasons.extend(
                _reason(f"{badge}.licence_colour_mismatch", [field, registry, flag], **values)
                for badge in BADGES
            )

    owner = evidence.registry.get("last_owner_since")
    ownership = licence.field("ownership_date")
    on = licence.dated("ownership_date")
    if owner is not None and on is not None and on.strftime("%Y-%m") != owner.value:
        reasons.extend(
            _reason(
                f"{badge}.licence_ownership_date_mismatch",
                [ownership, owner],
                licence=on.isoformat(),
                registry=owner.value,
            )
            for badge in BADGES
        )
    return reasons


@dataclass(frozen=True)
class Window:
    start: date
    end: date

    @property
    def days(self) -> int:
        return (self.end - self.start).days

    def params(self) -> dict[str, str]:
        if self.days <= 0:
            return {}
        return {"from": self.start.isoformat(), "to": self.end.isoformat()}


def ownership_window(today: date, registry_month: Any, licence_date: date | None) -> Window:
    """OW-1: cap ownership at three calendar years, including a leap-day evaluation."""
    year = today.year - 3
    limit = date(year, 2, 28) if (today.month, today.day) == (2, 29) else today.replace(year=year)
    since = as_date(f"{registry_month}-01") or licence_date or limit
    return Window(max(since, limit), today - timedelta(days=CLAIMS_LAG_DAYS))


@dataclass(frozen=True)
class ClaimsPeriod:
    window: Window
    facts: tuple[Fact, ...]
    original: bool


def _claim_count(fact: Fact) -> int | None:
    value = fact.value
    if _CLAIMS_COUNT.fullmatch(fact.name) and type(value) is int and value >= 0:
        return value
    return None


def _claims_periods(evidence: Evidence, window: Window) -> list[ClaimsPeriod]:
    periods = []
    for document in evidence.documents:
        metadata = document.document
        if not metadata.issue_date_found or metadata.read_method not in ("text", "image"):
            continue
        for count in document.fields.values():
            if _claim_count(count) is None:
                continue
            prefix = count.name.removesuffix(".claims_count")
            start = document.field(f"{prefix}.from")
            end = document.field(f"{prefix}.to")
            basis = document.field(f"{prefix}.basis")
            if start is None or end is None or basis is None or basis.value not in COUNTED_BASES:
                continue
            stated_start = as_date(start.value)
            stated_end = as_date(end.value)
            if stated_start is None or stated_end is None:
                continue
            covered = Window(
                max(window.start, stated_start),
                min(window.end, stated_end, metadata.issue_date),
            )
            if covered.days >= 0:
                periods.append(
                    ClaimsPeriod(
                        covered, (start, end, count, basis), metadata.read_method == "text"
                    )
                )
    return periods


def _uncovered(window: Window, covered: list[Window]) -> list[Window]:
    gaps = []
    cursor = window.start
    for index, period in enumerate(sorted(covered, key=lambda period: period.start)):
        # Both endpoints of an interior gap already belong to covered periods.
        uncovered_days = (period.start - cursor).days - (1 if index else 0)
        if uncovered_days > ALLOWED_GAP_DAYS:
            gaps.append(Window(cursor, period.start))
        cursor = max(cursor, period.end)
    if (window.end - cursor).days > ALLOWED_GAP_DAYS:
        gaps.append(Window(cursor, window.end))
    return gaps


def _claims_coverage(evidence: Evidence, window: Window) -> tuple[list[Fact], Reason | None]:
    periods = _claims_periods(evidence, window)
    originals = [period for period in periods if period.original]
    gaps = _uncovered(window, [period.window for period in originals])
    facts = [fact for period in originals for fact in period.facts]
    if not gaps:
        return facts, None
    if not _uncovered(window, [period.window for period in periods]):
        examined = [fact for period in periods for fact in period.facts]
        return facts, _reason("seller.claims_report_not_original", examined, **window.params())
    return facts, _reason(
        "seller.claims_not_covered", facts, **window.params(), gaps=[gap.params() for gap in gaps]
    )


def _claims_findings(evidence: Evidence) -> list[Reason]:
    reasons = []
    for document in evidence.documents:
        damage = [fact for name, fact in document.fields.items() if _DAMAGE_TYPE.fullmatch(name)]
        severe = [fact for fact in damage if fact.value in ("total_loss", "theft")]
        claims = [fact for fact in damage if fact.value == "partial"]
        claims.extend(fact for fact in document.fields.values() if (_claim_count(fact) or 0) > 0)
        if severe:
            reasons.append(_reason("car.total_loss_or_theft", severe, **document.describe()))
        if claims:
            reasons.append(_reason("car.claims_found", claims, **document.describe()))
    return reasons


@dataclass(frozen=True)
class ServiceVisit:
    on: date
    date_fact: Fact
    kind: Fact | None


def _service_visits(evidence: Evidence) -> list[ServiceVisit]:
    visits = []
    for document in evidence.documents:
        for name, found in document.fields.items():
            if _VISIT_DATE.fullmatch(name) and (on := as_date(found.value)):
                kind = document.field(name.removesuffix(".date") + ".kind")
                visits.append(ServiceVisit(on, found, kind))
    return visits


def is_garage_licence_field(name: str) -> bool:
    return _GARAGE_LICENCE.fullmatch(name) is not None


def _service_findings(
    visits: list[ServiceVisit], in_window: list[ServiceVisit], window: Window
) -> list[Reason]:
    reasons = []
    repairs = [
        visit for visit in visits if visit.kind is not None and visit.kind.value == "body_repair"
    ]
    if repairs:
        facts = [fact for visit in repairs for fact in (visit.date_fact, visit.kind)]
        reasons.append(
            _reason(
                "car.body_repair",
                facts,
                date=max(visit.on for visit in repairs).isoformat(),
                count=len(repairs),
            )
        )
    if not in_window:
        return reasons
    routine = [
        visit for visit in in_window if visit.kind is not None and visit.kind.value == "routine"
    ]
    dates = [window.start, *sorted(visit.on for visit in routine), window.end]
    longest = max((Window(start, end) for start, end in pairwise(dates)), key=lambda gap: gap.days)
    if longest.days > SERVICE_INTERVAL_DAYS:
        used = [fact for visit in in_window for fact in (visit.date_fact, visit.kind)]
        reasons.append(_reason("car.service_overdue", used, **longest.params()))
    return reasons


def _registry_findings(evidence: Evidence) -> list[Reason]:
    reasons = []
    outcome = evidence.registry.get("lookup_outcome")
    if outcome is not None and outcome.value == "ok_personal_import":
        reasons.append(_reason("car.personal_import", [outcome]))
    origin = evidence.registry.get("original_use")
    if origin is not None and origin.value in COMMERCIAL_ORIGINS:
        reasons.append(_reason("car.commercial_origin", [origin], original_use=origin.value))
    for name in ("flag.structural_change", "flag.lpg_added"):
        flag = evidence.registry.get(name)
        if flag is not None and flag.value is True:
            reasons.append(_reason("car.structure_or_lpg", [flag], flag=name))
    recalls = {
        "safety_defect": "car.safety_recall_open",
        "service_campaign": "car.service_recall_open",
    }
    for name, fact in evidence.registry.items():
        if name.startswith("recall.") and fact.value in recalls:
            reasons.append(_reason(recalls[fact.value], [fact], recall_id=name[7:]))
    return reasons


def _inspection_date(inspection: DocumentEvidence) -> date | None:
    document = inspection.document
    return inspection.dated("inspection.date") or (
        document.issue_date if document.issue_date_found else None
    )


def _inspection_reasons(evidence: Evidence) -> list[Reason]:
    """The findings of the newest eligible inspection, or the notices of the newest one."""
    candidates = sorted(
        (
            document
            for document in evidence.documents
            if document.document.document_type == "inspection_report"
            or any(name.startswith("inspection.") for name in document.fields)
        ),
        key=lambda inspection: _inspection_date(inspection) or date.min,
        reverse=True,
    )
    newest_notices: list[Reason] | None = None
    for inspection in candidates:
        notices = _inspection_notices(evidence, inspection)
        if not notices:
            return _inspection_findings(inspection)
        if newest_notices is None:
            newest_notices = notices
    return newest_notices or []


def _findings(inspection: DocumentEvidence, sections: tuple[str, ...], level: str) -> list[Fact]:
    found = [inspection.field(f"inspection.finding.{section}") for section in sections]
    return [fact for fact in found if fact is not None and fact.value == level]


def _inspection_notices(evidence: Evidence, inspection: DocumentEvidence) -> list[Reason]:
    notices = []
    described = inspection.describe()
    on = _inspection_date(inspection)
    if on is None or not 0 <= (evidence.today - on).days <= INSPECTION_VALID_DAYS:
        notices.append(
            _reason("seller.inspection_expired", [inspection.field("inspection.date")], **described)
        )
    station = inspection.field("inspection.station_licence_number")
    if station is None or station_number(station.value) not in evidence.licensed_stations:
        notices.append(_reason("seller.station_not_licensed", [station], **described))
    return notices


def _inspection_findings(inspection: DocumentEvidence) -> list[Reason]:
    described = inspection.describe()
    station = inspection.field("inspection.station_licence_number")
    faults = _findings(inspection, SAFETY_SECTIONS, "fault")
    if faults:
        sections = [fact.name.removeprefix("inspection.finding.") for fact in faults]
        return [_reason("car.safety_fault", [*faults, station], sections=sections, **described)]
    lesser = _findings(inspection, SAFETY_SECTIONS + OTHER_SECTIONS, "minor")
    lesser += _findings(inspection, OTHER_SECTIONS, "fault")
    if lesser:
        return [_reason("car.minor_findings", [*lesser, station], **described)]
    return []


def _rollback_reason(evidence: Evidence) -> list[Reason]:
    rollback = find_rollback(evidence.readings)
    if rollback is None:
        return []
    higher, lower = rollback
    return [
        Reason(
            "car.mileage_rollback",
            {"higher": higher.describe(), "lower": lower.describe()},
            higher.fact_ids + lower.fact_ids,
        )
    ]


def _badge(badge: str, fired: list[Reason], sources: dict[str, bool]) -> BadgeResult:
    colours = {RULES[reason.rule_id] for reason in fired}
    colour = next(colour for colour in COLOUR_PRECEDENCE if colour in colours)
    reasons = (
        *(reason for reason in fired if RULES[reason.rule_id] == colour),
        *(reason for reason in fired if reason.level == NOTICE),
    )
    missing = tuple(name for name, present in sources.items() if not present)
    coverage = Coverage(len(sources) - len(missing), len(sources), missing)
    nudges = tuple(
        dict.fromkeys(document for reason in reasons for document in NUDGES.get(reason.rule_id, ()))
    )
    return BadgeResult(badge, colour, reasons, coverage, nudges)


@dataclass(frozen=True)
class BadgeEvidence:
    window: Window
    service_window: Window
    ownership: Fact | None
    licence: DocumentEvidence | None
    licence_check: LicenceCheck | None
    claims: list[Fact]
    claims_gap: Reason | None
    visits: list[ServiceVisit]
    visits_in_window: list[ServiceVisit]
    mileage: Reading | None
    findings: list[Reason]


def _badge_evidence(evidence: Evidence) -> BadgeEvidence:
    licence = evidence.newest("vehicle_licence")
    ownership = evidence.registry.get("last_owner_since") or (
        licence.field("ownership_date") if licence else None
    )
    window = ownership_window(
        evidence.today,
        evidence.value("last_owner_since"),
        licence.dated("ownership_date") if licence else None,
    )
    service_window = Window(window.start, evidence.today)
    claims, gap = _claims_coverage(evidence, window)
    visits = _service_visits(evidence)
    in_window = [
        visit for visit in visits if service_window.start <= visit.on <= service_window.end
    ]
    licence_findings = _licence_findings(evidence, licence) if licence else []
    return BadgeEvidence(
        window=window,
        service_window=service_window,
        ownership=ownership,
        licence=licence,
        licence_check=check_licence(evidence, licence) if licence else None,
        claims=claims,
        claims_gap=gap,
        visits=visits,
        visits_in_window=in_window,
        mileage=evidence.mileage_evidence(),
        findings=_inspection_reasons(evidence) + licence_findings,
    )


def _licence_incomplete(licence: DocumentEvidence, check: LicenceCheck) -> Reason:
    differing = [fact for pair in check.different for fact in pair]
    return _reason("seller.licence_incomplete", differing, **licence.describe(), **check.params())


def _seller_badge(evidence: Evidence, checked: BadgeEvidence) -> BadgeResult:
    reasons = [reason for reason in checked.findings if reason.rule_id.startswith("seller.")]
    licence, licence_check = checked.licence, checked.licence_check
    if licence is None or licence_check is None:
        reasons.append(_reason("seller.no_licence", []))
    elif not licence_check.confirmed and not any(
        RULES[reason.rule_id] == RED for reason in reasons
    ):
        reasons.append(_licence_incomplete(licence, licence_check))
    if evidence.photo_colour_mismatch:
        reasons.append(_reason("seller.photo_colour_mismatch", []))
    if checked.claims_gap is not None:
        reasons.append(checked.claims_gap)
    if checked.mileage is None:
        mileage = evidence.seller.get("mileage")
        reasons.append(
            _reason(
                "seller.mileage_unverified", [mileage], mileage=mileage.value if mileage else None
            )
        )
    sources = {
        "vehicle_licence": licence_check is not None and licence_check.confirmed,
        "claims_report": checked.claims_gap is None,
        "mileage": checked.mileage is not None,
    }
    if checked.service_window.days >= SERVICE_INTERVAL_DAYS:
        sources["service_records"] = bool(checked.visits_in_window)
        if not checked.visits_in_window:
            reasons.append(
                _reason(
                    "seller.no_service_records",
                    [checked.ownership],
                    **checked.service_window.params(),
                )
            )
    if all(RULES[reason.rule_id] == NOTICE for reason in reasons):
        licence_facts = licence_check.matched if licence_check is not None else []
        sources_used = [checked.ownership, *licence_facts, *checked.claims]
        sources_used.extend(visit.date_fact for visit in checked.visits_in_window)
        ids = tuple(fact.id for fact in sources_used if fact is not None)
        if checked.mileage is not None:
            ids += checked.mileage.fact_ids
        reasons.append(Reason("seller.complete", checked.window.params(), ids))
    return _badge("seller", reasons, sources)


def _car_badge(evidence: Evidence, checked: BadgeEvidence) -> BadgeResult:
    reasons = [reason for reason in checked.findings if reason.rule_id.startswith("car.")]
    reasons += _registry_findings(evidence)
    reasons += _rollback_reason(evidence)
    reasons += _claims_findings(evidence)
    reasons += _service_findings(checked.visits, checked.visits_in_window, checked.service_window)
    claims_covered = checked.claims_gap is None
    if all(RULES[reason.rule_id] == NOTICE for reason in reasons):
        rule = "car.clean" if claims_covered else "car.not_enough_shown"
        params: dict[str, Any] = checked.window.params()
        # 045 GP-1: the Car badge names the same uncovered stretches as the Seller badge.
        if checked.claims_gap is not None and "gaps" in checked.claims_gap.params:
            params["gaps"] = checked.claims_gap.params["gaps"]
        reasons.append(_reason(rule, [checked.ownership, *checked.claims], **params))
    return _badge(
        "car",
        reasons,
        {
            "registry": "lookup_outcome" in evidence.registry,
            "claims_report": claims_covered,
            "service_records": bool(checked.visits_in_window),
        },
    )


def evaluate(inputs: RuleInputs) -> Evaluation:
    evidence = Evidence(inputs)
    checked = _badge_evidence(evidence)
    return Evaluation(
        (_seller_badge(evidence, checked), _car_badge(evidence, checked)), mileage_label(evidence)
    )
