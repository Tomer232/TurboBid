"""What a find request asks for, as removable conditions in the request's language (spec
050.2, 048 S6, S7).

A `Search` holds every condition of one request. Each condition has a stable key and a label,
and the labels joined make a full request again ("SUV, up to ₪80,000, automatic"). That is
how a clarification choice or an alternative carries every other condition with it: its
text is the labels of the conditions it keeps, which agent-service reads like any request.
"""

from __future__ import annotations

from collections.abc import Callable
from dataclasses import dataclass, field, replace
from typing import Any

from babel.numbers import format_decimal

from listing import find_registry
from listing.email_text import BABEL_LOCALES, format_price
from listing.listing_card import badge_name, ui_label
from listing.schemas import FindConstraints, FindCriterion, FindFilters, FindPreferences
from listing.sports_cars import SportsRequest

MAX_TEXT_LENGTH = 500  # FindIn's limit: a longer revised request could not be sent back

WORDS: dict[str, dict[str, str]] = {
    "en": {
        "max_price": "up to {price}",
        "min_price": "at least {price}",
        "min_year": "from {year}",
        "max_year": "up to model year {year}",
        "min_seats": "at least {count} seats",
        "max_seats": "at most {count} seats",
        "first_hand": "first hand",
        "max_owners": "up to {count} owners",
        "min_owners": "at least {count} owners",
        "min_seller_level": "Seller level {level} or higher",
        "no_red": "no red checks",
        "green": "green {badges}",
        "min_mileage_km": "at least {km} km on the odometer",
        "max_mileage_km": "up to {km} km on the odometer",
        "min_horsepower": "at least {count} hp",
        "max_horsepower": "up to {count} hp",
        "models": "model {items}",
        "trims": "trim {items}",
        "excluding": "excluding {items}",
        "sports": "sports car",
        "hot_hatch": "hot hatch",
        "exclude_sports": "no sports cars",
        "preferably": "preferably {condition}",
        "or": " or ",
        "list": ", ",
    },
    "he": {
        "max_price": "עד {price}",
        "min_price": "לפחות {price}",
        "min_year": "משנת {year}",
        "max_year": "עד שנת {year}",
        "min_seats": "לפחות {count} מושבים",
        "max_seats": "עד {count} מושבים",
        "first_hand": "יד ראשונה",
        "max_owners": "עד יד {count}",
        "min_owners": "לפחות יד {count}",
        "min_seller_level": "רמת גילוי {level} ומעלה",
        "no_red": "בלי בדיקה אדומה",
        "green": "ירוק: {badges}",
        "min_mileage_km": "לפחות {km} ק״מ במד המרחק",
        "max_mileage_km": "עד {km} ק״מ במד המרחק",
        "min_horsepower": "לפחות {count} כ״ס",
        "max_horsepower": "עד {count} כ״ס",
        "models": "דגם {items}",
        "trims": "רמת גימור {items}",
        "excluding": "בלי {items}",
        "sports": "רכב ספורט",
        "hot_hatch": "הוט האץ׳",
        "exclude_sports": "בלי רכבי ספורט",
        "preferably": "עדיף {condition}",
        "or": " או ",
        "list": ", ",
    },
}
# The UI catalogue's fuel labels carry commas ("Hybrid, petrol"), which would split a
# composed request, so fuels and drive subtypes have their own words.
FUEL_WORDS = {
    "en": {
        "petrol": "petrol",
        "diesel": "diesel",
        "electric": "electric",
        "hybrid_petrol": "petrol hybrid",
        "hybrid_diesel": "diesel hybrid",
        "lpg": "LPG",
    },
    "he": {
        "petrol": "בנזין",
        "diesel": "דיזל",
        "electric": "חשמלית",
        "hybrid_petrol": "היברידית בנזין",
        "hybrid_diesel": "היברידית דיזל",
        "lpg": "גפ״מ",
    },
}
POWERTRAIN_WORDS = {
    "en": {
        "battery_electric": "battery electric",
        "hybrid": "hybrid without plug-in",
        "plug_in_hybrid": "plug-in hybrid",
    },
    "he": {
        "battery_electric": "חשמלית מלאה",
        "hybrid": "היברידית לא נטענת",
        "plug_in_hybrid": "היברידית נטענת",
    },
}


@dataclass(frozen=True)
class Criterion:
    key: str
    label: str


@dataclass(frozen=True)
class Search:
    """Every condition of one request. `sports` comes from the visitor's own words or the
    filter model's `category`; both name the same reviewed rules."""

    filters: FindFilters
    constraints: FindConstraints = field(default_factory=FindConstraints)
    preferences: FindPreferences = field(default_factory=FindPreferences)
    sports: SportsRequest | None = None

    def without(self, key: str) -> Search:
        """The same search with one condition removed."""
        if key == "category":
            return replace(self, sports=None)
        if key.startswith("prefer."):
            name = key.removeprefix("prefer.")
            return replace(self, preferences=self.preferences.model_copy(update={name: None}))
        if key in FindFilters.model_fields:
            return replace(self, filters=self.filters.model_copy(update={key: None}))
        return replace(self, constraints=self.constraints.model_copy(update={key: None}))


