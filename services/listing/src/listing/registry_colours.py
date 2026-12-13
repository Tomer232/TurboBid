"""Registry colour labels as colour families, for model comparisons only (spec 060 RI-2).

The registry spells a colour with a base name and optional finish or shade words ("שחור
מטלי", "אפור כהה מטלי", "לבן שנהב"). A label maps to a family only when every word is known
and all its base words agree; anything else is skipped, never guessed. Silver stays apart from
grey. The badge rules keep their own colour reading (029); this map never feeds a badge.
"""

from __future__ import annotations

import re

# Base words -> family code. The web catalogue names each code in Hebrew and English.
BASE_FAMILIES: dict[str, str] = {
    "לבן": "white",
    "שנהב": "white",
    "שחור": "black",
    "אפור": "grey",
    "כסף": "silver",
    "כסוף": "silver",
    "כחול": "blue",
    "תכלת": "blue",
    "אדום": "red",
    "ירוק": "green",
    "חום": "brown",
    "בז": "beige",
    "צהוב": "yellow",
    "כתום": "orange",
    "זהב": "gold",
    "זהוב": "gold",
    "סגול": "purple",
}

# Finish and shade words that never change the family.
MODIFIERS = frozenset(
    {"מטלי", "מטאלי", "מטל", "מטאל", "מטליק", "כהה", "בהיר", "פנינה", "פנינתי", "מבריק", "מט"}
)

COLOUR_FAMILIES: tuple[str, ...] = tuple(dict.fromkeys(BASE_FAMILIES.values()))

_QUOTES_AND_DASHES = re.compile(r"[\"'׳״\-]")


def colour_family(label: str | None) -> str | None:
    """The family code of a registry colour label, or None when unknown or ambiguous."""
    if not label:
        return None
    words = _QUOTES_AND_DASHES.sub(" ", label).split()
    families = set()
    for word in words:
        if word in MODIFIERS:
            continue
        family = BASE_FAMILIES.get(word)
        if family is None:
            return None
        families.add(family)
    return families.pop() if len(families) == 1 else None
