"""The Ministry of Transport datasets: resource ids, column mappings and normalisation (G-1, G-7).

Every source field name lives here, beside the English column it fills. Transforms take one
CSV row (header names lowercased, so the recalls file's uppercase names match too) and return
the row for the staging table, or None to drop it. Nothing here touches the network or the
database; `registry_load` does that.
"""

from __future__ import annotations

import json
import re
from collections import Counter, defaultdict
from collections.abc import Callable, Mapping
from dataclasses import dataclass, field
from datetime import date
from typing import Any

from tb_common.vehicle_catalog import vehicle_catalog

from listing.models import (
    DriveTechnology,
    Fuel,
    Gearbox,
    OriginalUse,
    OwnerType,
    PlateStatus,
    RecallCategory,
    RecallType,
)
from listing.registry_body_types import BODY_TYPE_FROM_HE
from listing.registry_makes import MAKE_EN

Row = Mapping[str, str]


@dataclass
class LoadStats:
    """Counts for the one log line per dataset per run (NF-30)."""

    rows_read: int = 0
    rows_dropped: Counter[str] = field(default_factory=Counter)
    unparsed: Counter[str] = field(default_factory=Counter)
    unmapped: defaultdict[str, Counter[str]] = field(default_factory=lambda: defaultdict(Counter))

    def summary(self) -> dict[str, Any]:
        return {
            "rows_read": self.rows_read,
            "rows_dropped": dict(self.rows_dropped),
            "unparsed": dict(self.unparsed),
            "unmapped": {k: sum(v.values()) for k, v in self.unmapped.items()},
        }


# ---------- value parsing (G-7) ----------

_NON_ALNUM = re.compile(r"[^A-Za-z0-9]")
_DIGITS = re.compile(r"^[0-9]+$")
_DATE = re.compile(r"^(\d{4})-(\d{1,2})-(\d{1,2})")
_YEAR_MONTH = re.compile(r"^(\d{4})-?(\d{1,2})$")
_LOOSE = re.compile(r"[\"'\s׳״]")  # quotes (ASCII and Hebrew geresh/gershayim), spaces


def text(value: str | None) -> str | None:
    if value is None:
        return None
    value = value.strip()
    return value or None


def parse_int(value: str | None, name: str, stats: LoadStats) -> int | None:
    value = text(value)
    if value is None:
        return None
    try:
        number = float(value)
    except ValueError:
        stats.unparsed[name] += 1
        return None
    if number != int(number):
        stats.unparsed[name] += 1
        return None
    return int(number)


def code(value: str | None) -> str | None:
    """Numeric codes as canonical text: '413', '413.0' and ' 413 ' are all '413'."""
    value = text(value)
    if value is None:
        return None
    try:
        number = float(value)
    except ValueError:
        return value
    return str(int(number)) if number == int(number) else value


def plate(value: str | None) -> str | None:
    """G-7.e: plates are digits only; anything else is not a plate."""
    value = code(value)
    if value is None or not _DIGITS.match(value) or len(value) > 8:
        return None
    return value


def parse_date(value: str | None, name: str, stats: LoadStats) -> date | None:
    """G-7.f: a date that does not parse is null and counted, never a failed load."""
    value = text(value)
    if value is None:
        return None
    match = _DATE.match(value)
    if match:
        try:
            return date(int(match[1]), int(match[2]), int(match[3]))
        except ValueError:
            pass
    stats.unparsed[name] += 1
    return None


def parse_year_month(value: str | None, name: str, stats: LoadStats) -> str | None:
    """G-7.f: '2019-4', '2019-04' and 201904 all become '2019-04'."""
    value = code(value)
    if value is None:
        return None
    match = _YEAR_MONTH.match(value)
    if match and 1 <= int(match[2]) <= 12 and 1900 <= int(match[1]) <= 2100:
        return f"{int(match[1]):04d}-{int(match[2]):02d}"
    stats.unparsed[name] += 1
    return None


def flag(value: str | None, name: str, stats: LoadStats) -> bool | None:
    number = parse_int(value, name, stats)
    if number is None:
        return None
    return number != 0


def normalize_vin(value: str | None) -> str | None:
    """G-7.a: uppercase, letters and digits only."""
    if value is None:
        return None
    vin = _NON_ALNUM.sub("", value).upper()
    return vin or None


def loose(value: str) -> str:
    return _LOOSE.sub("", value)


# ---------- value sets (docs/data/israel-vehicle-data.md) ----------