def _number(language: str, value: int) -> str:
    return format_decimal(value, locale=BABEL_LOCALES[language])


def _words(language: str, key: str, **values: Any) -> str:
    return WORDS[language][key].format(**values)


def _any_of(language: str, items: list[str]) -> str:
    return WORDS[language]["or"].join(items)


def _all_of(language: str, items: list[str]) -> str:
    return WORDS[language]["list"].join(items)


def _fuels(language: str, fuels: list[Any]) -> list[str]:
    return [FUEL_WORDS[language][str(fuel)] for fuel in fuels]


def _body_types(language: str, body_types: list[Any]) -> list[str]:
    return [ui_label(language, f"enums.body_type.{body_type}") for body_type in body_types]


def _owners(language: str, count: int) -> str:
    if count == 1:
        return _words(language, "first_hand")
    return _words(language, "max_owners", count=_number(language, count))


def value_label(language: str, name: str, value: Any) -> str:
    """One condition's label, the same for a requirement and for a preference."""
    dimension = name.removeprefix("exclude_")
    if dimension in {"brand_origin", "exterior_color"}:
        items = [find_registry.label(language, dimension, item) for item in value]
        if name.startswith("exclude_"):
            return _all_of(language, [_words(language, "excluding", items=item) for item in items])
        return _any_of(language, items)
    labels: dict[str, Callable[[], str]] = {
        "max_price": lambda: _words(language, "max_price", price=format_price(language, value)),
        "min_price": lambda: _words(language, "min_price", price=format_price(language, value)),
        "min_year": lambda: _words(language, "min_year", year=value),
        "max_year": lambda: _words(language, "max_year", year=value),
        "body_type": lambda: _any_of(language, _body_types(language, value)),
        "fuel": lambda: _any_of(language, _fuels(language, value)),
        "gearbox": lambda: ui_label(language, f"enums.gearbox.{value}"),
        "min_seats": lambda: _words(language, "min_seats", count=value),
        "max_seats": lambda: _words(language, "max_seats", count=value),
        "max_owners": lambda: _owners(language, value),
        "min_owners": lambda: _words(language, "min_owners", count=value),
        "make": lambda: value,
        "makes": lambda: _any_of(language, value),
        "min_seller_level": lambda: _words(language, "min_seller_level", level=value),
        "no_red": lambda: _words(language, "no_red"),
        "green": lambda: _words(
            language,
            "green",
            badges=_all_of(language, [badge_name(language, badge) for badge in value]),
        ),
        "min_mileage_km": lambda: _words(language, "min_mileage_km", km=_number(language, value)),
        "max_mileage_km": lambda: _words(language, "max_mileage_km", km=_number(language, value)),
        "min_horsepower": lambda: _words(language, "min_horsepower", count=value),
        "max_horsepower": lambda: _words(language, "max_horsepower", count=value),
        "models": lambda: _words(language, "models", items=_any_of(language, value)),
        "trims": lambda: _words(language, "trims", items=_any_of(language, value)),
        "exclude_makes": lambda: _words(language, "excluding", items=_all_of(language, value)),
        "exclude_models": lambda: _words(language, "excluding", items=_all_of(language, value)),
        "exclude_fuel": lambda: _words(
            language, "excluding", items=_all_of(language, _fuels(language, value))
        ),
        "exclude_body_type": lambda: _words(
            language, "excluding", items=_all_of(language, _body_types(language, value))
        ),
        "powertrain": lambda: _any_of(
            language, [POWERTRAIN_WORDS[language][str(p)] for p in value]
        ),
        "category": lambda: _words(language, str(value)),
        "exclude_category": lambda: _words(language, "exclude_sports"),
    }
    return labels[name]()


def _set_values(model: FindFilters | FindConstraints | FindPreferences) -> list[tuple[str, Any]]:
    return [(name, value) for name, value in model if value is not None and value is not False]


def criteria_of(search: Search, language: str) -> list[Criterion]:
    """Every condition, in the order a person would say it: the category, F-1's filters in
    F-1's order, the further constraints, then the preferences."""
    criteria = []
    if search.sports is not None:
        criteria.append(Criterion("category", value_label(language, "category", search.sports)))
    for part in (search.filters, search.constraints):
        criteria += [
            Criterion(name, value_label(language, name, value))
            for name, value in _set_values(part)
            if name != "category"
        ]
    criteria += [
        Criterion(
            f"prefer.{name}",
            _words(language, "preferably", condition=value_label(language, name, value)),
        )
        for name, value in _set_values(search.preferences)
    ]
    return criteria


def additional_criteria(search: Search, language: str) -> list[FindCriterion]:
    """The conditions FindOut's `filters` cannot show (spec 050.2 `criteria`)."""
    return [
        FindCriterion(key=c.key, label=c.label)
        for c in criteria_of(search, language)
        if c.key not in FindFilters.model_fields
    ]


def request_text(language: str, criteria: list[Criterion], query: str) -> str | None:
    """A full request from the given conditions and the free words; None when it would be
    longer than a request may be."""
    parts = [criterion.label for criterion in criteria]
    if query.strip():
        parts.append(query.strip())
    text = WORDS[language]["list"].join(parts)
    return text if 0 < len(text) <= MAX_TEXT_LENGTH else None
