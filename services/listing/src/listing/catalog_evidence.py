"""Catalog evidence: what the model spec sheet says about a listing's exact model (spec 063A).

The catalog row is found by the full model key (make code, model code, manufacture year and
model type, G-9) read from the listing's saved car card, so an old listing sees a refreshed
catalog on the next request without being edited. There is no fallback by name.

`listing_catalog_evidence` reads one listing's row by primary key and
`catalog_evidence_for_listings` left-joins many listings' rows in one statement; both normalize
with the same Python reading. `catalog_predicate` and `catalog_value_subquery` express that
reading in SQL for Find's WHERE and ORDER BY, and the tests hold the two readings equal on
malformed values. Every value comes with a state:

- known: a valid value, the only state that may decide eligibility;
- missing: no key, no catalog row, a blank value or, for an installation source, no
  positive paired system;
- invalid: present but outside the field's accepted values;
- conflicting: disagrees with the listing's own registry identity or its paired system;
- stale: the catalog load is older than the registry stale-days policy.

I fields are internal and never projected. Nothing here writes to the database.
"""

from __future__ import annotations

import enum
import re
import uuid
from collections.abc import Iterable, Mapping
from dataclasses import dataclass
from datetime import date
from decimal import Decimal
from typing import Any

from sqlalchemy import (
    ColumnElement,
    Integer,
    Numeric,
    Text,
    and_,
    case,
    cast,
    false,
    func,
    null,
    select,
    true,
)
from sqlalchemy.orm import Session, aliased
from tb_common.vehicle_catalog import (
    FILTER_OPERATIONS,
    CatalogError,
    CatalogField,
    vehicle_catalog,
)

from listing.freshness import is_stale
from listing.models import Dataset, Listing, ModelSpec
from listing.registry_body_types import BODY_TYPE_FROM_HE
from listing.registry_sources import (
    DRIVE_TECHNOLOGY_FROM_HE,
    FUEL_FROM_HE,
    INVALID_FLAGS_EXTRA,
)


class EvidenceState(enum.StrEnum):
    known = "known"
    missing = "missing"
    invalid = "invalid"
    conflicting = "conflicting"
    stale = "stale"


@dataclass(frozen=True)
class ModelScope:
    """The four-part key the evidence was read for."""

    make_code: str
    model_code: str
    year: int
    model_type: str


@dataclass(frozen=True)
class CatalogSnapshot:
    """The catalog load a request reads: its date and whether it is fresh enough to use."""

    data_date: date | None
    fresh: bool
    revision: str


@dataclass(frozen=True)
class CatalogEvidence:
    key: str
    source: str
    state: EvidenceState
    value: bool | int | str | None
    scope: ModelScope | None
    catalog_date: date | None
    revision: str


# Characters trimmed from a raw value, and the whitespace collapsed inside a name. Listed
# explicitly so Python and PostgreSQL treat exactly the same characters as space.
_TRIM = " \t\r\n"
_SPACE_RUN = "[ \t\r\n]+"
_QUOTES_AND_SPACE = "[\"'׳״ \t\r\n]"
_WHOLE_NUMBER = "^[0-9]{1,9}$"
_DECIMAL = r"^[0-9]{1,12}(\.[0-9]{1,12})?$"

FUEL_BY_LOOSE_NAME = {re.sub(_QUOTES_AND_SPACE, "", k): v.value for k, v in FUEL_FROM_HE.items()}
# "רכב חשמלי" has no drive code of its own (HD-1); the catalog field calls it electric.
DRIVE_TECHNOLOGY_BY_NAME = {
    raw: drive.value if drive is not None else "electric"
    for raw, drive in DRIVE_TECHNOLOGY_FROM_HE.items()
}
BODY_TYPE_BY_NAME = {raw: body.value for raw, body in BODY_TYPE_FROM_HE.items()}
OTHER_BODY_TYPE = "other"