OWNER_TYPE_FROM_HE: dict[str, OwnerType] = {
    "פרטי": OwnerType.private,
    "ליסינג": OwnerType.leasing,
    "החכר": OwnerType.leasing,  # spelling used in the ownership timeline (G-7.b)
    "חברה": OwnerType.company,
    "סוחר": OwnerType.dealer,
    "השכרה": OwnerType.rental,
}

FUEL_FROM_HE: dict[str, Fuel] = {
    "בנזין": Fuel.petrol,
    "דיזל": Fuel.diesel,
    "חשמל": Fuel.electric,
    "חשמל/בנזין": Fuel.hybrid_petrol,
    "חשמל/דיזל": Fuel.hybrid_diesel,
    "גפמ": Fuel.lpg,  # spelled with a stray quote in the data; matched loosely
}

DRIVE_TECHNOLOGY_FROM_HE: dict[str, DriveTechnology | None] = {
    "הנעה רגילה": DriveTechnology.conventional,
    "היברידי רגיל": DriveTechnology.hybrid,
    "PLUG IN": DriveTechnology.plug_in_hybrid,
    "רכב חשמלי": None,  # HD-1: electric is already carried by the fuel field.
}


def drive_technology_of(specs: Mapping[str, Any]) -> DriveTechnology | None:
    """HD-2: older car snapshots only have the original registry wording."""
    value = specs.get("drive_technology")
    if value is not None:
        return DriveTechnology(value)
    return DRIVE_TECHNOLOGY_FROM_HE.get(specs.get("drive_technology_he"))


# G-7.c: matched after removing quote characters and spaces.
ORIGINAL_USE_FROM_HE: dict[str, OriginalUse] = {
    loose("החכר"): OriginalUse.leasing,
    loose("השכרה"): OriginalUse.rental,
    loose('ביס לנהיגה"'): OriginalUse.driving_school,
    loose("יבוא אישי-משומש"): OriginalUse.personal_import_used,
    loose("מדינת ישראל"): OriginalUse.state_fleet,
    loose("סיור ותיור"): OriginalUse.tourism,
}

RECALL_TYPE_FROM_HE: dict[str, RecallType] = {
    "תקלה סידרתית בטיחותית": RecallType.safety_defect,
    "קמפיין שרות טכני": RecallType.service_campaign,
}

RECALL_CATEGORY_FROM_HE: dict[str, RecallCategory] = {
    "בלמים": RecallCategory.brakes,
    "כריות אוויר": RecallCategory.airbags,
    "חגורות בטיחות": RecallCategory.seat_belts,
    "היגוי ומתלים": RecallCategory.steering_suspension,
    "מנוע ומערכותיו": RecallCategory.engine,
    "מערכת הדלק": RecallCategory.fuel_system,
    "מערכת העברת כוח": RecallCategory.drivetrain,
    "מערכת הפליטה": RecallCategory.exhaust,
    "מרכב ושילדה": RecallCategory.body_chassis,
    "חשמל אליקטרוניקה ומיזוג": RecallCategory.electrics_ac,
    "מערכת הבטיחות": RecallCategory.safety_system,
    "מערכת יציבות": RecallCategory.stability,
    "אביזרים": RecallCategory.accessories,
    "אחר": RecallCategory.other,
}

# Spec-sheet safety systems: our code -> source column (each a 0/1 flag).
SAFETY_FLAGS: dict[str, str] = {
    "abs": "abs_ind",
    "stability_control": "bakarat_yatzivut_ind",
    "brake_assist": "maarechet_ezer_labalam_ind",
    "lane_departure_warning": "bakarat_stiya_menativ_ind",
    "lane_keeping": "bakarat_stiya_activ_s",
    "forward_distance_monitoring": "nitur_merhak_milfanim_ind",
    "adaptive_cruise_control": "bakarat_shyut_adaptivit_ind",
    "blind_spot_detection": "zihuy_beshetah_nistar_ind",
    "pedestrian_detection": "zihuy_holchey_regel_ind",
    "pedestrian_cyclist_emergency_braking": "blimat_hirum_lifnei_holhei_regel_ofanaim",
    "motorcycle_detection": "zihuy_rechev_do_galgali",
    "reverse_camera": "matzlemat_reverse_ind",
    "reverse_auto_braking": "blima_otomatit_nesia_leahor",
    "tyre_pressure_sensors": "hayshaney_lahatz_avir_batzmigim_ind",
    "seat_belt_sensors": "hayshaney_hagorot_ind",
    "automatic_headlights": "teura_automatit_benesiya_kadima_ind",
    "automatic_high_beams": "shlita_automatit_beorot_gvohim_ind",
    "traffic_sign_recognition": "zihuy_tamrurey_tnua_ind",
}


