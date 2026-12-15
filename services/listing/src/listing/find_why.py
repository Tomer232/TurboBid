"""The "why" line of a find result (spec 015 FB-6), built from the listing's facts.

No model call. The words are the web app's own: its UI catalogue (`find.why`, and the
labels the page shows for fuel, gearbox, body type and badges) and the badge reasons of
the shared catalogue. Prices are formatted by Babel as in the emails (spec 009). The line
is in the request's language, whatever the page's language is.
"""

from __future__ import annotations

from dataclasses import dataclass, field
from typing import TYPE_CHECKING, Any

from babel.numbers import format_decimal
from tb_common.find_catalog import signal_conditions
from tb_common.vehicle_catalog import vehicle_catalog
from tb_common.vehicle_questions import display_value

from listing import find_registry
from listing.badge_rules import GREEN
from listing.catalog_evidence import CatalogEvidence, EvidenceState, clean_text, normalized_name
from listing.disclosure_text import description
from listing.email_text import BABEL_LOCALES, format_price
from listing.find_criteria import field_name
from listing.find_family import FamilyFit
from listing.listing_card import badge_name, reason_text, ui_label
from listing.listing_filters import HYBRID_FUEL_BY_BASE, scored_groups
from listing.models import HYBRID_DRIVE_TECHNOLOGIES, Badge
from listing.presentation_disclosure import SIMULATED_RULE
from listing.registry_body_types import body_type_of
from listing.registry_sources import drive_technology_of
from listing.schemas import FindConstraints, FindFilters, FindPreferences, ReasonOut
from listing.sports_cars import SportsRequest, sporty_model

# The catalog key whose current value ranks and explains the performance signal (063C).
HORSEPOWER = "horsepower"

if TYPE_CHECKING:
    from listing.find_criteria import Search

# The sporty model fact; the web UI catalogue has no entry for it.
SPORTY_MODEL_FACT = {
    SportsRequest.sports: {"en": "Sports model: {car}", "he": "דגם ספורט: {car}"},
    SportsRequest.hot_hatch: {"en": "Hot hatch: {car}", "he": "הוט האץ': {car}"},
}

# Spec 050.2: the facts behind the further constraints; the web catalogue has none of them.
CONSTRAINT_FACTS = {
    "en": {
        "km": "{km} km",
        "horsepower": "{count} hp",
        "battery_electric": "Battery electric",
        "lower_priced": "{price}, in the lower half of these matches",
    },
    "he": {
        "km": "{km} ק״מ",
        "horsepower": "{count} כ״ס",
        "battery_electric": "חשמלית מלאה",
        "lower_priced": "{price}, בחצי הזול של ההתאמות",
    },
}

# FB-6: below this many filter facts, the best badge reason is added.
MIN_FILTER_FACTS = 2


@dataclass(frozen=True)
class ListingFacts:
    car: dict[str, Any]  # the car card snapshot on the listing
    price: int  # current price, or the starting price while there are no bids
    seats: int | None
    badges: list[Badge]  # in the badge order of badge_rules.BADGES
    mileage: int | None = None  # the listed odometer reading, km
    # 063C: the model's catalog evidence for the keys the search names, by key.
    catalog: dict[str, CatalogEvidence] = field(default_factory=dict)
    # 065F: the car earned the affordability point among the cars meeting the request.
    lower_priced: bool = False
    # 065Q: the catalog evidence that makes the car a family car, when family was asked for.
    family: FamilyFit | None = None


def why_line(
    language: str,
    filters: FindFilters,
    facts: ListingFacts,
    sports: SportsRequest | None = None,
    constraints: FindConstraints | None = None,
    preferences: FindPreferences | None = None,
) -> str:
    """For a sports car or hot hatch request, the registry model that makes the car one;
    then the facts that satisfy each filter that was set, in F-1's order, and each further
    constraint; then the catalog facts behind each catalog condition and each preference or
    signal the car meets (063C), the family evidence when family was asked for (065Q), and
    its price when it earned the affordability point (065F); then, with fewer than two
    facts, the reason the listing's first green badge gives first."""
    parts = [] if sports is None else [sporty_model_fact(language, sports, facts.car)]
    parts += filter_facts(language, filters, facts)
    if constraints is not None:
        parts += constraint_facts(language, filters, constraints, facts)
    if preferences is not None and "performance" in (preferences.signals or []):
        parts += performance_facts(language, sports, facts.car, facts.catalog)
    parts += catalog_facts(language, constraints, preferences, facts.catalog)
    if facts.family is not None:
        parts += [fact_text(language, evidence) for evidence in facts.family.reasons]
    if facts.lower_priced:
        price = format_price(language, facts.price)
        parts.append(CONSTRAINT_FACTS[language]["lower_priced"].format(price=price))
    parts = list(dict.fromkeys(parts))
    if len(parts) < MIN_FILTER_FACTS:
        reason = best_badge_reason(language, facts.badges)
        if reason is not None:
            parts.append(reason)
    return ui_label(language, "find.why.separator").join(parts)


