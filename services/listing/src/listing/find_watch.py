"""056I: one search's conditions as a new-listing watch, or why they cannot be one.

The browser checks a watch against each `listing.live` event's opening price and match
facts (ADR 015), with no model call per publication. So only what those facts decide can be
watched: body type, make, model, year, fuel, gearbox, minimum seats and opening price. Any
other condition, a preference, an unsupported wish, free words or an open question refuses
the whole watch, so no condition is dropped quietly and nothing is widened. The values are
the ones find's own SQL applies, so a watch and the equivalent search agree on a car.
"""

from __future__ import annotations

from typing import Any

from listing.find_criteria import (
    CATALOG_PARTS,
    FAMILY,
    Search,
    catalog_criteria,
    criteria_of,
    value_label,
)
from listing.find_guidance import EXPLANATIONS
from listing.listing_filters import HYBRID_FUEL_BY_BASE
from listing.models import Fuel
from listing.schemas import (
    FindClarification,
    FindFiltersResult,
    FindWatch,
    WatchChip,
    WatchChips,
    WatchCriteria,
    WatchRefusal,
)
from listing.sports_cars import compact
from listing.watch_makes import make_keys_of, make_name

WATCHED_FILTERS = {"max_price", "min_year", "body_type", "fuel", "gearbox", "min_seats", "make"}
WATCHED_CONSTRAINTS = {
    "min_price",
    "max_year",
    "makes",
    "exclude_makes",
    "models",
    "exclude_fuel",
    "exclude_body_type",
}
# The order a person would say them in, exclusions last.
CHIP_ORDER = (
    "body_type",
    "make_code",
    "model_family_code",
    "min_year",
    "max_year",
    "fuel",
    "gearbox",
    "min_seats",
    "min_price",
    "max_price",
    "exclude_body_type",
    "exclude_make_code",
    "exclude_fuel",
)
LANGUAGES = ("he", "en")

MESSAGES = {
    "en": {
        "watchable": "A new-listing alert can only watch body type, make, model, year, fuel, "
        "gearbox, seats and opening price.",
        "unsupported": "It cannot watch: {items}.",
        "family": "Alerts cannot verify the family body and door requirements. "
        "Seat count alone is insufficient.",
        "ambiguous": "Say exactly what the alert should watch.",
        "unknown_make": "The alert does not know the make {items}. Write it as the registry "
        "does, for example Toyota.",
        "contradictory": "These conditions rule each other out, so no car could match.",
        "empty": "Name at least one condition to watch, such as a body type, make or budget.",
        "sell": "An alert watches cars for sale. To sell a car of your own, choose Sell.",
        "list": ", ",
    },
    "he": {
        "watchable": "התראה על מודעות חדשות עוקבת רק אחרי מרכב, יצרן, דגם, שנה, דלק, תיבת "
        "הילוכים, מושבים ומחיר פתיחה.",
        "unsupported": "אי אפשר לעקוב אחרי: {items}.",
        "family": "התראות לא יכולות לבדוק את דרישות המרכב ומספר הדלתות לרכב משפחתי. "
        "מספר המושבים לבדו אינו מספיק.",
        "ambiguous": "כדאי לנסח בדיוק אחרי מה ההתראה תעקוב.",
        "unknown_make": "ההתראה לא מכירה את היצרן {items}. כדאי לכתוב אותו כמו ברישוי, למשל "
        "טויוטה.",
        "contradictory": "התנאים סותרים זה את זה, כך שאף רכב לא יתאים.",
        "empty": "כדאי לציין לפחות תנאי אחד למעקב, כמו מרכב, יצרן או תקציב.",
        "sell": "התראה עוקבת אחרי רכבים למכירה. כדי למכור רכב משלך, בחרו ״מכירה״.",
        "list": ", ",
    },
}


def _refused(reason: WatchRefusal, message: str, unsupported: list[str] | None = None) -> FindWatch:
    return FindWatch(
        status="refused", reason=reason, unsupported=unsupported or [], message=message
    )


def selling_watch(language: str) -> FindWatch:
    """The words describe a sale: a watch never starts the sell chat."""
    return _refused("unsupported", MESSAGES[language]["sell"], ["intent.sell"])


def unsupported_keys(search: Search, wanted: FindFiltersResult) -> list[str]:
    """Every condition key of the request a watch cannot hold, in the request's order."""
    keys = [
        name
        for name, value in search.filters
        if value is not None and value is not False and name not in WATCHED_FILTERS
    ]
    if search.sports is not None:
        keys.append("category")
    if search.family:
        keys.append(FAMILY)
    keys += [
        name
        for name, value in search.constraints
        if value is not None and name not in WATCHED_CONSTRAINTS and name not in CATALOG_PARTS
    ]
    required, preferred = catalog_criteria(search, wanted.language)
    keys += [criterion.key for criterion in required]
    keys += [
        f"prefer.{name}"
        for name, value in search.preferences
        if value is not None and name not in CATALOG_PARTS
    ]
    keys += [criterion.key for criterion in preferred]
    keys += [f"topic.{request.topic}" for request in wanted.unsupported]
    if wanted.query.strip():
        keys.append("query")
    return list(dict.fromkeys(keys))


