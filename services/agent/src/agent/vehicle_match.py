"""Deterministic comparison of what a photo shows with the registry (056 J1, spec 028).

Each comparison answers compatible, conflict or uncertain. The model's own judgement is
never enough for a match: the observed value has to agree here as well.
"""

from __future__ import annotations

import re
from typing import Literal

Comparison = Literal["compatible", "conflict", "uncertain"]

MAKE_ALIASES = {"vw": "volkswagen", "mercedes benz": "mercedes", "chevy": "chevrolet"}
# Importer and marketing words that can precede a model family ("All New Q3").
LEADING_NOISE = frozenset({"all", "new", "the"})
PAINT_SHADES = frozenset({"light", "dark", "ivory"})


def _words(label: str) -> list[str]:
    return re.sub(r"[^a-z0-9\- ]", " ", label.lower()).replace("-", " ").split()


def canonical_make(label: str) -> str:
    joined = " ".join(_words(label))
    return MAKE_ALIASES.get(joined, joined)


def compare_make(expected: str, observed: str) -> Comparison:
    return "compatible" if canonical_make(expected) == canonical_make(observed) else "conflict"


def _family_words(label: str, make: str | None) -> list[str]:
    words = _words(label)
    if make:
        make_words = canonical_make(make).split()
        if words[: len(make_words)] == make_words:
            words = words[len(make_words) :]
    while words and words[0] in LEADING_NOISE:
        words = words[1:]
    return words


def compare_model_family(expected: str, observed: str, make: str | None) -> Comparison:
    """A family matches when the observed name starts with it, so trim and importer suffixes
    after the family ("Q3 S Line 35 TFSI") are ignored while "Q5" or "A3" conflict with "Q3".
    A less specific observation ("Range Rover" for "Range Rover Evoque") stays uncertain."""
    family = _family_words(expected, make)
    seen = _family_words(observed, make)
    if not family or not seen:
        return "uncertain"
    if seen[: len(family)] == family:
        return "compatible"
    if family[: len(seen)] == seen:
        return "uncertain"
    return "conflict"


def compare_observed_families(
    first: str, first_make: str | None, second: str, second_make: str | None
) -> Comparison:
    """Two photos' readings of the family when the registry has none. Either may carry trim
    words the other lacks ("Q3 Sportback", "Q3 S Line"), so they conflict only when the
    family's first word differs ("Q3", "Q5")."""
    first_words = _family_words(first, first_make)
    second_words = _family_words(second, second_make)
    if not first_words or not second_words:
        return "uncertain"
    if first_words[0] != second_words[0]:
        return "conflict"
    shorter = min(len(first_words), len(second_words))
    return "compatible" if first_words[:shorter] == second_words[:shorter] else "uncertain"


def _paint(label: str) -> tuple[str, str | None]:
    shade, _, base = label.partition(" ")
    if base and shade in PAINT_SHADES:
        return base, shade
    return label, None


def compare_paint(expected: str, observed: str) -> Comparison:
    """Spec 028 on the shared paint vocabulary: a generic base is compatible with any shade
    of it (white and ivory white), two different explicit shades conflict."""
    expected_base, expected_shade = _paint(expected)
    observed_base, observed_shade = _paint(observed)
    if expected_base != observed_base:
        return "conflict"
    if expected_shade is None or observed_shade is None or expected_shade == observed_shade:
        return "compatible"
    return "conflict"
