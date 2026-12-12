"""Sports car and hot hatch requests in find me a car (spec 015 FB-3, FB-6; Q-11, Q-12).

The F-1 filters have no field for "sporty", and card similarity alone pads the results
with family cars that merely rank well. So when the visitor's own words explicitly ask for
a sports car, a performance car or a hot hatch, only listings whose registry make, model and
trim name a known sporty version stay candidates. A request can match nothing: then the
visitor sees no results rather than the wrong cars.

The rules are deliberately conservative: a make with a model (and, where only one version
of the model is sporty, the trim word that names it). Styling packs that borrow a sporty
name, such as N Line, GT Line or S line, never count.
"""

from __future__ import annotations

import re
from dataclasses import dataclass
from enum import StrEnum
from typing import Any

# Spec 048 S1: logged with each find request, so a result can be traced to the rules that
# admitted it. Change it whenever SPORTY_MODELS, NOT_SPORTY_MODELS or STYLING_PACKS change.
RULES_VERSION = "2026-12-12"


class SportsRequest(StrEnum):
    sports = "sports"  # any sporty model, hot hatches included
    hot_hatch = "hot_hatch"  # sporty versions of small hatchbacks only


@dataclass(frozen=True)
class SportyModel:
    make: str  # the registry's English make, letters and digits only, upper case
    model: str  # the start of the commercial name, letters and digits only, upper case
    version: tuple[str, ...] = ()  # the trim words that name the sporty version; () = all
    hot_hatch: bool = False


def compact(value: str | None) -> str:
    """Upper case, letters and digits only: "MX-5", "mx 5" and "MX5" all read "MX5"."""
    return re.sub(r"[^0-9A-Z]", "", (value or "").upper())


def _words(value: str | None) -> list[str]:
    return re.findall(r"[0-9A-Z]+", (value or "").upper())


def _rule(make: str, model: str, version: str = "", hot_hatch: bool = False) -> SportyModel:
    return SportyModel(compact(make), compact(model), tuple(_words(version)), hot_hatch)


SPORTY_MODELS = (
    # Sports cars and roadsters: every version counts.
    _rule("Mazda", "MX5"),
    _rule("Porsche", "911"),
    _rule("Porsche", "718"),
    _rule("Porsche", "Boxster"),
    _rule("Porsche", "Cayman"),
    _rule("Toyota", "GT86"),
    _rule("Toyota", "GR86"),
    _rule("Toyota", "Supra"),
    _rule("Toyota", "GR Supra"),
    _rule("Subaru", "BRZ"),
    _rule("Subaru", "WRX"),
    _rule("Nissan", "350Z"),
    _rule("Nissan", "370Z"),
    _rule("Nissan", "GTR"),
    _rule("BMW", "Z4"),
    _rule("BMW", "M2"),
    _rule("BMW", "M3"),
    _rule("BMW", "M4"),
    _rule("BMW", "M5"),
    _rule("BMW", "M8"),
    _rule("BMW", "i8"),
    _rule("Mercedes-Benz", "AMG GT"),
    _rule("Mercedes-Benz", "SLK"),
    _rule("Mercedes-Benz", "SLC"),
    _rule("Audi", "TT"),
    _rule("Audi", "R8"),
    _rule("Audi", "RS3"),
    _rule("Audi", "RS4"),
    _rule("Audi", "RS5"),
    _rule("Audi", "RS6"),
    _rule("Audi", "RS7"),
    _rule("Ford", "Mustang"),
    _rule("Chevrolet", "Camaro"),
    _rule("Chevrolet", "Corvette"),
    _rule("Dodge", "Challenger"),
    _rule("Kia", "Stinger"),
    _rule("Lexus", "LC"),
    _rule("Lexus", "RC", "F"),
    _rule("Alfa Romeo", "4C"),
    _rule("Alfa Romeo", "Giulia", "Quadrifoglio"),
    _rule("Fiat", "124 Spider"),
    _rule("Alpine", "A110"),
    _rule("Ferrari", ""),
    _rule("McLaren", ""),
    _rule("Hyundai", "Ioniq 5", "N"),
    _rule("Kia", "EV6", "GT"),
    _rule("Skoda", "Octavia", "RS"),
    # Hot hatches: the sporty version of a small hatchback.
    _rule("Volkswagen", "Polo", "GTI", hot_hatch=True),
    _rule("Volkswagen", "Golf", "GTI", hot_hatch=True),
    _rule("Volkswagen", "Golf", "R", hot_hatch=True),
    _rule("Volkswagen", "Up", "GTI", hot_hatch=True),
    _rule("Hyundai", "i20", "N", hot_hatch=True),
    _rule("Hyundai", "i30", "N", hot_hatch=True),
    _rule("Hyundai", "Veloster", "N", hot_hatch=True),
    _rule("Kia", "Ceed", "GT", hot_hatch=True),
    _rule("Toyota", "GR Yaris", hot_hatch=True),
    _rule("Toyota", "GR Corolla", hot_hatch=True),
    _rule("Ford", "Fiesta", "ST", hot_hatch=True),
    _rule("Ford", "Focus", "ST", hot_hatch=True),
    _rule("Ford", "Focus", "RS", hot_hatch=True),
    _rule("Renault", "Clio", "RS", hot_hatch=True),
    _rule("Renault", "Megane", "RS", hot_hatch=True),
    _rule("Peugeot", "208", "GTI", hot_hatch=True),
    _rule("Peugeot", "308", "GTI", hot_hatch=True),
    _rule("Honda", "Civic", "Type R", hot_hatch=True),
    _rule("Mini", "John Cooper Works", hot_hatch=True),
    _rule("Mini", "Cooper", "JCW", hot_hatch=True),
    _rule("Seat", "Leon", "Cupra", hot_hatch=True),
    _rule("Cupra", "Leon", hot_hatch=True),
    _rule("Skoda", "Fabia", "RS", hot_hatch=True),
    _rule("Fiat", "Abarth", hot_hatch=True),
    _rule("Fiat", "500", "Abarth", hot_hatch=True),
)

