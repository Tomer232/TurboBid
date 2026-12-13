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
# Words after the family that name a trim, body, drive or equipment level, never another model.
TRIM_WORDS = frozenset(
    {"sportback", "sline", "coupe", "cabrio", "cabriolet", "convertible", "roadster"}
    | {"hatchback", "hatch", "sedan", "saloon", "estate", "wagon", "avant", "touring"}
    | {"liftback", "limousine", "quattro", "xdrive", "4matic", "4motion", "awd", "4wd", "4x4"}
    | {"premium", "luxury", "comfort", "design", "advanced", "edition", "plus", "long"}
    | {"limited", "elite", "executive", "dynamic", "hybrid", "phev", "automatic", "dsg"}
    | {"gti", "gtd", "turbo"}
)
# "S" alone can be a model ("Model S"); only "S Line" is a trim.
TRIM_PHRASES = (("s", "line"),)
# Engine codes; the power number before one ("35 TFSI") belongs to it.
ENGINE_CODES = frozenset(
    {"tfsi", "tsi", "tdi", "fsi", "cdi", "crdi", "gdi", "hdi", "dci", "vtec", "ecoboost"}
)


def _words(label: str) -> list[str]:
    """Lower-case words of a name; a displacement such as "1.4" stays one word."""
    return re.findall(r"[a-z0-9]+(?:\.[0-9]+)?", label.lower())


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


def _is_trim(words: list[str], index: int) -> bool:
    word = words[index]
    if word in TRIM_WORDS or word in ENGINE_CODES or "." in word:
        return True
    return any(tuple(words[index : index + len(phrase)]) == phrase for phrase in TRIM_PHRASES)


def _family_core(label: str, make: str | None) -> list[str]:
    """The family words before the first trim, body or engine word: "Q3" for "Q3 Sportback
    45 TFSI", "Model 3" for "Model 3 Long Range". The first word always names the family."""
    words = _family_words(label, make)
    for index in range(1, len(words)):
        if _is_trim(words, index):
            core = words[:index]
            if words[index] in ENGINE_CODES and len(core) > 1 and core[-1].isdigit():
                core = core[:-1]
            return core
    return words


def compare_observed_families(
    first: str, first_make: str | None, second: str, second_make: str | None
) -> Comparison:
    """Two photos' readings of the family when the registry has none. Trim, body and engine
    words on either side are ignored and a less specific reading ("Range Rover") agrees with
    a more specific one, so they conflict only when two family words at the same place
    differ: "Q3" and "Q5", "Model 3" and "Model Y", "Range Rover Evoque" and "Velar"."""
    first_core = _family_core(first, first_make)
    second_core = _family_core(second, second_make)
    if not first_core or not second_core:
        return "uncertain"
    shorter = min(len(first_core), len(second_core))
    return "compatible" if first_core[:shorter] == second_core[:shorter] else "conflict"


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
