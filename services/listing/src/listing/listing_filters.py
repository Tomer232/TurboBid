"""The F-1 filters as SQL conditions on listings (spec 015 F-1, F-3), and find's further
hard conditions and preferences (spec 050.2, 048 S3, S4).

One set of conditions for the public list route and for find, so `search_listings` (spec
012) and "find me a car" can never disagree about what a filter means. A preference is the
same condition, counted instead of required. SQL's unknown (null) never passes a `WHERE`, so
a car whose record lacks the value fails both a requirement and an exclusion.
"""

from __future__ import annotations

from typing import Any

from sqlalchemy import (
    ColumnElement,
    Integer,
    ScalarSelect,
    and_,
    case,
    cast,
    exists,
    func,
    literal,
    or_,
    select,
)
from tb_common.find_catalog import COMPUTED_SIGNALS, SIGNALS, condition_id, signal_conditions

from listing.badge_rules import GREEN, RED
from listing.catalog_evidence import CatalogSnapshot, catalog_predicate
from listing.find_registry import COLOR_BY_PAINT, ORIGIN_BY_MAKE
from listing.models import (
    HYBRID_DRIVE_TECHNOLOGIES,
    Badge,
    BodyType,
    Fuel,
    Listing,
    ModelSpec,
    Publication,
)
from listing.registry_body_types import BODY_TYPE_FROM_HE, merkav_values
from listing.registry_sources import DRIVE_TECHNOLOGY_FROM_HE
from listing.schemas import FindConstraints, FindFilters, FindPreferences
from listing.sports_cars import compact

_MERKAV = Listing.car[("specs", "body_type_he")].astext
_SEATS = ModelSpec.extra["mispar_moshavim"].astext
_fuel = Listing.car["fuel"].astext
_COMMERCIAL_NAME = Listing.car["commercial_name"].astext
_TRIM = Listing.car["trim"].astext
_HORSEPOWER = Listing.car[("specs", "horsepower")].astext
# L-10.b: the current price, or the starting price while there are no bids.
current_price = func.coalesce(Listing.current_price, Listing.starting_price)
HYBRID_FUEL_BY_BASE = {Fuel.petrol: Fuel.hybrid_petrol, Fuel.diesel: Fuel.hybrid_diesel}


def drive_technology_code() -> ColumnElement[str]:
    original = Listing.car[("specs", "drive_technology_he")].astext
    from_registry = case(
        {raw: drive.value for raw, drive in DRIVE_TECHNOLOGY_FROM_HE.items() if drive is not None},
        value=original,
    )
    return func.coalesce(Listing.car[("specs", "drive_technology")].astext, from_registry)


def _is_hybrid_drive() -> ColumnElement[bool]:
    return func.coalesce(drive_technology_code().in_(HYBRID_DRIVE_TECHNOLOGIES), False)


def _fuel_in(fuels: list[Fuel]) -> ColumnElement[bool]:
    """Spec 050.2 (048 decision table): electric is battery electric only, so a record that
    also names a hybrid or plug-in drive is left out even if its fuel says electric."""
    others = [value.value for value in fuels if value is not Fuel.electric]
    matches = [_fuel.in_(others)] if others else []
    if Fuel.electric in fuels:
        matches.append(and_(_fuel == Fuel.electric.value, ~_is_hybrid_drive()))
    hybrid_bases = [base.value for base, hybrid in HYBRID_FUEL_BY_BASE.items() if hybrid in fuels]
    if hybrid_bases:
        matches.append(
            and_(_fuel.in_(hybrid_bases), drive_technology_code().in_(HYBRID_DRIVE_TECHNOLOGIES))
        )
    return or_(*matches)


def _fuel_not_in(fuels: list[Fuel]) -> ColumnElement[bool]:
    """No engine of an excluded fuel: excluding diesel excludes diesel hybrids too (048
    B042), excluding hybrids excludes a petrol car with a hybrid drive, and excluding
    electric excludes every electric record, a conflicting plug-in one included. The fuel
    must be known."""
    excluded = set(fuels) | {HYBRID_FUEL_BY_BASE[f] for f in fuels if f in HYBRID_FUEL_BY_BASE}
    named = [_fuel.in_([fuel.value for fuel in excluded])]
    hybrid_bases = [
        base.value for base, hybrid in HYBRID_FUEL_BY_BASE.items() if hybrid in excluded
    ]
    if hybrid_bases:
        named.append(and_(_fuel.in_(hybrid_bases), _is_hybrid_drive()))
    return and_(_fuel.is_not(None), ~func.coalesce(or_(*named), False))