def projected_fields(keys: Iterable[str] | None = None) -> list[CatalogField]:
    """The fields a view returns: the named keys, or every non-internal field."""
    catalog = vehicle_catalog()
    if keys is None:
        return [field for field in catalog.fields if field.policy != "I"]
    fields = [catalog.field(key) for key in keys]
    if any(field.policy == "I" for field in fields):
        raise CatalogError("internal_field", "internal fields are never projected")
    return fields


def catalog_snapshot(db: Session, stale_days: int, today: date | None = None) -> CatalogSnapshot:
    """The current model spec load. A failed refresh keeps the last good load and its date,
    so the catalog stays usable until that date passes the stale-days policy."""
    data_date = db.scalar(select(Dataset.data_date).where(Dataset.name == "model_specs"))
    return CatalogSnapshot(
        data_date=data_date,
        fresh=not is_stale(data_date, stale_days, today),
        revision=vehicle_catalog().revision,
    )


# ---------- one listing, normalized in Python ----------


def _vehicle_types() -> tuple[str, ...]:
    """The vehicle types a model key can hold: P and M, the raw spellings of `sug_degem`."""
    return tuple(vehicle_catalog().by_source("sug_degem").domain.table or {})


def _is_code(value: Any) -> bool:
    return isinstance(value, str) and bool(value.strip(_TRIM))


def model_scope(car: Mapping[str, Any], car_year: int | None) -> ModelScope | None:
    """The listing's model key, or None when a part is missing, blank or of the wrong shape,
    or the card and the listing disagree about the year. A blank vehicle type is no key: two
    incomplete rows must never match each other."""
    make_code, model_code, year = car.get("make_code"), car.get("model_code"), car.get("year")
    model_type = car.get("model_type")
    if not _is_code(make_code) or not _is_code(model_code):
        return None
    if not isinstance(year, int) or isinstance(year, bool) or year != car_year:
        return None
    if not isinstance(model_type, str) or model_type not in _vehicle_types():
        return None
    return ModelScope(make_code, model_code, year, model_type)


def clean_text(raw: Any) -> str | None:
    """A raw catalog value as trimmed text; blank and the registry's unknown tokens are None."""
    if raw is None:
        return None
    if isinstance(raw, bool):
        raw = "true" if raw else "false"
    value = str(raw).strip(_TRIM)
    if not value or re.sub(_SPACE_RUN, " ", value) in vehicle_catalog().unknown_tokens:
        return None
    return value


def normalized_name(value: str) -> str:
    return re.sub(_SPACE_RUN, " ", value).upper()


def _raw_value(field: CatalogField, spec: ModelSpec) -> Any:
    binding = field.binding
    if binding.store in ("key", "column"):
        return getattr(spec, binding.name)
    if binding.store == "safety":
        return (spec.safety or {}).get(binding.name)
    if binding.store == "extra":
        return (spec.extra or {}).get(binding.name)
    return None


def _has_invalid_flag_marker(field: CatalogField, spec: ModelSpec) -> bool:
    return field.source in ((spec.extra or {}).get(INVALID_FLAGS_EXTRA) or {})


def _in_range(field: CatalogField, number: int) -> int | None:
    return number if field.domain.min <= number <= field.domain.max else None


def _normalized_integer(field: CatalogField, raw: Any) -> int | None:
    if field.binding.store == "extra":
        text = clean_text(raw)
        return _in_range(field, int(text)) if re.match(_WHOLE_NUMBER, text) else None
    if isinstance(raw, bool) or not isinstance(raw, int):
        return None
    return _in_range(field, raw)


def _normalized_enum(field: CatalogField, raw: Any) -> str | None:
    normalizer = field.domain.normalizer
    if normalizer == "gearbox":
        return raw if raw in field.domain.values else None
    text = clean_text(raw)
    if normalizer == "body_type":
        return BODY_TYPE_BY_NAME.get(text, OTHER_BODY_TYPE)
    if normalizer == "fuel":
        return FUEL_BY_LOOSE_NAME.get(re.sub(_QUOTES_AND_SPACE, "", text))
    if normalizer == "drive_technology":
        return DRIVE_TECHNOLOGY_BY_NAME.get(text)
    return (field.domain.table or {}).get(text)


