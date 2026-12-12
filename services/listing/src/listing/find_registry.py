"""Spec 053. Separate explicit brand and paint requirements before model interpretation.

Only registry make_en identifies the brand. make_he can include a factory country.
Only colour_he identifies the registered exterior. Unknown values have no mapping.
"""

from __future__ import annotations

import re
from dataclasses import dataclass


@dataclass(frozen=True)
class RegistryValue:
    hebrew: str
    evidence: tuple[str, ...]


BRANDS = {
    "german": RegistryValue(
        "גרמני",
        (
            "Volkswagen",
            "VW",
            "Audi",
            "BMW",
            "Mercedes-Benz",
            "Opel",
            "Porsche",
            "Smart",
        ),
    ),
    "japanese": RegistryValue(
        "יפני",
        (
            "Toyota",
            "Mazda",
            "Nissan",
            "Honda",
            "Subaru",
            "Mitsubishi",
            "Suzuki",
            "Lexus",
            "Daihatsu",
            "Infiniti",
            "Isuzu",
        ),
    ),
    "korean": RegistryValue("קוריאני", ("Hyundai", "Kia", "Genesis", "Daewoo", "SsangYong")),
    "french": RegistryValue("צרפתי", ("Renault", "Peugeot", "Citroen", "DS", "Alpine")),
    "italian": RegistryValue("איטלקי", ("Fiat", "Alfa Romeo", "Ferrari", "Lancia", "Maserati")),
    "american": RegistryValue(
        "אמריקאי", ("Ford", "Chevrolet", "Tesla", "Dodge", "Jeep", "Cadillac")
    ),
}
PAINT = {
    "red": RegistryValue("אדום", ("אדום", "אדום מטאלי", "אדום כהה", "אדום בהיר")),
    "blue": RegistryValue("כחול", ("כחול", "כחול מטאלי", "כחול כהה", "כחול בהיר", "תכלת")),
    "white": RegistryValue("לבן", ("לבן", "לבן פנינה", "לבן מטאלי")),
    "black": RegistryValue("שחור", ("שחור", "שחור מטאלי")),
    "grey": RegistryValue("אפור", ("אפור", "אפור מטאלי", "אפור כהה", "אפור בהיר")),
    "silver": RegistryValue("כסוף", ("כסוף", "כסף", "כסף מטאלי", "כסוף מטאלי")),
    "green": RegistryValue("ירוק", ("ירוק", "ירוק כהה", "ירוק בהיר", "ירוק מטאלי")),
    "yellow": RegistryValue("צהוב", ("צהוב",)),
    "orange": RegistryValue("כתום", ("כתום",)),
    "brown": RegistryValue("חום", ("חום", "חום מטאלי")),
}


def _evidence(values: dict[str, RegistryValue]) -> dict[str, str]:
    return {raw.lower(): key for key, entry in values.items() for raw in entry.evidence}


ORIGIN_BY_MAKE = _evidence(BRANDS)
COLOR_BY_PAINT = _evidence(PAINT)


def label(language: str, key: str, value: str) -> str:
    if key == "brand_origin":
        return f"מותג {BRANDS[value].hebrew}" if language == "he" else f"{value.title()} brand"
    return f"צבע {PAINT[value].hebrew}" if language == "he" else f"{value} exterior"


def _aliases() -> dict[str, tuple[str, str]]:
    names = {"gray": ("exterior_color", "grey")}
    for key, values in (("brand_origin", BRANDS), ("exterior_color", PAINT)):
        for name, entry in values.items():
            masculine = entry.hebrew
            stem = masculine.replace("ם", "מ").replace("ן", "נ").replace("ף", "פ")
            suffixes = ("ת", "ם", "ות") if key == "brand_origin" else ("ה", "ים", "ות")
            for alias in (name, masculine, *(stem + ending for ending in suffixes)):
                names[alias] = key, name
    return names


_NAMES = _aliases()
_TERM = re.compile(
    r"\b(?P<negative>(?:not|no|without|excluding|anything but|except|ו?בלי|ו?לא|ללא|חוץ מ)\s+)?"
    r"(?:(?:an?|the)\s+)?"
    r"(?P<prefix>(?:exterior|paint|colou?r|ו?ב?צבע|מותג)\s*[:\-]?\s+)?"
    r"(?:ו?ב?(?=[א-ת]))?"
    r"(?P<word>" + "|".join(_NAMES) + r")\b"
    r"(?P<suffix>\s+(?:brand|make|exterior|paint|colou?r)\b)?",
    re.I,
)
_NON_PAINT = re.compile(
    r"\b(?:badges?|checks?|flags?|warnings?|alerts?|seller|inspection|interior|seats?|"
    r"leather|lights?|roof|ה?(?:תג(?:ים)?|בדיק[הת]|בדיקות|דגל(?:ים)?|אזהר(?:ה|ות)|מושבים))\b",
    re.I,
)
_CLAUSE = re.compile(r"[,;.]|\b(?:and|with|but|עם|אבל)\b", re.I)
_FILLER = re.compile(
    r"(?:cars?|vehicles?|please|only|instead|and|or|או|רכב(?:ים)?|מכוני(?:ת|ות)|בלבד|בבקשה|רק|במקום|[\s,.!?])+",
    re.I,
)


def _extract_turn(line: str) -> tuple[str, dict[str, list[str]]]:
    turn: dict[str, list[str]] = {}

    def take(match: re.Match[str]) -> str:
        key, value = _NAMES[match["word"].lower()]
        if key == "exterior_color" and not (match["prefix"] or match["suffix"]):
            clause = _CLAUSE.split(line[: match.start()])[-1]
            clause += " " + _CLAUSE.split(line[match.end() :])[0]
            if _NON_PAINT.search(clause):
                return match[0]
        following_exclusion = "exclude_" + key in turn and re.search(
            r"\b(?:or|או)\s*$", line[: match.start()], re.I
        )
        if match["negative"] or following_exclusion:
            key = "exclude_" + key
        values = turn.setdefault(key, [])
        if value not in values:
            values.append(value)
        return " "

    return _TERM.sub(take, line), turn


def extract(text: str) -> tuple[str, dict[str, list[str]]]:
    """Each newline starts a new refinement. Replace just the dimension it changes.
    Keep the original remainder as the agent cache key when appending a short turn.
    """
    conditions: dict[str, list[str]] = {}
    remainder = []
    for line in text.splitlines():
        rest, turn = _extract_turn(line)
        if turn:
            for key, values in turn.items():
                if key.startswith("exclude_"):
                    positive = key.removeprefix("exclude_")
                    if positive in conditions and set(conditions[positive]) <= set(values):
                        conditions.pop(positive)
                    values = list(dict.fromkeys(conditions.get(key, []) + values))
                else:
                    conditions.pop("exclude_" + key, None)
                conditions[key] = values
            rest = re.sub(r" +", " ", rest).strip(" ,")
            if not rest or _FILLER.fullmatch(rest):
                continue
        remainder.append(rest)
    return ("\n".join(remainder).strip(), conditions) if conditions else (text, {})