def filter_facts(language: str, filters: FindFilters, facts: ListingFacts) -> list[str]:
    def words(key: str) -> str:
        return ui_label(language, key)

    specs = facts.car.get("specs") or {}
    parts: list[str] = []
    if filters.max_price is not None:
        parts.append(format_price(language, facts.price))
    if filters.min_year is not None:
        parts.append(str(facts.car["year"]))
    if filters.body_type:
        parts.append(words(f"enums.body_type.{body_type_of(specs['body_type_he'])}"))
    if filters.fuel:
        fuel = facts.car["fuel"]
        drive = drive_technology_of(specs)
        if drive in HYBRID_DRIVE_TECHNOLOGIES and HYBRID_FUEL_BY_BASE.get(fuel) in filters.fuel:
            parts.append(words(f"enums.drive_technology.{drive}"))
        else:
            parts.append(words(f"enums.fuel.{fuel}"))
    if filters.gearbox is not None:
        parts.append(words(f"enums.gearbox.{specs['gearbox']}"))
    if filters.min_seats is not None:
        parts.append(words("find.why.seats").format(count=facts.seats))
    if filters.max_owners is not None:
        owner_count = facts.car["owner_count"]
        key = "one_owner" if owner_count == 1 else "owners"
        count = format_decimal(owner_count, locale=BABEL_LOCALES[language])
        parts.append(words(f"find.why.{key}").format(count=count))
    if filters.make:
        parts.append(_make_name(language, facts.car))
    if filters.min_seller_level:
        level = filters.min_seller_level
        parts.append(f"רמת גילוי {level} ומעלה" if language == "he" else f"Seller level ≥ {level}")
    if filters.no_red:
        parts.append(words("find.why.no_red"))
    for badge in filters.green or []:
        parts.append(words("find.why.green").format(badge=badge_name(language, badge)))
    return parts


def constraint_facts(
    language: str, filters: FindFilters, constraints: FindConstraints, facts: ListingFacts
) -> list[str]:
    """The listing's own value for each further constraint that names one; a fact the F-1
    filters already showed is not repeated, and an exclusion names nothing to show."""
    words = CONSTRAINT_FACTS[language]
    specs = facts.car.get("specs") or {}
    parts: list[str] = []
    if constraints.brand_origin or constraints.exclude_brand_origin:
        make = facts.car["make_en"]
        origin = find_registry.ORIGIN_BY_MAKE[make.strip().lower()]
        parts.append(f"{find_registry.label(language, 'brand_origin', origin)} ({make})")
    if constraints.exterior_color or constraints.exclude_exterior_color:
        raw = facts.car["colour_he"].strip()
        paint = find_registry.COLOR_BY_PAINT[raw]
        parts.append(f"צבע רשום: {raw}" if language == "he" else f"Registered colour: {paint}")
    if constraints.makes and not filters.make:
        parts.append(_make_name(language, facts.car))
    if constraints.models or constraints.trims:
        names = [
            facts.car.get("commercial_name"),
            facts.car.get("trim") if constraints.trims else None,
        ]
        parts.append(" ".join(name for name in names if name))
    if constraints.min_price is not None and filters.max_price is None:
        parts.append(format_price(language, facts.price))
    if constraints.max_year is not None and filters.min_year is None:
        parts.append(str(facts.car["year"]))
    if constraints.max_seats is not None and filters.min_seats is None:
        parts.append(ui_label(language, "find.why.seats").format(count=facts.seats))
    has_mileage = constraints.min_mileage_km is not None or constraints.max_mileage_km is not None
    if has_mileage and facts.mileage is not None:
        km = format_decimal(facts.mileage, locale=BABEL_LOCALES[language])
        parts.append(words["km"].format(km=km))
    has_power = constraints.min_horsepower is not None or constraints.max_horsepower is not None
    if has_power and specs.get("horsepower") is not None:
        parts.append(words["horsepower"].format(count=specs["horsepower"]))
    if constraints.powertrain:
        drive = drive_technology_of(specs)
        key = f"enums.drive_technology.{drive}" if drive in HYBRID_DRIVE_TECHNOLOGIES else None
        parts.append(ui_label(language, key) if key else words["battery_electric"])
    return parts