# Commercial names that start like a sporty model but are a different car.
NOT_SPORTY_MODELS = {("FORD", "MUSTANGMACHE")}

# Styling packs named after the sporty version; compared with spaces and hyphens removed.
STYLING_PACKS = (
    "NLINE",
    "GTLINE",
    "SLINE",
    "RLINE",
    "STLINE",
    "AMGLINE",
    "SPORTLINE",
    "MSPORT",
    "FSPORT",
    "RDESIGN",
)


def _has_version(rule: SportyModel, commercial_name: str, trim: str) -> bool:
    if not rule.version:
        return True
    joined = "".join(rule.version)
    if compact(commercial_name).startswith(rule.model + joined):  # "I20N", "CIVICTYPER"
        return True
    words = _words(commercial_name) + _words(trim)
    if joined in words:
        return True
    width = len(rule.version)
    return any(tuple(words[i : i + width]) == rule.version for i in range(len(words)))


def _model_matches(rule: SportyModel, commercial: str) -> bool:
    """The commercial name starts with the model, and the next character is not a digit, so
    "M3" does not take "M340I" and "208" does not take "2008"."""
    if not rule.model:  # every model of the make
        return True
    if not commercial.startswith(rule.model):
        return False
    rest = commercial[len(rule.model) :]
    return not rest[:1].isdigit()


def sporty_model(car: dict[str, Any], wanted: SportsRequest) -> SportyModel | None:
    """The rule a car snapshot's registry make, commercial name and trim satisfy, if any."""
    make = compact(car.get("make_en"))
    commercial_name = car.get("commercial_name") or ""
    trim = car.get("trim") or ""
    commercial = compact(commercial_name)
    if not make or not commercial or _is_other_car(make, commercial):
        return None
    if any(pack in compact(trim) or pack in commercial for pack in STYLING_PACKS):
        return None
    for rule in SPORTY_MODELS:
        if wanted is SportsRequest.hot_hatch and not rule.hot_hatch:
            continue
        if (
            rule.make == make
            and _model_matches(rule, commercial)
            and _has_version(rule, commercial_name, trim)
        ):
            return rule
    return None


def _is_other_car(make: str, commercial: str) -> bool:
    return any(
        make == other_make and commercial.startswith(prefix)
        for other_make, prefix in NOT_SPORTY_MODELS
    )


# ---------- reading the request from the visitor's own words ----------

_HE_LETTER = "֐-׿"
_HE_START = rf"(?<![{_HE_LETTER}])[והבלמש]{{0,2}}"
_HE_END = rf"(?![{_HE_LETTER}])"
_APOSTROPHE = "['׳`’]"

