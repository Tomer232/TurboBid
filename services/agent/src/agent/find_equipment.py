"""Spec 063C: a deterministic cross-check of the parser's reading of equipment.

The model reads the whole request once. Here the newest line of the request (the turn the
visitor just typed; earlier lines were checked when they were sent) is read again with the
dictionary's own labels and aliases, clause by clause. A keyword never becomes a condition
by itself: it only flags a reading that disagrees about whether equipment is required.
On such a disagreement the visitor is asked once which they meant.

- a plain mention ("with a reverse camera") that the reading dropped altogether;
- a negated mention ("no sunroof") the reading requires;
- a mention the reading excludes, though the words ask for it;
- a wish, an alternative or a question the reading turned into a single requirement, either way.
"""

from __future__ import annotations

import re
from dataclasses import dataclass

from tb_common.find_catalog import find_keys
from tb_common.vehicle_questions import mentioned_fields

from agent.schemas import (
    Ambiguity,
    AmbiguityKind,
    CatalogGroup,
    FindConstraints,
    FindFilters,
    FindPreferences,
    UnsupportedRequest,
    UnsupportedTopic,
)

ROOF = "catalog.halon_bagg_ind"
_CLAUSE = re.compile(r"[,;.!\n]|\s(?:but|and also|אבל)\s")
_NEGATION = re.compile(
    r"(?<![\w])(?:no|not|without|don'?t|doesn'?t|never|except|ו?בלי|ו?ללא|ו?לא|אין)(?![\w])",
    re.I,
)
_SOFT = re.compile(
    r"preferabl|ideally|prefer|rather|would be (?:nice|great|good)|nice to have|if possible|"
    r"optional|bonus|a plus|עדיף|רצוי|מעדיפ|אם אפשר|לא חובה|בגדר העדפה|יהיה נחמד|בונוס",
    re.I,
)
_ALTERNATIVE = re.compile(r"(?<![\w])(?:or|either|או)(?![\w])", re.I)
_QUESTION = re.compile(r"\?|^\s*(?:does|do|is|are|has|have|can|האם)\b", re.I)


@dataclass(frozen=True)
class _Reading:
    required: bool | None  # the value a required single-condition group demands
    in_required_group: bool  # named by any required group
    preferred: bool  # named by a preference group


def _reading(key: str, constraints: FindConstraints, preferences: FindPreferences) -> _Reading:
    def named(groups: list[CatalogGroup] | None) -> list[CatalogGroup]:
        return [g for g in groups or [] if any(c.key == key for c in g.any_of)]

    required = named(constraints.catalog)
    single = [g.any_of[0].value for g in required if len(g.any_of) == 1]
    value = single[0] if single and isinstance(single[0], bool) else None
    return _Reading(value, bool(required), bool(named(preferences.catalog)))


def _clauses(text: str) -> list[str]:
    lines = [line for line in text.splitlines() if line.strip()]
    return [part for part in _CLAUSE.split(lines[-1] if lines else "") if part.strip()]


def _disagrees(clause: str, reading: _Reading) -> bool:
    if _NEGATION.search(clause):
        return reading.required is True
    if _SOFT.search(clause) or _ALTERNATIVE.search(clause) or _QUESTION.search(clause):
        return reading.required is not None
    if reading.required is False:
        return True
    return not reading.in_required_group and not reading.preferred


def equipment_disagreement(
    text: str, constraints: FindConstraints, preferences: FindPreferences
) -> Ambiguity | None:
    """The first equipment flag the newest line names whose reading disagrees with it."""
    for clause in _clauses(text):
        for field in mentioned_fields(clause).fields:
            if field.policy != "B" or field.key not in find_keys():
                continue
            if _disagrees(clause, _reading(field.key, constraints, preferences)):
                return Ambiguity(kind=AmbiguityKind.equipment, key=field.key)
    return None


def roof_checks(
    text: str,
    filters: FindFilters,
    constraints: FindConstraints,
    preferences: FindPreferences,
    unsupported: list[UnsupportedRequest],
) -> tuple[Ambiguity | None, list[UnsupportedRequest]]:
    """An opening roof could be a roof window or a convertible: ask, unless the reading
    already chose one. A panoramic roof is more than the roof flag records: explain why.
    Returns the question, if any, and the unsupported wishes to add."""
    lines = [line for line in text.splitlines() if line.strip()]
    newest = lines[-1] if lines else ""
    mentions = mentioned_fields(newest)
    added = []
    if mentions.unsupported and all(r.topic != UnsupportedTopic.roof_detail for r in unsupported):
        required = not _SOFT.search(newest)
        added.append(UnsupportedRequest(topic=UnsupportedTopic.roof_detail, required=required))
    roof = _reading(ROOF, constraints, preferences)
    convertible = "convertible" in (filters.body_type or [])
    if mentions.ambiguous and not (roof.in_required_group or roof.preferred or convertible):
        return Ambiguity(kind=AmbiguityKind.roof_kind), added
    return None, added