def _unsupported_message(language: str, keys: list[str], search: Search, query: str) -> str:
    """What a watch can hold, each condition it cannot, and why each wish cannot be checked."""
    words = MESSAGES[language]
    labels = {criterion.key: criterion.label for criterion in criteria_of(search, language)}
    items = [labels[key] for key in keys if key in labels]
    if "query" in keys:
        items.append(f"“{query.strip()}”")
    sentences = [words["watchable"]]
    if items:
        sentences.append(words["unsupported"].format(items=words["list"].join(items)))
    if FAMILY in keys:
        sentences.append(words[FAMILY])
    topics = [key.removeprefix("topic.") for key in keys if key.startswith("topic.")]
    sentences += [EXPLANATIONS[language][topic] for topic in topics]
    return " ".join(sentences)


def _make_codes(names: list[str]) -> tuple[set[str], list[str]]:
    """The make keys the names give together, and each name no make key matches."""
    keys: set[str] = set()
    unknown = []
    for name in names:
        found = make_keys_of(name)
        keys.update(found)
        if not found:
            unknown.append(name)
    return keys, unknown


def _widened_fuel_exclusion(fuels: list[Fuel]) -> list[Fuel]:
    """As find's exclusion (048 B042): excluding a base fuel excludes its hybrid too."""
    excluded = set(fuels) | {HYBRID_FUEL_BY_BASE[f] for f in fuels if f in HYBRID_FUEL_BY_BASE}
    return [fuel for fuel in Fuel if fuel in excluded]


def _criteria(search: Search, make_codes: set[str] | None, excluded_makes: set[str]) -> dict:
    filters, constraints = search.filters, search.constraints
    models = list(dict.fromkeys(compact(model) for model in constraints.models or []))
    return {
        "version": 1,
        "body_type": filters.body_type,
        "exclude_body_type": constraints.exclude_body_type,
        "make_code": sorted(make_codes) if make_codes is not None else None,
        "exclude_make_code": sorted(excluded_makes) or None,
        "model_family_code": models or None,
        "min_year": filters.min_year,
        "max_year": constraints.max_year,
        "fuel": filters.fuel,
        "exclude_fuel": _widened_fuel_exclusion(constraints.exclude_fuel)
        if constraints.exclude_fuel
        else None,
        "gearbox": filters.gearbox,
        "min_seats": filters.min_seats,
        "min_price": constraints.min_price,
        "max_price": filters.max_price,
    }


def _contradicts(criteria: WatchCriteria) -> bool:
    """No car could meet every condition: a bound above its pair, or every allowed value of
    a dimension excluded."""

    def inverted(low: int | None, high: int | None) -> bool:
        return low is not None and high is not None and low > high

    def all_excluded(allowed: list[Any] | None, excluded: list[Any] | None) -> bool:
        return bool(allowed) and bool(excluded) and set(allowed) <= set(excluded)

    return (
        inverted(criteria.min_year, criteria.max_year)
        or inverted(criteria.min_price, criteria.max_price)
        or all_excluded(criteria.body_type, criteria.exclude_body_type)
        or all_excluded(criteria.make_code, criteria.exclude_make_code)
        or all_excluded(criteria.fuel, criteria.exclude_fuel)
    )


def _chip_label(language: str, key: str, value: Any) -> str:
    if key == "make_code":
        return value_label(language, "makes", [make_name(language, code) for code in value])
    if key == "exclude_make_code":
        names = [make_name(language, code) for code in value]
        return value_label(language, "exclude_makes", names)
    if key == "model_family_code":
        return value_label(language, "models", value)
    return value_label(language, key, value)


def chips_of(criteria: WatchCriteria) -> WatchChips:
    """One chip per set field, in each language, exactly as the watch stores it."""
    values = {key: getattr(criteria, key) for key in CHIP_ORDER if getattr(criteria, key)}
    by_language = {
        language: [
            WatchChip(key=key, label=_chip_label(language, key, value))
            for key, value in values.items()
        ]
        for language in LANGUAGES
    }
    return WatchChips(**by_language)


def watch_of(
    search: Search, wanted: FindFiltersResult, question: FindClarification | None
) -> FindWatch:
    """The request as a watch, or the first reason it cannot be one."""
    words = MESSAGES[wanted.language]
    unsupported = unsupported_keys(search, wanted)
    if question is not None or wanted.ambiguity is not None:
        message = question.question if question is not None else words["ambiguous"]
        return _refused("ambiguous", message, unsupported)
    if unsupported:
        message = _unsupported_message(wanted.language, unsupported, search, wanted.query)
        return _refused("unsupported", message, unsupported)
    filters, constraints = search.filters, search.constraints
    named_makes, unknown = _make_codes([filters.make] if filters.make else [])
    listed_makes, unknown_listed = _make_codes(constraints.makes or [])
    excluded_makes, unknown_excluded = _make_codes(constraints.exclude_makes or [])
    unknown += unknown_listed + unknown_excluded
    if unknown:
        message = words["unknown_make"].format(items=words["list"].join(unknown))
        return _refused("unknown_make", message, ["make"])
    make_codes = None
    if filters.make or constraints.makes:
        both = filters.make and constraints.makes
        make_codes = named_makes & listed_makes if both else named_makes | listed_makes
    criteria = WatchCriteria.model_validate(_criteria(search, make_codes, excluded_makes))
    if make_codes == set() or _contradicts(criteria):
        return _refused("contradictory", words["contradictory"])
    if criteria.model_dump().keys() == {"version"}:
        return _refused("empty", words["empty"])
    return FindWatch(status="ready", criteria=criteria, chips=chips_of(criteria))
