"""The "why" line of a find result (spec 015 FB-6), built from the listing's facts.

No model call. The words are the web app's own: its UI catalogue (`find.why`, and the
labels the page shows for fuel, gearbox, body type and badges) and the badge reasons of
the shared catalogue. Prices are formatted by Babel as in the emails (spec 009). The line
is in the request's language, whatever the page's language is.
"""

from __future__ import annotations

import json
from dataclasses import dataclass
from functools import cache
from typing import Any

from listing.badge_rules import GREEN
from listing.email_text import format_price
from listing.listing_card import MESSAGES_DIR, label
from listing.models import Badge
from listing.registry_body_types import body_type_of
from listing.schemas import FindFilters

# FB-6: below this many filter facts, the best badge reason is added.
MIN_FILTER_FACTS = 2


@cache
def ui_catalogue(locale: str) -> dict[str, Any]:
    return json.loads((MESSAGES_DIR / "ui" / f"{locale}.json").read_text(encoding="utf-8"))


def ui_label(locale: str, key: str) -> str:
    """A UI catalogue entry by its dotted key, for example `enums.gearbox.automatic`."""
    entry: Any = ui_catalogue(locale)
    for part in key.split("."):
        entry = entry[part]
    return entry


@dataclass(frozen=True)
class ListingFacts:
    car: dict[str, Any]  # the car card snapshot on the listing
    price: int  # current price, or the starting price while there are no bids
    seats: int | None
    badges: list[Badge]  # in the badge order of badge_rules.BADGES


def why_line(language: str, filters: FindFilters, facts: ListingFacts) -> str:
    """The facts that satisfy each filter that was set, in F-1's order; then, with fewer
    than two of them, the reason the listing's first green badge gives first."""
    parts = filter_facts(language, filters, facts)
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
        parts.append(words(f"enums.fuel.{facts.car['fuel']}"))
    if filters.gearbox is not None:
        parts.append(words(f"enums.gearbox.{specs['gearbox']}"))
    if filters.min_seats is not None:
        parts.append(words("find.why.seats").format(count=facts.seats))
    if filters.make:
        parts.append(_make_name(language, facts.car))
    if filters.no_red:
        parts.append(words("find.why.no_red"))
    for badge in filters.green or []:
        parts.append(words("find.why.green").format(badge=words(f"badges.{badge}")))
    return parts


def _make_name(language: str, car: dict[str, Any]) -> str:
    """The registry's Hebrew make name, or the English one the make map gives."""
    if language == "en" and car.get("make_en"):
        return car["make_en"]
    return car.get("make_he") or car.get("make_en") or ""


def best_badge_reason(language: str, badges: list[Badge]) -> str | None:
    for badge in badges:
        if badge.colour == GREEN and badge.reasons:
            return label(language, f"badge_rules.{badge.reasons[0]['rule_id']}")
    return None