def sporty_model_fact(language: str, sports: SportsRequest, car: dict[str, Any]) -> str:
    """The make and commercial name, and the trim when it is what names the sporty version
    ("Volkswagen POLO GTI", "Mazda MX 5")."""
    commercial_name = car.get("commercial_name") or ""
    trim = car.get("trim") or ""
    names = [_make_name(language, car), commercial_name]
    rule = sporty_model(car, sports)
    if rule is not None and rule.version and trim.upper() not in commercial_name.upper():
        names.append(trim)
    name = " ".join(part for part in names if part)
    return SPORTY_MODEL_FACT[sports][language].format(car=name)


def _make_name(language: str, car: dict[str, Any]) -> str:
    """The registry's Hebrew make name, or the English one the make map gives."""
    if language == "en" and car.get("make_en"):
        return car["make_en"]
    return car.get("make_he") or car.get("make_en") or ""


def best_badge_reason(language: str, badges: list[Badge]) -> str | None:
    """The first colour reason of the first green badge that states a fact about the car or
    its evidence. A demo listing's simulated Seller level is not a match fact (065O), so the
    Car badge's reason, or none, is used instead."""
    for badge in badges:
        if badge.colour == GREEN:
            for reason in badge.reasons:
                if reason["level"] == "colour" and reason["rule_id"] != SIMULATED_RULE:
                    if "severity" in reason:
                        return description(language, ReasonOut(**reason))
                    return reason_text(language, reason["rule_id"], reason["params"])
    return None


# ---------- spec 063C: catalog evidence behind conditions and preferences ----------


def catalog_keys(search: Search) -> list[str]:
    """Every dictionary key the search's catalog groups and signals name."""
    groups = [g.model_dump()["any_of"] for g in search.constraints.catalog or []]
    groups += [g.model_dump()["any_of"] for g in search.preferences.catalog or []]
    groups += [signal_conditions(s) for s in search.signals]
    keys = [condition["key"] for group in groups for condition in group]
    if "performance" in search.signals:
        keys.append(HORSEPOWER)
    return list(dict.fromkeys(keys))


def meets(condition: dict[str, Any], evidence: CatalogEvidence | None) -> bool:
    """The Python reading of one condition on known evidence; anything else never meets."""
    if evidence is None or evidence.state is not EvidenceState.known:
        return False
    op, value, known = condition["op"], condition["value"], evidence.value
    if isinstance(known, str) and vehicle_catalog().field(condition["key"]).type == "name":
        names = value if isinstance(value, list) else [value]
        value = [normalized_name(clean_text(name) or "") for name in names]
    if op == "min":
        return known >= value
    if op == "max":
        return known <= value
    matched = known in value if isinstance(value, list) else known == value
    return matched if op == "eq" else not matched


def fact_text(language: str, evidence: CatalogEvidence) -> str:
    """A met condition's own value: a present feature by its name, a missing one as absent,
    and a number or a category with its label."""
    catalog_field = vehicle_catalog().field(evidence.key)
    name = catalog_field.label.text(language).split(" e.g.")[0]
    if evidence.value is True:
        return name
    if evidence.value is False:
        return ("ללא " if language == "he" else "No ") + field_name(catalog_field, language)
    return f"{name}: {display_value(catalog_field, evidence.value, language)}"


def catalog_facts(
    language: str,
    constraints: FindConstraints | None,
    preferences: FindPreferences | None,
    evidence: dict[str, CatalogEvidence],
) -> list[str]:
    """For each required group, the alternative the car meets; for each preference group
    and signal, every alternative that earned it a point, as the ranking counts them.
    Values only as the catalog states them."""
    facts: list[str] = []
    for group in (constraints.catalog if constraints else None) or []:
        alternatives = group.model_dump()["any_of"]
        met = next((a for a in alternatives if meets(a, evidence.get(a["key"]))), None)
        if met is not None:
            facts.append(fact_text(language, evidence[met["key"]]))
    for alternatives in scored_groups(preferences) if preferences else []:
        facts += [
            fact_text(language, evidence[a["key"]])
            for a in alternatives
            if meets(a, evidence.get(a["key"]))
        ]
    return list(dict.fromkeys(facts))


def performance_facts(
    language: str,
    sports: SportsRequest | None,
    car: dict[str, Any],
    evidence: dict[str, CatalogEvidence],
) -> list[str]:
    """The reviewed performance model, unless a sports request already named it, and the
    horsepower the current catalog states, which ranks equal cars and is only a proxy."""
    facts = []
    if sports is None and sporty_model(car, SportsRequest.sports) is not None:
        facts.append(sporty_model_fact(language, SportsRequest.sports, car))
    power = evidence.get(HORSEPOWER)
    if power is not None and power.state is EvidenceState.known:
        facts.append(CONSTRAINT_FACTS[language]["horsepower"].format(count=power.value))
    return facts
