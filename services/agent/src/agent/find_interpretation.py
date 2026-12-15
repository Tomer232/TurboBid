"""The parts of a find request that F-1 cannot hold (spec 050.2, 048 S1 to S7).

The model reports each number as it was worded: a field, a comparison, a value and a unit
("under ₪70,000" is price, lt, 70000, nis). This module turns that into whole-unit,
inclusive limits, so the arithmetic is never the model's: "under 70,000" becomes at most
69,999, and "up to 300 miles" at most 482 km. Every other new value is validated the same
way F-1 values are (spec 015 FA-3): a bad one is dropped and named, never passed on.
"""

from __future__ import annotations

import logging
import math
from decimal import Decimal, InvalidOperation
from enum import StrEnum
from typing import Any

from pydantic import BaseModel, StrictFloat, StrictInt, ValidationError
from tb_common.find_catalog import (
    MAX_GROUPS,
    SIGNALS,
    check_condition,
    find_field,
    group_id,
)
from tb_common.vehicle_catalog import CatalogError, vehicle_catalog

from agent.schemas import (
    Ambiguity,
    AmbiguityKind,
    BadgeName,
    BodyType,
    CarCategory,
    DroppedFilter,
    FindConstraints,
    FindPreferences,
    FindSort,
    Fuel,
    Gearbox,
    Powertrain,
    UnsupportedRequest,
    UnsupportedTopic,
)

log = logging.getLogger("agent.find_interpretation")

KM_PER_MILE = Decimal("1.609344")


class BoundField(StrEnum):
    price = "price"
    mileage = "mileage"
    driving_range = "range"
    year = "year"
    seats = "seats"
    owners = "owners"
    horsepower = "horsepower"


class Comparison(StrEnum):
    lt = "lt"
    le = "le"
    eq = "eq"
    ge = "ge"
    gt = "gt"


class Unit(StrEnum):
    nis = "nis"
    usd = "usd"
    eur = "eur"
    km = "km"
    mi = "mi"
    kg = "kg"  # 063C: a trailer's loaded weight in a towing question
    none = "none"


def _enum_values(values: type[StrEnum]) -> list[str]:
    return [value.value for value in values]


def _any_of(values: type[StrEnum]) -> dict[str, Any]:
    return {"type": "array", "items": {"type": "string", "enum": _enum_values(values)}}


_NAMES = {"type": "array", "items": {"type": "string"}}
_BOUNDS = {
    "type": "array",
    "items": {
        "type": "object",
        "properties": {
            "field": {"type": "string", "enum": _enum_values(BoundField)},
            "op": {"type": "string", "enum": _enum_values(Comparison)},
            "value": {"type": "number"},
            "unit": {"type": "string", "enum": _enum_values(Unit)},
        },
        "required": ["field", "op", "value", "unit"],
        "additionalProperties": False,
    },
}

# Spec 063C: one catalog alternative as the model words it; `value` is a flag, a number
# (with `unit`, as worded) or registry text, checked against the dictionary here.
_CATALOG = {
    "type": "array",
    "items": {
        "type": "object",
        "properties": {
            "any_of": {
                "type": "array",
                "items": {
                    "type": "object",
                    "properties": {
                        "key": {"type": "string"},
                        "op": {"type": "string", "enum": ["eq", "ne", "lt", "le", "ge", "gt"]},
                        "value": {},
                        "unit": {"type": "string"},
                    },
                    "required": ["key", "op", "value"],
                    "additionalProperties": False,
                },
            }
        },
        "required": ["any_of"],
        "additionalProperties": False,
    },
}