def _escape_like(value: str) -> str:
    return value.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")


def contains(column, value: str) -> ColumnElement[bool]:
    """Case-insensitive substring match; LIKE wildcards in `value` are matched literally."""
    return column.ilike(f"%{_escape_like(value)}%", escape="\\")


def make_matches(make: str) -> ColumnElement[bool]:
    """I-8.a: the snapshot's Hebrew or English make name."""
    return or_(contains(Listing.car_make, make), contains(Listing.car["make_en"].astext, make))


def _make_not_in(makes: list[str]) -> ColumnElement[bool]:
    """A known make that is none of these; a missing English name does not make it unknown."""
    hebrew = func.coalesce(Listing.car_make, "")
    english = func.coalesce(Listing.car["make_en"].astext, "")
    named = or_(*(or_(contains(hebrew, m), contains(english, m)) for m in makes))
    return and_(Listing.car_make.is_not(None), ~named)


def _compacted(column: ColumnElement[str]) -> ColumnElement[str]:
    """As `sports_cars.compact`: upper case, letters and digits only."""
    return func.upper(func.regexp_replace(column, "[^0-9A-Za-z]", "", "g"))


def _model_is(name: str) -> ColumnElement[bool]:
    """The commercial name starts with the model and no digit follows, as the sports rules
    read it: "3" takes "MAZDA 3"'s "3" and not "30", "208" does not take "2008"."""
    return _compacted(_COMMERCIAL_NAME).regexp_match(f"^{compact(name)}([^0-9]|$)")


def _names_version(name: str) -> ColumnElement[bool]:
    """A trim or version name in the trim or after the model: "GTI", "N LINE", "S LINE"."""
    words = compact(name)
    return or_(
        _compacted(func.coalesce(_TRIM, "")).contains(words),
        _compacted(_COMMERCIAL_NAME).regexp_match(f".{words}"),
    )


def _whole_number(column: ColumnElement[str]) -> ColumnElement[int]:
    return case((column.regexp_match("^[0-9]+$"), cast(column, Integer)))


def seat_count() -> ScalarSelect[int]:
    """The listing's seat count from the model spec sheet, which keeps it among its other
    columns; null when the car has no spec row or the value is not a whole number. Zero is
    unknown too (docs/data notes)."""
    seats = case((_SEATS.regexp_match("^[1-9][0-9]*$"), cast(_SEATS, Integer)))
    return (
        select(seats)
        .where(
            ModelSpec.make_code == Listing.car["make_code"].astext,
            ModelSpec.model_code == Listing.car["model_code"].astext,
            ModelSpec.year == Listing.car_year,
            ModelSpec.model_type == func.coalesce(Listing.car["model_type"].astext, ""),
        )
        .scalar_subquery()
    )


def _body_type_in(body_types: list[BodyType]) -> ColumnElement[bool]:
    """F-2: `other` is any registry value the map does not know; a blank one is none."""
    matches = [_MERKAV.in_(merkav_values(body_types))]
    if BodyType.other in body_types:
        matches.append(and_(_MERKAV.is_not(None), _MERKAV.not_in(list(BODY_TYPE_FROM_HE))))
    return or_(*matches)


def _has_badge(*conditions: ColumnElement[bool]) -> ColumnElement[bool]:
    return exists().where(Badge.listing_id == Listing.id, *conditions)


def badge_matches(name: str, colour: str, published: bool) -> ColumnElement[bool]:
    legacy = _has_badge(Badge.badge == name, Badge.colour == colour)
    if not published:
        return legacy
    index = 0 if name == "seller" else 1
    return case(
        (Publication.listing_id.is_(None), legacy),
        else_=Publication.badges[index]["colour"].astext == colour,
    )


