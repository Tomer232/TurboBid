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
from tb_common.find_catalog import COMPUTED_SIGNALS
from tb_common.vehicle_catalog import CatalogField, vehicle_catalog
from tb_common.vehicle_questions import UNIT_LABELS

from listing import find_registry, find_sort
from listing.email_text import BABEL_LOCALES, format_price
from listing.listing_card import badge_name, ui_label
from listing.schemas import (
    CatalogCondition,
    CatalogGroup,
    FindConstraints,
    FindCriterion,
    FindFilters,
    FindPreferences,
    FindSort,
)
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
        "family": "family car",
        "hot_hatch": "hot hatch",
        "exclude_sports": "no sports cars",
        "preferably": "preferably {condition}",
        "or": " or ",
        "list": ", ",
        "flag_absent": "no {feature}",
        "at_least": "{feature} at least {value}",
        "at_most": "{feature} up to {value}",
        "equals": "{feature}: {value}",
        "not_equal": "{feature} not {value}",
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
        "family": "רכב משפחתי",
        "hot_hatch": "הוט האץ׳",
        "exclude_sports": "בלי רכבי ספורט",
        "preferably": "עדיף {condition}",
        "or": " או ",
        "list": ", ",
        "flag_absent": "בלי {feature}",
        "at_least": "{feature} לפחות {value}",
        "at_most": "{feature} עד {value}",
        "equals": "{feature}: {value}",
        "not_equal": "{feature} לא {value}",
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
    filter model's `category`; both name the same reviewed rules. `family` is the family car
    condition (065Q) and `sort` the order every match is shown in (065P)."""

    filters: FindFilters
    constraints: FindConstraints = field(default_factory=FindConstraints)
    preferences: FindPreferences = field(default_factory=FindPreferences)
    sports: SportsRequest | None = None
    family: bool = False
    sort: FindSort = find_sort.RELEVANCE

    def without(self, key: str) -> Search:
        """The same search with one condition removed."""
        if key == SORT:
            return replace(self, sort=find_sort.RELEVANCE)
        if key == FAMILY:
            return replace(self, family=False)
        if key.startswith((REQUIRED_GROUP, PREFERRED_GROUP, SIGNAL)):
            return self._without_catalog(key)
        if key == "category":
            return replace(self, sports=None)
        if key.startswith("prefer."):
            name = key.removeprefix("prefer.")
            return replace(self, preferences=self.preferences.model_copy(update={name: None}))
        if key in FindFilters.model_fields:
            return replace(self, filters=self.filters.model_copy(update={key: None}))
        return replace(self, constraints=self.constraints.model_copy(update={key: None}))

    def _without_catalog(self, key: str) -> Search:
        """063C: a catalog group or signal is removed whole, an OR group with all its
        alternatives; an emptied list reads as unset."""
        if key.startswith(SIGNAL):
            kept = [s for s in self.preferences.signals or [] if s != key.removeprefix(SIGNAL)]
            update = {"signals": kept or None}
            return replace(self, preferences=self.preferences.model_copy(update=update))
        part = self.preferences if key.startswith(PREFERRED_GROUP) else self.constraints
        group = key.removeprefix(PREFERRED_GROUP).removeprefix(REQUIRED_GROUP)
        groups = [g for g in part.catalog or [] if g.id != group]
        changed = part.model_copy(update={"catalog": groups or None})
        if key.startswith(PREFERRED_GROUP):
            return replace(self, preferences=changed)
        return replace(self, constraints=changed)

    @property
    def signals(self) -> list[str]:
        return list(self.preferences.signals or [])

    @property
    def uses_catalog(self) -> bool:
        """Whether any condition or preference reads catalog evidence in SQL."""
        sql_signals = set(self.signals) - COMPUTED_SIGNALS
        return bool(self.constraints.catalog or self.preferences.catalog or sql_signals)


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


# 065P: the family condition and the order are removable criteria, so the chip text that
# rebuilds a request after another chip is removed keeps them both.
FAMILY = "family"
SORT = "sort"
# 063C: catalog conditions have their own keys, distinct from every native filter key and
# independent of the words: the group's stable id or the signal's id.
REQUIRED_GROUP = "catalog:"
PREFERRED_GROUP = "prefer.catalog:"
SIGNAL = "prefer.signal."
CATALOG_PARTS = ("catalog", "signals")


def _set_values(model: FindFilters | FindConstraints | FindPreferences) -> list[tuple[str, Any]]:
    return [
        (name, value)
        for name, value in model
        if value is not None and value is not False and name not in CATALOG_PARTS
    ]


def field_name(field: CatalogField, language: str) -> str:
    """A field's label as words inside a request: an example after "e.g." is dropped, and
    an English label starts in lower case unless it starts with an acronym."""
    name = field.label.text(language).split(" e.g.")[0]
    if language == "en" and len(name) > 1 and name[1].islower():
        name = name[0].lower() + name[1:]
    return name


def catalog_value_text(field: CatalogField, value: Any, language: str) -> str:
    """A condition's value as a buyer reads it, with its verified unit."""
    values = value if isinstance(value, list) else [value]
    unit = UNIT_LABELS.get(field.unit or "", {}).get(language)
    shown = []
    for item in values:
        text = field.value_label(item, language) if isinstance(item, str) else item
        if isinstance(text, int):
            text = _number(language, text)
        shown.append(f"{text} {unit}" if unit and isinstance(item, int) else str(text))
    return _any_of(language, shown)