# The reply schema's properties beyond F-1's non-numeric fields (structured outputs take no
# numeric bounds, so the models below check them).
EXTRA_REPLY_PROPERTIES: dict[str, Any] = {
    "bounds": _BOUNDS,
    "makes": _NAMES,
    "exclude_makes": _NAMES,
    "models": _NAMES,
    "exclude_models": _NAMES,
    "trims": _NAMES,
    "exclude_fuel": _any_of(Fuel),
    "exclude_body_type": _any_of(BodyType),
    "powertrain": _any_of(Powertrain),
    "category": {"type": "string", "enum": _enum_values(CarCategory)},
    "exclude_category": {"type": "string", "enum": ["sports"]},
    "catalog": _CATALOG,
    "sort": {"type": "string", "enum": _enum_values(FindSort)},
    "prefer": {
        "type": "object",
        "properties": {
            "bounds": _BOUNDS,
            "fuel": _any_of(Fuel),
            "exclude_fuel": _any_of(Fuel),
            "powertrain": _any_of(Powertrain),
            "body_type": _any_of(BodyType),
            "gearbox": {"type": "string", "enum": _enum_values(Gearbox)},
            "make": {"type": "string"},
            "green": _any_of(BadgeName),
            "catalog": _CATALOG,
            "signals": {"type": "array", "items": {"type": "string", "enum": list(SIGNALS)}},
        },
        "additionalProperties": False,
    },
    "unsupported": {
        "type": "array",
        "items": {
            "type": "object",
            "properties": {
                "topic": {"type": "string", "enum": _enum_values(UnsupportedTopic)},
                "required": {"type": "boolean"},
            },
            "required": ["topic", "required"],
            "additionalProperties": False,
        },
    },
    "ambiguity": {
        "type": "object",
        "properties": {
            "kind": {"type": "string", "enum": _enum_values(AmbiguityKind)},
            "value": {"type": "number"},
            "unit": {"type": "string", "enum": _enum_values(Unit)},
            "thousands": {"type": "boolean"},
        },
        "required": ["kind"],
        "additionalProperties": False,
    },
}

# Where each end of a bound goes: (low target, high target), each (part, field name), where
# the part is `filters` (F-1) or `constraints` (spec 050.2).
_TARGETS: dict[BoundField, tuple[tuple[str, str], tuple[str, str]]] = {
    BoundField.price: (("constraints", "min_price"), ("filters", "max_price")),
    BoundField.mileage: (("constraints", "min_mileage_km"), ("constraints", "max_mileage_km")),
    BoundField.year: (("filters", "min_year"), ("constraints", "max_year")),
    BoundField.seats: (("filters", "min_seats"), ("constraints", "max_seats")),
    BoundField.owners: (("constraints", "min_owners"), ("filters", "max_owners")),
    BoundField.horsepower: (
        ("constraints", "min_horsepower"),
        ("constraints", "max_horsepower"),
    ),
}
_PREFERENCE_TARGETS: dict[BoundField, tuple[str | None, str | None]] = {
    BoundField.price: (None, "max_price"),
    BoundField.owners: (None, "max_owners"),
    BoundField.year: ("min_year", None),
    BoundField.mileage: (None, "max_mileage_km"),
}
# A budget or an odometer reading worded as one number is a ceiling ("Electric 50,000 NIS").
_EQUAL_MEANS_AT_MOST = {BoundField.price, BoundField.mileage}
# Prices are always NIS and an odometer is read in km unless miles are named.
_UNITS = {
    BoundField.price: {Unit.nis, Unit.none},
    BoundField.mileage: {Unit.km, Unit.mi, Unit.none},
}
_FOREIGN_CURRENCIES = {Unit.usd, Unit.eur}

CONSTRAINT_FIELDS = (
    "makes",
    "exclude_makes",
    "models",
    "exclude_models",
    "trims",
    "exclude_fuel",
    "exclude_body_type",
    "powertrain",
    "category",
    "exclude_category",
)
# Dropping one of these would only rank or ask differently, never widen a search.
_SOFT_PARTS = ("prefer.", "ambiguity", "sort")