def _normalized_decimal(field: CatalogField, raw: Any) -> str | None:
    text = clean_text(raw)
    if not re.match(_DECIMAL, text):
        return None
    floor = field.domain.greater_than
    return text if floor is None or Decimal(text) > Decimal(floor) else None


def normalize_value(field: CatalogField, raw: Any) -> tuple[EvidenceState, Any]:
    """One raw catalog value read by its field's rules: (state, value or None)."""
    is_flag_column = field.binding.store == "safety" or field.domain.normalizer == "gearbox"
    if raw is None or (not is_flag_column and clean_text(raw) is None):
        return EvidenceState.missing, None
    kind = field.domain.kind
    if kind == "flag" and field.binding.store == "safety":
        value = raw if isinstance(raw, bool) else None
    elif kind == "flag":
        value = {"1": True, "0": False}.get(clean_text(raw))
    elif kind == "integer":
        value = _normalized_integer(field, raw)
    elif kind == "enum":
        value = _normalized_enum(field, raw)
    elif kind == "registry_name":
        name = normalized_name(clean_text(raw))
        value = name if len(name) <= field.domain.max_length else None
    else:
        value = _normalized_decimal(field, raw)
    if value is None:
        return EvidenceState.invalid, None
    return EvidenceState.known, value


def _listing_overlap_value(field: CatalogField, car: Mapping[str, Any]) -> Any:
    """The listing's own registry value for a field that repeats listing identity."""
    raw = car.get(field.listing_overlap)
    if field.listing_overlap == "fuel":
        return raw
    text = clean_text(raw)
    return normalized_name(text) if text is not None else None


def _evidence_state(
    field: CatalogField, spec: ModelSpec, car: Mapping[str, Any]
) -> tuple[EvidenceState, Any]:
    if _has_invalid_flag_marker(field, spec):
        return EvidenceState.invalid, None
    state, value = normalize_value(field, _raw_value(field, spec))
    if state is EvidenceState.known and field.listing_overlap:
        own = _listing_overlap_value(field, car)
        if own is not None and own != value:
            return EvidenceState.conflicting, None
    return state, value


def _apply_pairing(
    field: CatalogField, state: EvidenceState, value: Any, paired: tuple[EvidenceState, Any]
) -> tuple[EvidenceState, Any]:
    """An installation source counts only beside a positive paired system."""
    if state is not EvidenceState.known:
        return state, value
    paired_state, paired_value = paired
    if paired_state is EvidenceState.known and paired_value is True:
        return state, value
    if paired_state is EvidenceState.known:
        return EvidenceState.conflicting, None
    return EvidenceState.missing, None


def _evidence_from_row(
    fields: list[CatalogField],
    spec: ModelSpec | None,
    car: Mapping[str, Any],
    snapshot: CatalogSnapshot,
) -> dict[str, CatalogEvidence]:
    """Both views end here: the fields of one listing, read from its catalog row or None."""
    catalog = vehicle_catalog()
    readings: dict[str, tuple[EvidenceState, Any]] = {}

    def reading(field: CatalogField) -> tuple[EvidenceState, Any]:
        if field.source not in readings:
            if not snapshot.fresh:
                readings[field.source] = (EvidenceState.stale, None)
            elif spec is None:
                readings[field.source] = (EvidenceState.missing, None)
            else:
                readings[field.source] = _evidence_state(field, spec, car)
        return readings[field.source]

    scope = None
    if snapshot.fresh and spec is not None:
        scope = ModelScope(spec.make_code, spec.model_code, spec.year, spec.model_type)
    evidence = {}
    for field in fields:
        state, value = reading(field)
        if field.paired_with:
            paired = reading(catalog.by_source(field.paired_with))
            state, value = _apply_pairing(field, state, value, paired)
        evidence[field.key] = CatalogEvidence(
            key=field.key,
            source=field.source,
            state=state,
            value=value if state is EvidenceState.known else None,
            scope=scope,
            catalog_date=snapshot.data_date,
            revision=snapshot.revision,
        )
    return evidence