def owner_type(value: str | None, stats: LoadStats) -> OwnerType | None:
    """G-7.b: both leasing spellings -> leasing; anything unknown -> other (counted)."""
    value = text(value)
    if value is None:
        return None
    mapped = OWNER_TYPE_FROM_HE.get(value)
    if mapped is None:
        stats.unmapped["owner_type"][value] += 1
        return OwnerType.other
    return mapped


def fuel(value: str | None, stats: LoadStats) -> Fuel | None:
    value = text(value)
    if value is None:
        return None
    mapped = FUEL_FROM_HE.get(value) or FUEL_FROM_HE.get(loose(value))
    if mapped is None:
        stats.unmapped["fuel"][value] += 1
    return mapped


def original_use(value: str | None, stats: LoadStats) -> OriginalUse | None:
    """G-7.c: blank for ordinary cars; the driving-school value is matched loosely."""
    value = text(value)
    if value is None:
        return None
    mapped = ORIGINAL_USE_FROM_HE.get(loose(value))
    if mapped is None:
        stats.unmapped["original_use"][value] += 1
        return OriginalUse.other
    return mapped


def recall_type(value: str | None, stats: LoadStats) -> RecallType | None:
    value = text(value)
    if value is None:
        return None
    mapped = RECALL_TYPE_FROM_HE.get(value)
    if mapped is None:
        stats.unmapped["recall_type"][value] += 1
    return mapped


def recall_category(value: str | None, stats: LoadStats) -> RecallCategory | None:
    value = text(value)
    if value is None:
        return None
    mapped = RECALL_CATEGORY_FROM_HE.get(value)
    if mapped is None:
        stats.unmapped["category"][value] += 1
        return RecallCategory.other
    return mapped


def make_en(make_code: str | None, stats: LoadStats) -> str | None:
    """I-8.a: English make from the static map; a missing code is null and counted."""
    if make_code is None:
        return None
    name = MAKE_EN.get(make_code)
    if name is None:
        stats.unmapped["make_code"][make_code] += 1
    return name


def body_type_he(value: str | None, stats: LoadStats) -> str | None:
    """Spec 015 F-2: stored as the registry gives it; a value the body type map does not
    know reads as `other` and is counted, so the load logs it."""
    value = text(value)
    if value is not None and value not in BODY_TYPE_FROM_HE:
        stats.unmapped["body_type"][value] += 1
    return value


def _value(e: Any) -> Any:
    return e.value if e is not None else None


# ---------- row transforms, one per dataset ----------

Transform = Callable[[Row, LoadStats, date], tuple | None]


def vehicles_row(r: Row, s: LoadStats, today: date) -> tuple | None:
    p = plate(r.get("mispar_rechev"))
    if p is None or len(p) < 7:  # registry.vehicles keeps 7- and 8-digit plates only
        s.rows_dropped["plate"] += 1
        return None
    make = code(r.get("tozeret_cd"))
    vin_raw = text(r.get("misgeret"))
    return (
        p,
        make,
        text(r.get("tozeret_nm")),
        code(r.get("degem_cd")),
        text(r.get("degem_nm")),
        text(r.get("sug_degem")),
        text(r.get("kinuy_mishari")),
        text(r.get("ramat_gimur")),
        parse_int(r.get("shnat_yitzur"), "year", s),
        text(r.get("tzeva_rechev")),
        text(r.get("sug_delek_nm")),
        _value(fuel(r.get("sug_delek_nm"), s)),
        text(r.get("baalut")),
        _value(owner_type(r.get("baalut"), s)),
        normalize_vin(vin_raw),
        parse_date(r.get("mivchan_acharon_dt"), "last_test_date", s),
        parse_date(r.get("tokef_dt"), "test_valid_until", s),
        parse_year_month(r.get("moed_aliya_lakvish"), "first_registration", s),
        today,
        make_en(make, s),
        vin_raw,
        text(r.get("zmig_kidmi")),
        text(r.get("zmig_ahori")),
        text(r.get("degem_manoa")),
    )