class Interpretation(BaseModel):
    """Everything a reply says beyond F-1's non-numeric fields."""

    numeric_filters: dict[str, int]
    constraints: FindConstraints
    preferences: FindPreferences
    unsupported: list[UnsupportedRequest]
    ambiguity: Ambiguity | None
    dropped: list[DroppedFilter]
    sort: FindSort | None = None

    def spec_050_fields(self) -> dict[str, Any]:
        """Only the parts that say something, so a plain F-1 reply is answered exactly as
        before spec 050.2."""
        fields = {
            "constraints": self.constraints,
            "preferences": self.preferences,
            "unsupported": self.unsupported,
            "ambiguity": self.ambiguity,
            "sort": self.sort,
        }
        return {
            name: value
            for name, value in fields.items()
            if value and (not isinstance(value, BaseModel) or value.model_fields_set)
        }


def whole_range(op: Comparison, value: Decimal) -> tuple[int | None, int | None]:
    """The inclusive whole-number range a comparison allows: "< 45,500" is at most 45,499,
    "<= 482.8" at most 482 and ">= 482.8" at least 483."""
    if op is Comparison.lt:
        return None, math.ceil(value) - 1
    if op is Comparison.le:
        return None, math.floor(value)
    if op is Comparison.gt:
        return math.floor(value) + 1, None
    if op is Comparison.ge:
        return math.ceil(value), None
    return math.ceil(value), math.floor(value)


def in_km(value: Decimal, unit: Unit) -> Decimal:
    """1 mile is exactly 1.609344 km; nothing is rounded before the comparison."""
    return value * KM_PER_MILE if unit is Unit.mi else value


class _Bound(BaseModel, extra="forbid"):
    field: BoundField
    op: Comparison
    value: StrictInt | StrictFloat
    unit: Unit


def _bound(raw: Any) -> tuple[_Bound, Decimal] | None:
    try:
        bound = _Bound.model_validate(raw)
        value = Decimal(str(bound.value))
    except (ValidationError, InvalidOperation):
        return None
    if not value.is_finite() or value < 0:
        return None
    return bound, value


def _tighter(current: int | None, new: int, high: bool) -> int:
    if current is None:
        return new
    return min(current, new) if high else max(current, new)


def bound_limits(
    raw_bounds: list[Any], dropped: list[DroppedFilter], unsupported: list[UnsupportedRequest]
) -> dict[tuple[str, str], int]:
    """The whole-unit limits the bounds set, keyed by (part, field name). A range bound is
    unsupported, and so is a price in another currency: neither is ever converted."""
    limits: dict[tuple[str, str], int] = {}
    for raw in raw_bounds:
        parsed = _bound(raw)
        if parsed is None:
            dropped.append(DroppedFilter(field="bounds", value=raw))
            continue
        bound, value = parsed
        if bound.field is BoundField.driving_range:
            unsupported.append(
                UnsupportedRequest(topic=UnsupportedTopic.driving_range, required=True)
            )
            continue
        if bound.field is BoundField.price and bound.unit in _FOREIGN_CURRENCIES:
            unsupported.append(
                UnsupportedRequest(topic=UnsupportedTopic.foreign_currency, required=True)
            )
            continue
        if bound.unit not in _UNITS.get(bound.field, {Unit.none}):
            dropped.append(DroppedFilter(field="bounds", value=raw))
            continue
        op = bound.op
        if op is Comparison.eq and bound.field in _EQUAL_MEANS_AT_MOST:
            op = Comparison.le
        low, high = whole_range(op, in_km(value, bound.unit))
        low_target, high_target = _TARGETS[bound.field]
        if low is not None:
            limits[low_target] = _tighter(limits.get(low_target), low, high=False)
        if high is not None:
            limits[high_target] = _tighter(limits.get(high_target), high, high=True)
    # Every registry owner count starts at one, so "at least one owner" adds nothing.
    if limits.get(("constraints", "min_owners")) == 1:
        del limits[("constraints", "min_owners")]
    return limits


