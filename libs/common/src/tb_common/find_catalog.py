"""Catalog conditions in a find request (spec 063C, ADR 016), shared by both services.

A find request may carry catalog groups beside the typed filters. A group is 1 to 8
alternatives, any one of which satisfies it; required groups are all required, and a
request holds at most 16 groups. Each alternative names one allowlisted dictionary key, an
operation its policy allows and a typed value. agent-service builds them from the model's
reply and listing-service checks them again before any SQL is written, with this module.

Keys the typed filters already own (year, price, body type, seats, horsepower, gearbox,
fuel, drive technology, make, model and trim) stay out of the allowlist, so a condition has
one representation only. Soft signals name the reviewed evidence of 063C's table and 065F's
small car and lower price; they rank cars and never decide eligibility.
"""

from __future__ import annotations

from collections.abc import Iterable, Mapping
from functools import cache
from typing import Any, Literal

from tb_common.vehicle_catalog import (
    FILTER_OPERATIONS,
    CatalogError,
    CatalogField,
    vehicle_catalog,
)

MAX_GROUPS = 16
MAX_ALTERNATIVES = 8
Signal = Literal[
    "family_access",
    "larger_body",
    "performance",
    "parking",
    "night",
    "highway",
    "compact",
    "affordability",
]
SIGNALS: tuple[str, ...] = (
    "family_access",
    "larger_body",
    "performance",
    "parking",
    "night",
    "highway",
    "compact",
    "affordability",
)
# Signals scored outside SQL: performance by the reviewed sports rules, affordability by
# the current prices of the cars that meet every requirement (065F).
COMPUTED_SIGNALS = frozenset({"performance", "affordability"})
# Represented by a typed filter or constraint, or not searchable yet (engine size, 048 B020).
TYPED_KEYS = frozenset(
    {
        "year",
        "horsepower",
        "seats",
        "body_type",
        "gearbox",
        "drive_technology",
        "engine_cc",
        "catalog.delek_nm",
        "catalog.kinuy_mishari",
        "catalog.ramat_gimur",
        "catalog.tozeret_nm",
        "catalog.tozar",
    }
)


@cache
def find_keys() -> frozenset[str]:
    """The dictionary keys a find request may name in a catalog group."""
    return frozenset(
        field.key
        for field in vehicle_catalog().fields
        if field.filterable and field.key not in TYPED_KEYS
    )


def find_field(key: Any) -> CatalogField:
    """The allowlisted field for a key; anything else fails closed."""
    if not isinstance(key, str) or key not in find_keys():
        raise CatalogError("unknown_key", "not a find catalog key")
    return vehicle_catalog().field(key)


def _check_value(field: CatalogField, op: str, value: Any) -> None:
    values = value if isinstance(value, list) else [value]
    if isinstance(value, list) and (field.policy != "T" or not 1 <= len(value) <= 8):
        raise CatalogError("type_mismatch", f"{field.key} takes one value")
    for item in values:
        kind = field.domain.kind
        if field.policy == "B" and (kind != "flag" or not isinstance(item, bool)):
            raise CatalogError("type_mismatch", f"{field.key} takes true or false")
        if kind == "integer":
            if isinstance(item, bool) or not isinstance(item, int):
                raise CatalogError("type_mismatch", f"{field.key} takes a whole number")
            if not field.domain.min <= item <= field.domain.max:
                raise CatalogError("out_of_domain", f"{field.key} is out of range")
        if kind == "enum" and item not in (field.domain.values or []):
            raise CatalogError("out_of_domain", f"{field.key} has no such value")
        if kind == "registry_name":
            if not isinstance(item, str) or not item.strip():
                raise CatalogError("type_mismatch", f"{field.key} takes a registry name")
            if len(item) > (field.domain.max_length or 0):
                raise CatalogError("out_of_domain", f"{field.key} name is too long")


def check_condition(key: Any, op: Any, value: Any) -> CatalogField:
    """One alternative: an allowlisted key, an operation its policy allows, a typed value.
    Returns the field; raises `CatalogError` with a stable code otherwise."""
    field = find_field(key)
    if op not in field.operations or op not in FILTER_OPERATIONS[field.policy]:
        raise CatalogError("operation_not_allowed", f"{field.key} does not allow {op}")
    _check_value(field, op, value)
    return field


def condition_id(key: str, op: str, value: Any) -> str:
    """A stable text for one alternative, independent of any language."""
    if isinstance(value, bool):
        text = "true" if value else "false"
    elif isinstance(value, list):
        text = ",".join(sorted(str(item) for item in value))
    else:
        text = str(value)
    return f"{key}.{op}.{text}"


def group_id(alternatives: Iterable[Mapping[str, Any]]) -> str:
    """A group's stable identity: its alternatives in a fixed order, so the same group
    written in another order or language has the same key."""
    ids = sorted(condition_id(a["key"], a["op"], a["value"]) for a in alternatives)
    return "|".join(ids)


def signal_conditions(signal: str) -> list[dict[str, Any]]:
    """The dictionary conditions a signal scores, any one of which earns its point. The
    computed signals have none: performance uses the reviewed sports model rules and
    affordability the matching cars' current prices."""
    for entry in vehicle_catalog().signals:
        if entry.id == signal:
            return [condition.model_dump() for condition in entry.any_of]
    raise CatalogError("unknown_signal", "not a find signal")