def listing_catalog_evidence(
    db: Session, listing: Listing, snapshot: CatalogSnapshot, keys: Iterable[str] | None = None
) -> dict[str, CatalogEvidence]:
    """The catalog evidence for one listing, by canonical key. One primary-key read."""
    fields = projected_fields(keys)
    car = listing.car or {}
    scope = model_scope(car, listing.car_year)
    spec = None
    if snapshot.fresh and scope is not None:
        spec = db.get(ModelSpec, (scope.make_code, scope.model_code, scope.year, scope.model_type))
    return _evidence_from_row(fields, spec, car, snapshot)


# 065E: the two catalog fields the seller's draft card shows beside the spec sheet.
SUNROOF_KEY = "catalog.halon_bagg_ind"
DRIVE_CONFIGURATION_KEY = "catalog.hanaa_nm"
# Only the two configurations a buyer reads as a feature; any other name stays unknown.
DRIVETRAIN_BY_CONFIGURATION = {"4X4": "four_wheel", "4X2": "two_wheel"}


def card_catalog_highlights(
    spec: ModelSpec, car: Mapping[str, Any], snapshot: CatalogSnapshot
) -> dict[str, Any]:
    """065E: the roof window and drive of the card's exact model, read under the same rules
    as every catalog answer (ADR 016). A value that is not known, from a stale load or a
    card without a full model key, is None: never inferred."""
    known_scope = snapshot.fresh and model_scope(car, car.get("year")) is not None
    fields = projected_fields([SUNROOF_KEY, DRIVE_CONFIGURATION_KEY])
    evidence = _evidence_from_row(fields, spec if known_scope else None, car, snapshot)
    return {
        "sunroof": evidence[SUNROOF_KEY].value,
        "drivetrain": DRIVETRAIN_BY_CONFIGURATION.get(evidence[DRIVE_CONFIGURATION_KEY].value),
    }


def catalog_evidence_for_listings(
    db: Session,
    listing_ids: Iterable[uuid.UUID],
    snapshot: CatalogSnapshot,
    keys: Iterable[str] | None = None,
) -> dict[uuid.UUID, dict[str, CatalogEvidence]]:
    """The catalog evidence for many listings, by listing and key: one statement that
    left-joins each listing's catalog row by the exact key, then the same reading as above."""
    fields = projected_fields(keys)
    ids = list(listing_ids)
    if not ids:
        return {}
    spec = aliased(ModelSpec, name="catalog_spec")
    query = select(Listing.id, Listing.car).where(Listing.id.in_(ids))
    if snapshot.fresh:
        query = query.add_columns(spec).outerjoin(spec, catalog_join_condition(spec))
    return {
        row.id: _evidence_from_row(fields, row[2] if snapshot.fresh else None, row.car, snapshot)
        for row in db.execute(query)
    }


# ---------- conditions for Find: the same reading in SQL ----------


def catalog_join_condition(spec: Any) -> ColumnElement[bool]:
    """The exact four-part key between a listing's card and a model_specs row (or alias).
    As in `model_scope`: nonblank text codes, a numeric year equal to the listing's and a
    vehicle type of P or M."""
    make_code, model_code = Listing.car["make_code"], Listing.car["model_code"]
    model_type = Listing.car["model_type"]
    return and_(
        func.jsonb_typeof(make_code) == "string",
        func.jsonb_typeof(model_code) == "string",
        func.jsonb_typeof(Listing.car["year"]) == "number",
        func.jsonb_typeof(model_type) == "string",
        func.btrim(make_code.astext, _TRIM) != "",
        func.btrim(model_code.astext, _TRIM) != "",
        model_type.astext.in_(_vehicle_types()),
        spec.make_code == make_code.astext,
        spec.model_code == model_code.astext,
        spec.year == Listing.car_year,
        Listing.car["year"].astext == cast(Listing.car_year, Text),
        spec.model_type == model_type.astext,
    )


def _sql_clean(expression: ColumnElement[Any]) -> ColumnElement[str]:
    trimmed = func.nullif(func.btrim(expression, _TRIM), "")
    collapsed = func.regexp_replace(trimmed, _SPACE_RUN, " ", "g")
    return case((collapsed.in_(vehicle_catalog().unknown_tokens), null()), else_=trimmed)