_HOT_HATCH = re.compile(
    r"\bhot\s*hatch(?:back)?(?:es|s)?\b"
    r"|\bsporty\s+hatch(?:back)?s?\b"
    rf"|{_HE_START}הוט\s*הא(?:ץ{_APOSTROPHE}?|צ{_APOSTROPHE}?ים)"
    rf"|{_HE_START}האץ{_APOSTROPHE}?\s+חם{_HE_END}"
    rf"|{_HE_START}האצ{_APOSTROPHE}?בק(?:ים)?\s+(?:ה)?ספורטיבי(?:ים)?{_HE_END}"
)
_SPORTS = re.compile(
    r"\bsports?\s*cars?\b"
    r"|\bsporty\s+(?:cars?|vehicles?|rides?|models?)\b"
    r"|\bperformance\s+(?:cars?|vehicles?)\b"
    rf"|{_HE_START}(?:רכב|רכבי|מכונית|מכוניות)\s+(?:ה)?"
    rf"(?:ספורט|ספורטיבי|ספורטיבית|ספורטיביים|ספורטיביות){_HE_END}"
)
_NEGATION = re.compile(
    r"\b(?:not|no|don'?t|dont|never|without|except|avoid|isn'?t|non|anything\s+but)\b"
    rf"|{_HE_START}(?:לא|בלי|ללא|אין|חוץ|למעט|אינו|אינה){_HE_END}"
)
# "but" and "אבל" start a new clause, except in "anything but".
_CLAUSE_END = re.compile(rf"[,.;:!?\n()]|(?<!anything )\bbut\b|{_HE_START}אבל{_HE_END}")
_SELL = re.compile(
    r"\b(?:sell|selling|sold)\b"
    rf"|{_HE_START}(?:למכור|אמכור|נמכור|מוכר|מוכרת|מוכרים){_HE_END}"
)
_STYLING_PACK = re.compile(
    r"\b(?:n|gt|s|r|st|rs|amg)\s*line\b|\bsport\s*line\b|\b[mf]\s*sport\b|\br\s*design\b"
    rf"|{_HE_START}ליין{_HE_END}"
)

# Words that may surround a standalone request without adding a condition to it.
_FILLER_WORDS = {
    "i",
    "im",
    "i'm",
    "am",
    "want",
    "need",
    "looking",
    "search",
    "searching",
    "for",
    "show",
    "me",
    "find",
    "give",
    "a",
    "an",
    "any",
    "some",
    "please",
    "sale",
    "buy",
    "one",
    "אני",
    "מחפש",
    "מחפשת",
    "מחפשים",
    "רוצה",
    "רוצים",
    "צריך",
    "צריכה",
    "תמצא",
    "תמצאי",
    "לי",
    "תראה",
    "תראי",
    "הראה",
    "יש",
    "למכירה",
    "בבקשה",
    "משהו",
    "איזה",
    "אחד",
    "אחת",
    "לקנות",
    "קונה",
}


def _plain(text: str) -> str:
    return re.sub(r"[-_]", " ", text.lower())


def _negated(text: str, start: int) -> bool:
    """A negation earlier in the same clause, as in "not a sports car" or "לא רכב ספורט"."""
    clause_start = max((m.end() for m in _CLAUSE_END.finditer(text, 0, start)), default=0)
    return _NEGATION.search(text, clause_start, start) is not None


def _positive_match(pattern: re.Pattern[str], text: str) -> re.Match[str] | None:
    return next((m for m in pattern.finditer(text) if not _negated(text, m.start())), None)


def sports_request_of(text: str) -> SportsRequest | None:
    """What the visitor's own words explicitly ask for. None when nothing sporty is asked
    for, when the ask is negated, when it names a styling pack, or when they are selling."""
    plain = _plain(text)
    if _SELL.search(plain) or _STYLING_PACK.search(plain):
        return None
    if _positive_match(_HOT_HATCH, plain):
        return SportsRequest.hot_hatch
    if _positive_match(_SPORTS, plain):
        return SportsRequest.sports
    return None


def is_standalone_sports_request(text: str) -> bool:
    """True when the words ask for a sports car or hot hatch and nothing else, such as
    "sports car" or "אני מחפש רכב ספורט", so no other filter could be in them."""
    if sports_request_of(text) is None:
        return False
    plain = _plain(text)
    rest = _HOT_HATCH.sub(" ", _SPORTS.sub(" ", plain))
    words = re.findall(rf"[0-9a-z{_HE_LETTER}']+", rest)
    return all(word.strip("'") in _FILLER_WORDS for word in words)


_BODY_TYPE_WORD = re.compile(
    r"\b(?:coupes?|convertibles?|cabrio(?:let)?s?|roadsters?|hatch(?:back)?s?|sedans?|saloons?"
    r"|suvs?|crossovers?|jeeps?|station|wagons?|estates?|mpvs?|minivans?|vans?|pickups?)\b"
    rf"|{_HE_START}(?:קופה|קבריולט|גג נפתח|רודסטר|האצ{_APOSTROPHE}?בק|סדאן|ג{_APOSTROPHE}?יפ"
    rf"|קרוסאובר|סטיישן|מיניוואן|טנדר|פנדל){_HE_END}"
)


def names_body_type(text: str) -> bool:
    """Whether the words name a body type outside the sports car or hot hatch phrase itself,
    so a body type filter came from the visitor and not from the filter model's guess that
    a sports car is a coupe."""
    rest = _HOT_HATCH.sub(" ", _SPORTS.sub(" ", _plain(text)))
    return _BODY_TYPE_WORD.search(rest) is not None


def request_language(text: str) -> str:
    return "he" if re.search(rf"[{_HE_LETTER}]", text) else "en"