VEHICLES_COLUMNS = (
    "plate",
    "make_code",
    "make_he",
    "model_code",
    "model_he",
    "model_type",
    "commercial_name",
    "trim",
    "year",
    "colour_he",
    "fuel_he",
    "fuel",
    "owner_type_he",
    "owner_type",
    "vin",
    "last_test_date",
    "test_valid_until",
    "first_registration",
    "data_date",
    "make_en",
    "vin_raw",
    "tyre_front",
    "tyre_rear",
    "engine_model",
)


def mileage_row(r: Row, s: LoadStats, today: date) -> tuple | None:
    p = plate(r.get("mispar_rechev"))
    if p is None:
        s.rows_dropped["plate"] += 1
        return None
    km = parse_int(r.get("kilometer_test_aharon"), "last_test_km", s)
    never_tested = km == 0  # G-7.d: zero means no reading, never 0 km
    if km is not None and km <= 0:
        if km < 0:
            s.unparsed["last_test_km"] += 1
        km = None
    use_he = text(r.get("mkoriut_nm"))
    return (
        p,
        km,
        never_tested,
        _value(original_use(use_he, s)),
        use_he,
        parse_date(r.get("rishum_rishon_dt"), "first_registered", s),
        flag(r.get("shinui_mivne_ind"), "structural_change", s),
        flag(r.get("gapam_ind"), "lpg_added", s),
        flag(r.get("shnui_zeva_ind"), "colour_changed", s),
        flag(r.get("shinui_zmig_ind"), "tyre_changed", s),
    )


MILEAGE_COLUMNS = (
    "plate",
    "last_test_km",
    "never_tested",
    "original_use",
    "original_use_he",
    "first_registered",
    "structural_change",
    "lpg_added",
    "colour_changed",
    "tyre_changed",
)


def ownership_row(r: Row, s: LoadStats, today: date) -> tuple | None:
    p = plate(r.get("mispar_rechev"))
    month = parse_year_month(r.get("baalut_dt"), "start_month", s)
    if p is None or month is None:
        s.rows_dropped["key"] += 1
        return None
    he = text(r.get("baalut"))
    return (p, month, _value(owner_type(he, s)) or OwnerType.other.value, he)


OWNERSHIP_COLUMNS = ("plate", "start_month", "owner_type", "owner_type_he")


def recalls_row(r: Row, s: LoadStats, today: date) -> tuple | None:
    p = plate(r.get("mispar_rechev"))
    recall_id = parse_int(r.get("recall_id"), "recall_id", s)
    if p is None or recall_id is None:
        s.rows_dropped["key"] += 1
        return None
    return (
        p,
        recall_id,
        _value(recall_type(r.get("sug_recall"), s)),
        text(r.get("sug_recall")),
        _value(recall_category(r.get("sug_takala"), s)),
        text(r.get("sug_takala")),
        text(r.get("teur_takala")),
        parse_date(r.get("taarich_pticha"), "opened_on", s),
    )


RECALLS_COLUMNS = (
    "plate",
    "recall_id",
    "recall_type",
    "recall_type_he",
    "category",
    "category_he",
    "description_he",
    "opened_on",
)


def campaigns_row(r: Row, s: LoadStats, today: date) -> tuple | None:
    recall_id = parse_int(r.get("recall_id"), "recall_id", s)
    if recall_id is None:
        s.rows_dropped["key"] += 1
        return None
    return (
        recall_id,
        text(r.get("tozar_teur")),
        text(r.get("degem")),
        parse_int(r.get("shnat_recall"), "recall_year", s),
        parse_date(r.get("build_begin_a"), "build_from", s),
        parse_date(r.get("build_end_a"), "build_to", s),
        text(r.get("ofen_tikun")),
        text(r.get("yevuan_teur")),
        text(r.get("telephone")),
        text(r.get("website")),
    )


CAMPAIGNS_COLUMNS = (
    "recall_id",
    "maker",
    "model",
    "recall_year",
    "build_from",
    "build_to",
    "fix_he",
    "importer",
    "phone",
    "website",
)


def _model_key(r: Row, s: LoadStats) -> tuple[str, str, int, str] | None:
    make = code(r.get("tozeret_cd"))
    model = code(r.get("degem_cd"))
    year = parse_int(r.get("shnat_yitzur"), "year", s)
    model_type = text(r.get("sug_degem")) or ""
    if make is None or model is None or year is None:
        s.rows_dropped["key"] += 1
        return None
    return make, model, year, model_type


SPEC_MAPPED_SOURCE = {
    "_id",
    "tozeret_cd",
    "degem_cd",
    "shnat_yitzur",
    "sug_degem",
    "koah_sus",
    "nefah_manoa",
    "automatic_ind",
    "merkav",
    "mispar_kariot_avir",
    "mishkal_kolel",
    "technologiat_hanaa_nm",
    *SAFETY_FLAGS.values(),
}