def preference_limits(raw_bounds: list[Any], dropped: list[DroppedFilter]) -> dict[str, int]:
    limits: dict[str, int] = {}
    for raw in raw_bounds:
        parsed = _bound(raw)
        targets = _PREFERENCE_TARGETS.get(parsed[0].field) if parsed else None
        if parsed is None or targets is None:
            dropped.append(DroppedFilter(field="prefer.bounds", value=raw))
            continue
        bound, value = parsed
        low, high = whole_range(bound.op, in_km(value, bound.unit))
        for target, limit, is_high in ((targets[0], low, False), (targets[1], high, True)):
            if target is not None and limit is not None:
                limits[target] = _tighter(limits.get(target), limit, is_high)
    return limits


def valid_fields(
    model: type[BaseModel],
    values: dict[str, Any],
    prefix: str,
    dropped: list[DroppedFilter],
    *,
    log_values: bool,
) -> dict[str, Any]:
    """The values `model` accepts one by one; each other value is dropped and named."""
    kept: dict[str, Any] = {}
    for name, value in values.items():
        if value is None:
            continue
        try:
            model.model_validate({name: value})
        except ValidationError:
            details = {"field": f"{prefix}{name}"} | ({"value": value} if log_values else {})
            log.warning("find value dropped", extra=details)
            dropped.append(DroppedFilter(field=f"{prefix}{name}", value=value))
            continue
        kept[name] = value
    return kept


# ---------- spec 063C: catalog groups and signals ----------


def _number_condition(key: str, op: str, value: Any) -> tuple[str, int] | None:
    """A worded comparison as one inclusive whole-number condition: "at least 900" is
    `min` 900, "under 1,500" is `max` 1,499 and "exactly 5" is `eq` 5."""
    if isinstance(value, bool) or not isinstance(value, int | float):
        return None
    try:
        number = Decimal(str(value))
        comparison = Comparison(op)
    except (InvalidOperation, ValueError):
        return None
    if not number.is_finite() or number < 0:
        return None
    low, high = whole_range(comparison, number)
    if comparison is Comparison.eq:
        return ("eq", low) if low == high else None
    return ("min", low) if low is not None else ("max", high)


def catalog_alternative(raw: Any) -> dict[str, Any] | None:
    """One alternative as the model wrote it, read into a canonical condition, or None
    when its key, operation, unit or value does not fit the dictionary."""
    if not isinstance(raw, dict) or not {"key", "op", "value"} <= raw.keys():
        return None
    if raw.keys() - {"key", "op", "value", "unit"}:
        return None
    try:
        field = find_field(raw["key"])
    except CatalogError:
        return None
    op, value, unit = raw["op"], raw["value"], raw.get("unit")
    if field.policy == "B":
        if not isinstance(value, bool) or op not in ("eq", "ne"):
            return None
        op, value = "eq", value if op == "eq" else not value
    elif field.policy == "N":
        if unit not in (None, "none", field.unit):
            return None
        condition = _number_condition(field.key, op, value)
        if condition is None:
            return None
        op, value = condition
    try:
        check_condition(field.key, op, value)
    except CatalogError:
        return None
    return {"key": field.key, "op": op, "value": value}


def catalog_groups(raw: Any, field_name: str, dropped: list[DroppedFilter]) -> list[dict]:
    """The model's groups, each canonical and once. A group with any unreadable
    alternative is dropped whole and named: reading only part of an OR would narrow it."""
    groups: list[dict[str, Any]] = []
    seen: set[str] = set()
    for item in raw if isinstance(raw, list) else []:
        alternatives = item.get("any_of") if isinstance(item, dict) else None
        if not isinstance(alternatives, list) or not 1 <= len(alternatives) <= 8:
            dropped.append(DroppedFilter(field=field_name, value=item))
            continue
        read = [catalog_alternative(alternative) for alternative in alternatives]
        if any(condition is None for condition in read):
            dropped.append(DroppedFilter(field=field_name, value=item))
            continue
        unique = list({group_id([c]): c for c in read}.values())
        identity = group_id(unique)
        if identity not in seen:
            seen.add(identity)
            groups.append({"any_of": unique})
    return groups