def condition_label(language: str, condition: CatalogCondition) -> str:
    """One alternative as words that read back as the same condition."""
    field = vehicle_catalog().field(condition.key)
    feature = field_name(field, language)
    if field.policy == "B":
        return feature if condition.value else _words(language, "flag_absent", feature=feature)
    value = catalog_value_text(field, condition.value, language)
    phrase = {"min": "at_least", "max": "at_most", "eq": "equals", "ne": "not_equal"}
    return _words(language, phrase[condition.op], feature=feature, value=value)


def group_label(language: str, group: CatalogGroup) -> str:
    return _any_of(language, [condition_label(language, c) for c in group.any_of])


def signal_label(language: str, signal: str) -> str:
    for entry in vehicle_catalog().signals:
        if entry.id == signal:
            label = entry.label.text(language)
            return label[0].lower() + label[1:] if language == "en" else label
    raise KeyError(signal)


def catalog_criteria(search: Search, language: str) -> tuple[list[Criterion], list[Criterion]]:
    """063C: (required groups, preferred groups and signals) as removable conditions."""
    required = [
        Criterion(REQUIRED_GROUP + group.id, group_label(language, group))
        for group in search.constraints.catalog or []
    ]
    preferred = [
        Criterion(
            PREFERRED_GROUP + group.id,
            _words(language, "preferably", condition=group_label(language, group)),
        )
        for group in search.preferences.catalog or []
    ]
    preferred += [
        Criterion(
            SIGNAL + signal,
            _words(language, "preferably", condition=signal_label(language, signal)),
        )
        for signal in search.signals
    ]
    return required, preferred


def criteria_of(search: Search, language: str) -> list[Criterion]:
    """Every condition, in the order a person would say it: the category or the family car,
    F-1's filters in F-1's order, the further constraints, the preferences, then the order."""
    criteria = []
    if search.sports is not None:
        criteria.append(Criterion("category", value_label(language, "category", search.sports)))
    if search.family:
        criteria.append(Criterion(FAMILY, _words(language, "family")))
    for part in (search.filters, search.constraints):
        criteria += [
            Criterion(name, value_label(language, name, value))
            for name, value in _set_values(part)
            if name != "category"
        ]
    required, preferred = catalog_criteria(search, language)
    criteria += required
    criteria += [
        Criterion(
            f"prefer.{name}",
            _words(language, "preferably", condition=value_label(language, name, value)),
        )
        for name, value in _set_values(search.preferences)
    ]
    criteria += preferred
    if search.sort != find_sort.RELEVANCE:
        criteria.append(Criterion(SORT, find_sort.label(language, search.sort)))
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