# Spec 063A: `flag` reads any non-zero number as true, which the car card relies on. The
# catalog evidence needs strict 1 or 0, so a mapped flag column with any other value is kept
# under this `extra` entry, source name -> raw value, and reads as invalid there.
INVALID_FLAGS_EXTRA = "_invalid_flags"
_STRICT_FLAG_VALUES = frozenset({"0", "1"})


def invalid_flag_values(r: Row) -> dict[str, str]:
    """The mapped flag columns of this row whose value is present but not exactly 0 or 1.
    The registry's own unknown codes are no value at all, as a blank is."""
    unknown = vehicle_catalog().unknown_tokens
    sources = ("automatic_ind", *SAFETY_FLAGS.values())
    return {
        source: raw
        for source in sources
        if (raw := text(r.get(source))) is not None
        and raw not in _STRICT_FLAG_VALUES
        and " ".join(raw.split()) not in unknown
    }


def model_specs_row(r: Row, s: LoadStats, today: date) -> tuple | None:
    key = _model_key(r, s)
    if key is None:
        return None
    automatic = flag(r.get("automatic_ind"), "gearbox", s)
    gearbox = None if automatic is None else (Gearbox.automatic if automatic else Gearbox.manual)
    safety = {name: flag(r.get(src), name, s) for name, src in SAFETY_FLAGS.items()}
    extra = {k: v for k, v in r.items() if k not in SPEC_MAPPED_SOURCE and text(v) is not None}
    if invalid := invalid_flag_values(r):
        extra[INVALID_FLAGS_EXTRA] = invalid
    drive_technology_he = text(r.get("technologiat_hanaa_nm"))
    if drive_technology_he is not None and drive_technology_he not in DRIVE_TECHNOLOGY_FROM_HE:
        s.unmapped["drive_technology"][drive_technology_he] += 1
    return (
        *key,
        parse_int(r.get("koah_sus"), "horsepower", s),
        parse_int(r.get("nefah_manoa"), "engine_cc", s),
        _value(gearbox),
        body_type_he(r.get("merkav"), s),
        parse_int(r.get("mispar_kariot_avir"), "airbags", s),
        json.dumps(safety),
        parse_int(r.get("mishkal_kolel"), "weight_kg", s),
        drive_technology_he,
        json.dumps(extra, ensure_ascii=False),
    )


MODEL_SPECS_COLUMNS = (
    "make_code",
    "model_code",
    "year",
    "model_type",
    "horsepower",
    "engine_cc",
    "gearbox",
    "body_type_he",
    "airbags",
    "safety",
    "weight_kg",
    "drive_technology_he",
    "extra",
)


def list_prices_row(r: Row, s: LoadStats, today: date) -> tuple | None:
    key = _model_key(r, s)
    if key is None:
        return None
    return (*key, parse_int(r.get("mehir"), "price_nis", s), text(r.get("shem_yevuan")))


LIST_PRICES_COLUMNS = ("make_code", "model_code", "year", "model_type", "price_nis", "importer")


def status_row(status: PlateStatus) -> Transform:
    def transform(r: Row, s: LoadStats, today: date) -> tuple | None:
        p = plate(r.get("mispar_rechev"))
        if p is None:
            s.rows_dropped["plate"] += 1
            return None
        return (p, status.value)

    return transform


PLATE_STATUS_COLUMNS = ("plate", "status")


def garages_row(r: Row, s: LoadStats, today: date) -> tuple | None:
    number = parse_int(r.get("mispar_mosah"), "licence_number", s)
    if number is None:
        s.rows_dropped["key"] += 1
        return None
    return (
        number,
        text(r.get("shem_mosah")),
        text(r.get("sug_mosah")),
        text(r.get("yishuv")),
        text(r.get("miktzoa")),
    )


GARAGES_STAGE_COLUMNS = ("licence_number", "name", "garage_type_he", "town", "trade_he")


# ---------- the datasets ----------


@dataclass(frozen=True)
class Source:
    name: str
    resource_ids: tuple[str, ...]
    table: str
    columns: tuple[str, ...]
    key: tuple[str, ...]
    transform: Transform
    # plate_status is shared: each status list replaces only its own rows.
    status: PlateStatus | None = None
    # Sources whose staging rows differ from the live rows (licensed garages).
    stage_ddl: str | None = None
    insert_sql: str | None = None