def filter_conditions(filters: FindFilters, published: bool = False) -> list[ColumnElement[bool]]:
    """F-1: one condition per filter that is set; a list means "any of"."""
    conditions: list[ColumnElement[bool]] = []
    if filters.max_price is not None:
        conditions.append(current_price <= filters.max_price)
    if filters.min_year is not None:
        conditions.append(Listing.car_year >= filters.min_year)
    if filters.body_type:
        conditions.append(_body_type_in(filters.body_type))
    if filters.fuel:
        conditions.append(_fuel_in(filters.fuel))
    if filters.gearbox is not None:
        conditions.append(Listing.car[("specs", "gearbox")].astext == filters.gearbox.value)
    if filters.min_seats is not None:
        # A listing with no known seat count compares as null, so it never matches.
        conditions.append(seat_count() >= filters.min_seats)
    if filters.max_owners is not None:
        # Zero means the registry had no ownership rows.
        conditions.append(Listing.car["owner_count"].as_integer().between(1, filters.max_owners))
    if filters.make:
        conditions.append(make_matches(filters.make))
    if filters.min_seller_level:
        conditions.append(
            Publication.badges[0]["seller_level"].as_integer() >= filters.min_seller_level
            if published
            else literal(False)
        )
    if filters.no_red:
        conditions.extend(~badge_matches(name, RED, published) for name in ("car", "seller"))
    for badge in filters.green or []:
        conditions.append(badge_matches(badge, GREEN, published))
    return conditions


def _owner_count() -> ColumnElement[int]:
    """Zero means the registry had no ownership rows: unknown, never a match."""
    count = Listing.car["owner_count"].as_integer()
    return case((count >= 1, count))


def _powertrain_in(powertrains: list[str]) -> ColumnElement[bool]:
    """A hybrid subtype needs the registry's drive technology; fuel alone leaves it unknown."""
    matches = []
    if "battery_electric" in powertrains:
        matches.append(and_(_fuel == Fuel.electric.value, ~_is_hybrid_drive()))
    drives = [p for p in powertrains if p in ("hybrid", "plug_in_hybrid")]
    if drives:
        matches.append(drive_technology_code().in_(drives))
    return or_(*matches)


def _registry_value(column: ColumnElement[str], values: dict[str, str]) -> ColumnElement[str]:
    # An unrecognised snapshot yields SQL NULL, so even an exclusion requires evidence.
    return case(
        values,
        value=func.lower(func.trim(column)),
    )


def constraint_conditions(constraints: FindConstraints) -> list[ColumnElement[bool]]:
    """Spec 050.2: one condition per hard constraint that is set, before any limit. The
    sports categories are checked in Python by `sports_cars`, the one rule definition."""
    conditions: list[ColumnElement[bool]] = []
    if constraints.brand_origin or constraints.exclude_brand_origin:
        origin = _registry_value(Listing.car["make_en"].astext, ORIGIN_BY_MAKE)
        if constraints.brand_origin:
            conditions.append(origin.in_(constraints.brand_origin))
        if constraints.exclude_brand_origin:
            conditions.append(origin.not_in(constraints.exclude_brand_origin))
    if constraints.exterior_color or constraints.exclude_exterior_color:
        paint = _registry_value(Listing.car["colour_he"].astext, COLOR_BY_PAINT)
        if constraints.exterior_color:
            conditions.append(paint.in_(constraints.exterior_color))
        if constraints.exclude_exterior_color:
            conditions.append(paint.not_in(constraints.exclude_exterior_color))
    if constraints.min_price is not None:
        conditions.append(current_price >= constraints.min_price)
    if constraints.min_mileage_km is not None:
        conditions.append(Listing.mileage >= constraints.min_mileage_km)
    if constraints.max_mileage_km is not None:
        conditions.append(Listing.mileage <= constraints.max_mileage_km)
    if constraints.max_year is not None:
        conditions.append(Listing.car_year <= constraints.max_year)
    if constraints.max_seats is not None:
        conditions.append(seat_count() <= constraints.max_seats)
    if constraints.min_owners is not None:
        conditions.append(_owner_count() >= constraints.min_owners)
    if constraints.min_horsepower is not None:
        conditions.append(_whole_number(_HORSEPOWER) >= constraints.min_horsepower)
    if constraints.max_horsepower is not None:
        conditions.append(_whole_number(_HORSEPOWER) <= constraints.max_horsepower)
    if constraints.makes:
        conditions.append(or_(*(make_matches(make) for make in constraints.makes)))
    if constraints.exclude_makes:
        conditions.append(_make_not_in(constraints.exclude_makes))
    if constraints.models:
        conditions.append(or_(*(_model_is(model) for model in constraints.models)))
    if constraints.exclude_models:
        named = or_(*(or_(_model_is(n), _names_version(n)) for n in constraints.exclude_models))
        conditions.append(and_(_COMMERCIAL_NAME.is_not(None), _TRIM.is_not(None), ~named))
    if constraints.trims:
        conditions.append(or_(*(_names_version(trim) for trim in constraints.trims)))
    if constraints.exclude_fuel:
        conditions.append(_fuel_not_in(constraints.exclude_fuel))
    if constraints.exclude_body_type:
        body_type = _body_type_in(constraints.exclude_body_type)
        conditions.append(and_(_MERKAV.is_not(None), _MERKAV != "", ~body_type))
    if constraints.powertrain:
        conditions.append(_powertrain_in(constraints.powertrain))
    return conditions