def with_paired_systems(groups: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """A required installation source ("from the manufacturer") also requires its system,
    as its own group, so both show and both are checked."""
    catalog = vehicle_catalog()
    ids = {group_id(group["any_of"]) for group in groups}
    paired = []
    for group in groups:
        if len(group["any_of"]) != 1:
            continue
        source = catalog.field(group["any_of"][0]["key"]).paired_with
        if source is None:
            continue
        system = {"key": catalog.by_source(source).key, "op": "eq", "value": True}
        if group_id([system]) not in ids:
            ids.add(group_id([system]))
            paired.append({"any_of": [system]})
    return paired + groups


def contradicts(groups: list[dict[str, Any]]) -> bool:
    """Two required single-condition groups no car can meet together: a flag both true and
    false, categories whose allowed values leave none, or numeric bounds that cross."""
    by_key: dict[str, list[dict[str, Any]]] = {}
    for group in groups:
        if len(group["any_of"]) == 1:
            condition = group["any_of"][0]
            by_key.setdefault(condition["key"], []).append(condition)
    return any(_conditions_conflict(conditions) for conditions in by_key.values())


def _conditions_conflict(conditions: list[dict[str, Any]]) -> bool:
    values = [c["value"] for c in conditions]
    if all(isinstance(v, bool) for v in values):
        return len(set(values)) > 1
    if all(isinstance(v, int) and not isinstance(v, bool) for v in values):
        equal = {c["value"] for c in conditions if c["op"] == "eq"}
        low = max((c["value"] for c in conditions if c["op"] in ("min", "eq")), default=None)
        high = min((c["value"] for c in conditions if c["op"] in ("max", "eq")), default=None)
        return len(equal) > 1 or (low is not None and high is not None and low > high)
    return _categories_conflict(conditions)


def _categories_conflict(conditions: list[dict[str, Any]]) -> bool:
    """Category conditions as sets: every `eq` narrows the allowed values, every `ne`
    removes some; a conflict leaves no value allowed."""
    allowed: set[str] | None = None
    excluded: set[str] = set()
    for condition in conditions:
        values = _category_values(condition["value"])
        if condition["op"] == "eq":
            allowed = values if allowed is None else allowed & values
        elif condition["op"] == "ne":
            excluded |= values
    return allowed is not None and not (allowed - excluded)


def _category_values(value: Any) -> set[str]:
    items = value if isinstance(value, list) else [value]
    return {" ".join(str(item).split()).upper() for item in items}


def signals_of(raw: Any, dropped: list[DroppedFilter]) -> list[str]:
    signals: list[str] = []
    for item in raw if isinstance(raw, list) else []:
        if item not in SIGNALS:
            dropped.append(DroppedFilter(field="prefer.signals", value=item))
        elif item not in signals:
            signals.append(item)
    return signals


def _ambiguity(raw: Any, dropped: list[DroppedFilter]) -> Ambiguity | None:
    if raw is None:
        return None
    try:
        thousands = raw.get("thousands") is True
        value = raw.get("value")
        amount = None
        if value is not None:
            number = Decimal(str(value)) * (1000 if thousands else 1)
            amount = int(number.to_integral_value())
        unit = raw.get("unit")
        return Ambiguity(
            kind=raw.get("kind"),
            amount=amount,
            unit=unit if unit in ("km", "mi") else None,
            thousands=thousands,
        )
    except (AttributeError, InvalidOperation, ValueError):
        dropped.append(DroppedFilter(field="ambiguity", value=raw))
        return None


def _unsupported(raw: Any, dropped: list[DroppedFilter]) -> list[UnsupportedRequest]:
    requests: list[UnsupportedRequest] = []
    for item in raw if isinstance(raw, list) else []:
        try:
            requests.append(UnsupportedRequest.model_validate(item))
        except ValidationError:
            dropped.append(DroppedFilter(field="unsupported", value=item))
    return requests


def _unique(requests: list[UnsupportedRequest]) -> list[UnsupportedRequest]:
    """One entry per topic; a topic that is required anywhere stays required."""
    by_topic: dict[UnsupportedTopic, bool] = {}
    for request in requests:
        by_topic[request.topic] = by_topic.get(request.topic, False) or request.required
    return [UnsupportedRequest(topic=topic, required=req) for topic, req in by_topic.items()]


def _sort(raw: Any, dropped: list[DroppedFilter]) -> FindSort | None:
    """065P: an explicit order; an unknown one is dropped and the default order kept."""
    if raw is None:
        return None
    try:
        return FindSort(raw)
    except ValueError:
        dropped.append(DroppedFilter(field="sort", value=raw))
        return None


def _list(value: Any) -> list[Any]:
    return value if isinstance(value, list) else []


def interpretation_of_reply(output: dict[str, Any], *, log_values: bool = True) -> Interpretation:
    """`log_values` False keeps the reply's values out of the logs: a watch's reply can
    echo its words (056I)."""
    dropped: list[DroppedFilter] = []
    unsupported = _unsupported(output.get("unsupported"), dropped)
    limits = bound_limits(_list(output.get("bounds")), dropped, unsupported)

    prefer = output.get("prefer") if isinstance(output.get("prefer"), dict) else {}
    required_groups = with_paired_systems(catalog_groups(output.get("catalog"), "catalog", dropped))
    preferred_groups = catalog_groups(prefer.get("catalog"), "prefer.catalog", dropped)
    signals = signals_of(prefer.get("signals"), dropped)
    if len(required_groups) + len(preferred_groups) > MAX_GROUPS:
        # 063C: too many groups to search is asked about, never cut down.
        unsupported.append(UnsupportedRequest(topic=UnsupportedTopic.other, required=True))
        required_groups, preferred_groups = [], []
    if contradicts(required_groups):
        unsupported.append(UnsupportedRequest(topic=UnsupportedTopic.contradiction, required=True))
    if "performance" in signals:
        # 063C, ADR 016: fun to drive is now a disclosed performance preference (048 B066).
        unsupported = [
            request
            for request in unsupported
            if request != UnsupportedRequest(topic="driving_enjoyment", required=False)
        ]
    if any(request.topic == UnsupportedTopic.city for request in unsupported):
        # 065F, ADR 017: a city car ranks small bodies higher and is never asked about.
        unsupported = [r for r in unsupported if r.topic != UnsupportedTopic.city]
        signals = signals if "compact" in signals else [*signals, "compact"]

    constraint_values: dict[str, Any] = {name: output.get(name) for name in CONSTRAINT_FIELDS}
    constraint_values |= {
        name: limit for (part, name), limit in limits.items() if part == "constraints"
    }
    constraint_values["catalog"] = required_groups or None
    constraints = FindConstraints.model_validate(
        valid_fields(FindConstraints, constraint_values, "", dropped, log_values=log_values)
    )
    numeric_filters = {name: limit for (part, name), limit in limits.items() if part == "filters"}

    preference_values = {
        name: value
        for name, value in prefer.items()
        if name not in ("bounds", "catalog", "signals")
    }
    preference_values |= preference_limits(_list(prefer.get("bounds")), dropped)
    preference_values |= {"catalog": preferred_groups or None, "signals": signals or None}
    preferences = FindPreferences.model_validate(
        valid_fields(FindPreferences, preference_values, "prefer.", dropped, log_values=log_values)
    )
    ambiguity = _ambiguity(output.get("ambiguity"), dropped)
    sort = _sort(output.get("sort"), dropped)
    if any(not entry.field.startswith(_SOFT_PARTS) for entry in dropped):
        # 048 S3: a hard condition that could not be read must not silently widen the
        # search, so the visitor is asked to restate it.
        unsupported.append(UnsupportedRequest(topic=UnsupportedTopic.other, required=True))
    return Interpretation(
        numeric_filters=numeric_filters,
        constraints=constraints,
        preferences=preferences,
        unsupported=_unique(unsupported),
        ambiguity=ambiguity,
        dropped=dropped,
        sort=sort,
    )