def _status_source(name: str, status: PlateStatus, *resource_ids: str) -> Source:
    return Source(
        name,
        resource_ids,
        "plate_status",
        PLATE_STATUS_COLUMNS,
        ("plate", "status"),
        status_row(status),
        status=status,
    )


SOURCES: tuple[Source, ...] = (
    Source(
        "vehicles",
        ("053cea08-09bc-40ec-8f7a-156f0677aff3",),
        "vehicles",
        VEHICLES_COLUMNS,
        ("plate",),
        vehicles_row,
    ),
    Source(
        "mileage",
        ("56063a99-8a3e-4ff4-912e-5966c0279bad",),
        "mileage",
        MILEAGE_COLUMNS,
        ("plate",),
        mileage_row,
    ),
    Source(
        "ownership",
        ("bb2355dc-9ec7-4f06-9c3f-3344672171da",),
        "ownership",
        OWNERSHIP_COLUMNS,
        ("plate", "start_month"),
        ownership_row,
    ),
    Source(
        "recalls",
        ("36bf1404-0be4-49d2-82dc-2f1ead4a8b93",),
        "recalls",
        RECALLS_COLUMNS,
        ("plate", "recall_id"),
        recalls_row,
    ),
    Source(
        "recall_campaigns",
        ("2c33523f-87aa-44ec-a736-edbb0a82975e",),
        "recall_campaigns",
        CAMPAIGNS_COLUMNS,
        ("recall_id",),
        campaigns_row,
    ),
    Source(
        "model_specs",
        ("142afde2-6228-49f9-8a29-9b6c3a0cbe40",),
        "model_specs",
        MODEL_SPECS_COLUMNS,
        ("make_code", "model_code", "year", "model_type"),
        model_specs_row,
    ),
    Source(
        "list_prices",
        ("39f455bf-6db0-4926-859d-017f34eacbcb",),
        "list_prices",
        LIST_PRICES_COLUMNS,
        ("make_code", "model_code", "year", "model_type"),
        list_prices_row,
    ),
    _status_source(
        "personal_imports", PlateStatus.personal_import, "03adc637-b6fe-402b-9937-7c3d3afc9140"
    ),
    _status_source("motorcycles", PlateStatus.motorcycle, "bf9df4e2-d90d-4c0a-a400-19e15af8e95f"),
    # "Vehicles over 3.5 tonnes and vehicles without a model code".
    _status_source("trucks", PlateStatus.truck, "cd3acc5c-03c3-4c89-9c54-d40f93c0d790"),
    _status_source(
        "public_vehicles", PlateStatus.public_vehicle, "cf29862d-ca25-4691-84f6-1be60dcb4a1e"
    ),
    # Both inactive files (with and without a model code) are one status list.
    _status_source(
        "inactive",
        PlateStatus.inactive,
        "f6efe89a-fb3d-43a4-bb61-9bf12a9b9099",
        "6f6acd03-f351-4a8f-8ecf-df792f4f573a",
    ),
    _status_source("cancelled", PlateStatus.cancelled, "851ecab1-0622-4dbe-a6c7-f950cf82abf9"),
    Source(
        "licensed_garages",
        ("bb68386a-a331-4bbc-b668-bba2766d517d",),
        "licensed_garages",
        ("licence_number", "name", "garage_type_he", "town", "trades_he"),
        ("licence_number",),
        garages_row,
        # One source row per (garage, licensed trade); the live table has one row per garage.
        stage_ddl=(
            "licence_number bigint NOT NULL, name text, garage_type_he text, town text, "
            "trade_he text"
        ),
        insert_sql=(
            "INSERT INTO registry.licensed_garages "
            "(licence_number, name, garage_type_he, town, trades_he) "
            "SELECT licence_number, max(name), max(garage_type_he), max(town), "
            "coalesce(array_agg(DISTINCT trade_he ORDER BY trade_he) "
            "FILTER (WHERE trade_he IS NOT NULL), '{}') "
            "FROM {stage} GROUP BY licence_number"
        ),
    ),
)

SOURCES_BY_NAME: dict[str, Source] = {s.name: s for s in SOURCES}
DATASET_NAMES: tuple[str, ...] = tuple(SOURCES_BY_NAME)
CORE_DATASETS: tuple[str, ...] = (
    "vehicles",
    "mileage",
    "ownership",
    "recalls",
    "recall_campaigns",
    "model_specs",
    "list_prices",
)