def _sql_name(text: ColumnElement[str]) -> ColumnElement[str]:
    return func.upper(func.regexp_replace(text, _SPACE_RUN, " ", "g"))


def _sql_raw(field: CatalogField, spec: Any) -> ColumnElement[Any]:
    binding = field.binding
    if binding.store in ("key", "column"):
        return getattr(spec, binding.name)
    if binding.store == "safety":
        return spec.safety[binding.name].astext
    return spec.extra[binding.name].astext


def _sql_invalid_marker(field: CatalogField, spec: Any) -> ColumnElement[bool]:
    return func.coalesce(spec.extra[INVALID_FLAGS_EXTRA].has_key(field.source), False)


def _sql_in_range(field: CatalogField, number: ColumnElement[int]) -> ColumnElement[int]:
    return case((number.between(field.domain.min, field.domain.max), number))


def _sql_integer(field: CatalogField, raw: ColumnElement[Any]) -> ColumnElement[int]:
    if field.binding.store != "extra":
        return _sql_in_range(field, raw)
    text = _sql_clean(raw)
    # The regular expression guards the cast: a nested CASE is evaluated in order.
    return case((text.regexp_match(_WHOLE_NUMBER), _sql_in_range(field, cast(text, Integer))))


def _sql_enum(field: CatalogField, raw: ColumnElement[Any]) -> ColumnElement[str]:
    normalizer = field.domain.normalizer
    if normalizer == "gearbox":
        return case((raw.in_(field.domain.values), raw))
    text = _sql_clean(raw)
    if normalizer == "body_type":
        return case(
            (text.is_(None), null()),
            else_=case(BODY_TYPE_BY_NAME, value=text, else_=OTHER_BODY_TYPE),
        )
    if normalizer == "fuel":
        loose = func.regexp_replace(text, _QUOTES_AND_SPACE, "", "g")
        return case(FUEL_BY_LOOSE_NAME, value=loose)
    if normalizer == "drive_technology":
        return case(DRIVE_TECHNOLOGY_BY_NAME, value=text)
    return case(field.domain.table or {}, value=text)


def _sql_decimal(field: CatalogField, raw: ColumnElement[Any]) -> ColumnElement[str]:
    text = _sql_clean(raw)
    floor = field.domain.greater_than
    # As for integers, the nested CASE checks the shape before the cast.
    accepted = text if floor is None else case((cast(text, Numeric) > Decimal(floor), text))
    return case((text.regexp_match(_DECIMAL), accepted))


def _sql_normalized(field: CatalogField, spec: Any) -> ColumnElement[Any]:
    raw = _sql_raw(field, spec)
    kind = field.domain.kind
    if kind == "flag" and field.binding.store == "safety":
        value = case((raw == "true", True), (raw == "false", False))
    elif kind == "flag":
        value = case((_sql_clean(raw) == "1", True), (_sql_clean(raw) == "0", False))
    elif kind == "integer":
        value = _sql_integer(field, raw)
    elif kind == "enum":
        value = _sql_enum(field, raw)
    elif kind == "registry_name":
        name = _sql_name(_sql_clean(raw))
        value = case((func.char_length(name) <= field.domain.max_length, name))
    else:
        value = _sql_decimal(field, raw)
    if field.binding.store == "safety" or field.domain.normalizer == "gearbox":
        value = case((_sql_invalid_marker(field, spec), null()), else_=value)
    return value


def _sql_conflict(field: CatalogField, normalized: ColumnElement[Any]) -> ColumnElement[bool]:
    if not field.listing_overlap:
        return false()
    own = Listing.car[field.listing_overlap].astext
    if field.listing_overlap != "fuel":
        own = _sql_name(_sql_clean(own))
    return func.coalesce(and_(own.is_not(None), own != normalized), False)


def _sql_paired_system_known(field: CatalogField, spec: Any) -> ColumnElement[bool]:
    """True when the field needs no paired system or the paired system is known present."""
    if not field.paired_with:
        return true()
    paired = _sql_normalized(vehicle_catalog().by_source(field.paired_with), spec)
    return func.coalesce(paired, False)