# ---------- spec 063C: catalog groups and signals ----------

type Alternatives = list[dict[str, Any]]


def any_of_condition(alternatives: Alternatives, snapshot: CatalogSnapshot) -> ColumnElement[bool]:
    """True when the car's known catalog evidence meets one alternative. Unknown evidence is
    SQL NULL, so it never meets a requirement, an exclusion or a preference."""
    return or_(*(catalog_predicate(a["key"], a["op"], a["value"], snapshot) for a in alternatives))


def catalog_conditions(
    constraints: FindConstraints, snapshot: CatalogSnapshot | None
) -> list[ColumnElement[bool]]:
    """Each required group as one condition, applied with the others before any limit."""
    groups = constraints.catalog or []
    if groups and snapshot is None:
        raise ValueError("catalog groups need a catalog snapshot")
    return [any_of_condition(group.model_dump()["any_of"], snapshot) for group in groups]


def scored_groups(preferences: FindPreferences) -> list[Alternatives]:
    """The alternatives that can earn each preference group or signal its point: explicit
    groups first, then signals in the dictionary's order. An alternative an earlier group
    already lists is left out of later ones, so one piece of evidence earns one point: a
    reverse camera meets "prefer a camera" and not also parking, which reverse braking
    alone can still earn. The computed signals are scored in Python (`find`)."""
    groups = [g.model_dump()["any_of"] for g in preferences.catalog or []]
    requested = set(preferences.signals or [])
    groups += [
        signal_conditions(s) for s in SIGNALS if s in requested and s not in COMPUTED_SIGNALS
    ]
    counted: set[str] = set()
    scored = []
    for alternatives in groups:
        fresh = [a for a in alternatives if _alternative_id(a) not in counted]
        counted.update(_alternative_id(a) for a in alternatives)
        if fresh:
            scored.append(fresh)
    return scored


def _alternative_id(alternative: dict[str, Any]) -> str:
    return condition_id(alternative["key"], alternative["op"], alternative["value"])


def preference_conditions(
    preferences: FindPreferences, published: bool = False
) -> list[ColumnElement[bool]]:
    """Spec 050.2, 048 S4: each preference as the condition it would be if required. A car
    gains a point for each one its record proves; an unknown value earns nothing."""
    as_filters = FindFilters(
        max_price=preferences.max_price,
        max_owners=preferences.max_owners,
        min_year=preferences.min_year,
        fuel=preferences.fuel,
        body_type=preferences.body_type,
        gearbox=preferences.gearbox,
        make=preferences.make,
    )
    as_constraints = FindConstraints(
        brand_origin=preferences.brand_origin,
        exclude_brand_origin=preferences.exclude_brand_origin,
        exterior_color=preferences.exterior_color,
        exclude_exterior_color=preferences.exclude_exterior_color,
        max_mileage_km=preferences.max_mileage_km,
        exclude_fuel=preferences.exclude_fuel,
        powertrain=preferences.powertrain,
    )
    conditions = filter_conditions(as_filters) + constraint_conditions(as_constraints)
    if preferences.green:
        conditions.append(and_(*(badge_matches(b, GREEN, published) for b in preferences.green)))
    return conditions


def preference_count(preferences: FindPreferences) -> int:
    """The points a car meeting every preference earns: each condition and scored group,
    and each computed signal (065F: tells a partial match from a full one)."""
    computed = set(preferences.signals or []) & COMPUTED_SIGNALS
    return len(preference_conditions(preferences)) + len(scored_groups(preferences)) + len(computed)


def preference_score(
    preferences: FindPreferences,
    published: bool = False,
    snapshot: CatalogSnapshot | None = None,
) -> ColumnElement[int]:
    conditions = preference_conditions(preferences, published)
    if snapshot is not None:
        conditions += [
            any_of_condition(alternatives, snapshot) for alternatives in scored_groups(preferences)
        ]
    if not conditions:
        return literal(0)
    return sum((case((condition, 1), else_=0) for condition in conditions), literal(0))
