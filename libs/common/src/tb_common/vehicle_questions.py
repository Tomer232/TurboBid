"""Which catalog fields a buyer's question names, and how a known value reads (spec 063B).

Listing-service uses `mentioned_fields` to choose the catalog facts it sends with a question,
and agent-service uses the same reading to decide whether the question can be answered from
those facts alone. A phrase matches only as whole words, in either language, longest first,
so "automatic headlights" is never read as "automatic". A Hebrew phrase may carry one or two
prefix letters, as in "הסאנרוף" or "ובמזגן".
"""

from __future__ import annotations

import re
from dataclasses import dataclass
from functools import cache
from typing import Any

from tb_common.vehicle_catalog import (
    CatalogField,
    Language,
    Phrase,
    normalize_phrase,
    vehicle_catalog,
)

HEBREW_PREFIX = "(?:[והבלמשכ]{1,2})?"
_HEBREW_LETTER = re.compile("[א-ת]")
# Letters and digits in any script; a phrase must not touch one on either side.
_WORD = re.compile(r"[^\W_]+(?:['\"][^\W_]+)*")

UNIT_LABELS = {
    "cc": {"en": "cc", "he": 'סמ"ק'},
    "kg": {"en": "kg", "he": 'ק"ג'},
    "hp": {"en": "hp", "he": 'כ"ס'},
    "V": {"en": "V", "he": "וולט"},
}


@dataclass(frozen=True)
class Mentions:
    """What a question names: catalog fields, phrases that need a clarifying question,
    phrases the catalog cannot answer, and the words left outside every matched phrase."""

    fields: tuple[CatalogField, ...]
    ambiguous: tuple[Phrase, ...]
    unsupported: tuple[Phrase, ...]
    other_words: tuple[str, ...]


@dataclass(frozen=True)
class _Pattern:
    regex: re.Pattern[str]
    length: int
    target: CatalogField | Phrase


def _phrase_regex(phrase: str) -> re.Pattern[str]:
    normalized = normalize_phrase(phrase)
    prefix = HEBREW_PREFIX if _HEBREW_LETTER.match(normalized) else ""
    plural = "" if _HEBREW_LETTER.search(normalized) else "(?:e?s)?"
    return re.compile(rf"(?<![^\W_]){prefix}{re.escape(normalized)}{plural}(?![^\W_])")


@cache
def _patterns() -> tuple[_Pattern, ...]:
    """Every label, alias and listed phrase of the dictionary, longest first."""
    catalog = vehicle_catalog()
    targets: dict[str, CatalogField | Phrase] = {}
    for field in catalog.fields:
        for language in ("en", "he"):
            for name in (field.label.text(language), *getattr(field.aliases, language)):
                targets.setdefault(normalize_phrase(name), field)
    for phrase in (*catalog.phrases.ambiguous, *catalog.phrases.unsupported):
        targets[normalize_phrase(phrase.phrase)] = phrase
    patterns = [_Pattern(_phrase_regex(name), len(name), t) for name, t in targets.items()]
    return tuple(sorted(patterns, key=lambda pattern: -pattern.length))


def _answerable(field: CatalogField) -> CatalogField | None:
    """An internal field is never a value a buyer gets; its count field answers instead."""
    if field.policy != "I":
        return field
    return vehicle_catalog().by_source(field.count_field) if field.count_field else None


def mentioned_fields(text: str) -> Mentions:
    """The catalog fields and listed phrases `text` names, in the order they appear."""
    normalized = normalize_phrase(text)
    taken: list[tuple[int, int]] = []
    found: list[tuple[int, CatalogField | Phrase]] = []
    for pattern in _patterns():
        for match in pattern.regex.finditer(normalized):
            start, end = match.span()
            if any(start < other_end and other_start < end for other_start, other_end in taken):
                continue
            taken.append((start, end))
            found.append((start, pattern.target))
    found.sort(key=lambda item: item[0])
    fields: list[CatalogField] = []
    for _, target in found:
        field = _answerable(target) if isinstance(target, CatalogField) else None
        if field is not None and field not in fields:
            fields.append(field)
    phrases = [target for _, target in found if isinstance(target, Phrase)]
    ambiguous = [p for p in phrases if p in vehicle_catalog().phrases.ambiguous]
    unsupported = [p for p in phrases if p not in ambiguous]
    remaining = list(normalized)
    for start, end in taken:
        remaining[start:end] = " " * (end - start)
    return Mentions(
        fields=tuple(fields),
        ambiguous=tuple(ambiguous),
        unsupported=tuple(unsupported),
        other_words=tuple(_WORD.findall("".join(remaining))),
    )


def display_value(field: CatalogField, value: Any, language: Language) -> str:
    """A known value as a buyer reads it, with its unit when the unit is verified."""
    if isinstance(value, bool):
        yes_no = {"en": ("yes", "no"), "he": ("כן", "לא")}[language]
        return yes_no[0] if value else yes_no[1]
    if field.domain.kind == "enum":
        return field.value_label(value, language)
    unit = UNIT_LABELS.get(field.unit or "", {}).get(language)
    return f"{value} {unit}" if unit else str(value)