def catalog_value(field: CatalogField, spec: Any) -> ColumnElement[Any]:
    """The field's typed value when its state would be known, else SQL NULL."""
    normalized = _sql_normalized(field, spec)
    conditions = and_(~_sql_conflict(field, normalized), _sql_paired_system_known(field, spec))
    return case((conditions, normalized))


def _checked_value(field: CatalogField, op: str, value: Any) -> Any:
    """The predicate value, validated against the field's type and domain."""
    values = value if isinstance(value, list) else [value]
    if not values or (isinstance(value, list) and (field.policy != "T" or op not in ("eq", "ne"))):
        raise CatalogError("type_mismatch", f"{field.key} {op} takes one value")
    for item in values:
        if field.policy == "B" and field.domain.kind == "flag" and not isinstance(item, bool):
            raise CatalogError("type_mismatch", f"{field.key} takes true or false")
        if field.domain.kind == "integer":
            if isinstance(item, bool) or not isinstance(item, int):
                raise CatalogError("type_mismatch", f"{field.key} takes a whole number")
            if not field.domain.min <= item <= field.domain.max:
                raise CatalogError("out_of_domain", f"{field.key} {item} is out of range")
        if field.domain.kind == "enum" and item not in field.domain.values:
            raise CatalogError("out_of_domain", f"{field.key} has no value {item!r}")
        if field.domain.kind == "registry_name" and (
            not isinstance(item, str) or clean_text(item) is None
        ):
            raise CatalogError("type_mismatch", f"{field.key} takes a registry name")
    if field.domain.kind == "registry_name":
        values = [normalized_name(clean_text(item)) for item in values]
    return values if isinstance(value, list) else values[0]


def catalog_predicate(
    key: str, op: str, value: Any, snapshot: CatalogSnapshot
) -> ColumnElement[bool]:
    """One allowlisted condition on a listing's catalog evidence, for a query over listings.

    The result is SQL NULL when the evidence is not known, so neither a requirement nor its
    opposite (`eq false`, `ne`) passes a WHERE, and negating it with NOT keeps it unknown.
    An unknown key, an operation the field's policy does not allow or a value of the wrong
    type raises `CatalogError` instead of being dropped.
    """
    field = vehicle_catalog().field(key)
    if op not in field.operations or op not in FILTER_OPERATIONS[field.policy]:
        raise CatalogError("operation_not_allowed", f"{key} does not allow {op}")
    expected = _checked_value(field, op, value)
    current = catalog_value_subquery(key, snapshot)
    if op == "min":
        return current >= expected
    if op == "max":
        return current <= expected
    if isinstance(expected, list):
        return current.in_(expected) if op == "eq" else current.not_in(expected)
    return current == expected if op == "eq" else current != expected


def catalog_value_subquery(key: str, snapshot: CatalogSnapshot) -> ColumnElement[Any]:
    """A listing's known value for one key, as a correlated scalar subquery on its exact
    catalog row: NULL when not known or when the catalog is stale. Usable in WHERE and
    ORDER BY of any query over listings, with no join to add."""
    field = vehicle_catalog().field(key)
    if field.policy == "I":
        raise CatalogError("internal_field", "internal fields are never projected")
    if not snapshot.fresh:
        return null()
    spec = aliased(ModelSpec)
    return select(catalog_value(field, spec)).where(catalog_join_condition(spec)).scalar_subquery()


# ---------- columns the dictionary does not know ----------


def unrecognized_columns(db: Session) -> dict[str, int]:
    """Stored `extra` names the dictionary does not list, with row counts. They stay inert:
    no view or predicate reads them."""
    known = vehicle_catalog().stored_names() | {INVALID_FLAGS_EXTRA}
    names = select(func.jsonb_object_keys(ModelSpec.extra).label("name")).subquery()
    rows = db.execute(select(names.c.name, func.count()).group_by(names.c.name)).all()
    return {name: count for name, count in rows if name not in known}
