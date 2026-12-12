"""The "why" line of a find result (spec 015 FB-6), built from the listing's facts.

No model call. The words are the web app's own: its UI catalogue (`find.why`, and the
labels the page shows for fuel, gearbox, body type and badges) and the badge reasons of
the shared catalogue. Prices are formatted by Babel as in the emails (spec 009). The line
is in the request's language, whatever the page's language is.
"""

from __future__ import annotations

from dataclasses import dataclass
from typing import Any

from babel.numbers import format_decimal

from listing.badge_rules import GREEN
from listing.email_text import BABEL_LOCALES, format_price
from listing.listing_card import badge_name, reason_text, ui_label
from listing.listing_filters import HYBRID_FUEL_BY_BASE
from listing.models import HYBRID_DRIVE_TECHNOLOGIES, Badge
from listing.registry_body_types import body_type_of
from listing.registry_sources import drive_technology_of
from listing.schemas import FindFilters
from listing.sports_cars import SportsRequest, sporty_model

# The sporty model fact; the web UI catalogue has no entry for it.
SPORTY_MODEL_FACT = {
    SportsRequest.sports: {"en": "Sports model: {car}", "he": "דגם ספורט: {car}"},
    SportsRequest.hot_hatch: {"en": "Hot hatch: {car}", "he": "הוט האץ': {car}"},
}

# FB-6: below this many filter facts, the best badge reason is added.
MIN_FILTER_FACTS = 2


@dataclass(frozen=True)
class ListingFacts:
    car: dict[str, Any]  # the car card snapshot on the listing
    price: int  # current price, or the starting price while there are no bids
    seats: int | None
    badges: list[Badge]  # in the badge order of badge_rules.BADGES


def why_line(
    language: str,
    filters: FindFilters,
    facts: ListingFacts,
    sports: SportsRequest | None = None,
) -> str:
    """For a sports car or hot hatch request, the registry model that makes the car one;
    then the facts that satisfy each filter that was set, in F-1's order; then, with fewer
    than two facts, the reason the listing's first green badge gives first."""
    parts = [] if sports is None else [sporty_model_fact(language, sports, facts.car)]
    parts += filter_facts(language, filters, facts)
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
    if filters.no_red:
        parts.append(words("find.why.no_red"))
    for badge in filters.green or []:
        parts.append(words("find.why.green").format(badge=badge_name(language, badge)))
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
    for badge in badges:
        if badge.colour == GREEN:
            for reason in badge.reasons:
                if reason["level"] == "colour":
                    return reason_text(language, reason["rule_id"], reason["params"])
    return None
