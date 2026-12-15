"""Spec 063C: a deterministic cross-check of the parser's reading of equipment.

The model reads the whole request once. Here the newest line of the request (the turn the
visitor just typed; earlier lines were checked when they were sent) is read again with the
dictionary's own labels and aliases, one phrase at a time, so "with a camera and no
sunroof" gives the camera and the roof their own polarity. A keyword never becomes a
condition by itself: it only flags a reading that disagrees with the words about whether
equipment is required, excluded or only preferred. On such a disagreement the visitor is
asked once which they meant:

- a plain mention ("with a reverse camera") the reading did not require;
- a negated mention ("no sunroof") the reading did not exclude as a requirement;
- a wish ("preferably a sunroof") the reading made a requirement, or turned around;
- an alternative or a question the reading turned into a single requirement.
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
_CLAUSE = re.compile(r"[,;.!\n]")
# A new phrase starts at a connective, so each one keeps its own negation.
_PHRASE = re.compile(
    r"\s(?=(?:and|with|but|plus|also|while)\b)|\s(?=(?:עם|אבל|וגם|ועם|ובלי|וללא|ולא|ו(?=[א-ת]{2})))",
    re.I,
)
# ...except right after "or": the two sides of an alternative stay one phrase.
_AFTER_ALTERNATIVE = re.compile(r"(?<![\w])(?:or|either|או)\s*$", re.I)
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
    preferred: bool | None  # the value a single-condition preference group asks for
    in_preferred_group: bool  # named by any preference group


def _reading(key: str, constraints: FindConstraints, preferences: FindPreferences) -> _Reading:
    def named(groups: list[CatalogGroup] | None) -> list[CatalogGroup]:
        return [g for g in groups or [] if any(c.key == key for c in g.any_of)]

    def single_flag(groups: list[CatalogGroup]) -> bool | None:
        values = [g.any_of[0].value for g in groups if len(g.any_of) == 1]
        return values[0] if values and isinstance(values[0], bool) else None

    required, preferred = named(constraints.catalog), named(preferences.catalog)
    return _Reading(single_flag(required), bool(required), single_flag(preferred), bool(preferred))


def _phrases(text: str) -> list[str]:
    """The newest line's phrases, each naming its own equipment with its own modifiers. A
    question stays whole: what it asks about is never a requirement either way."""
    lines = [line for line in text.splitlines() if line.strip()]
    phrases = []
    for clause in _CLAUSE.split(lines[-1] if lines else ""):
        if _QUESTION.search(clause):
            phrases.append(clause)
        else:
            phrases += _with_lead_words(_split_at_connectives(clause))
    return [phrase for phrase in phrases if phrase.strip()]


def _split_at_connectives(clause: str) -> list[str]:
    parts, start = [], 0
    for boundary in _PHRASE.finditer(clause):
        if not _AFTER_ALTERNATIVE.search(clause[start : boundary.start()]):
            parts.append(clause[start : boundary.start()])
            start = boundary.end()
    return [*parts, clause[start:]]


def _with_lead_words(parts: list[str]) -> list[str]:
    """Words before a phrase's equipment ("preferably", "either", "עדיף") belong to it: a
    part that names no equipment joins the next one."""
    phrases, lead = [], ""
    for part in parts:
        if _names_equipment(part):
            phrases.append(f"{lead}{part}")
            lead = ""
        else:
            lead += f"{part} "
    return [*phrases, lead] if lead else phrases


def _names_equipment(text: str) -> bool:
    return any(field.policy == "B" for field in mentioned_fields(text).fields)


def _disagrees(phrase: str, reading: _Reading) -> bool:
    negated = bool(_NEGATION.search(phrase))
    if _ALTERNATIVE.search(phrase) or _QUESTION.search(phrase):
        return reading.required is not None
    if _SOFT.search(phrase):
        # A wish is never a requirement, and a kept wish keeps its direction.
        turned = reading.preferred is not None and reading.preferred is negated
        return reading.required is not None or turned
    # A plain mention is a requirement: dropped, softened or turned around, it is asked.
    return reading.required is not (not negated)


def equipment_disagreement(
    text: str, constraints: FindConstraints, preferences: FindPreferences
) -> Ambiguity | None:
    """The first equipment flag the newest line names whose reading disagrees with it."""
    for phrase in _phrases(text):
        for field in mentioned_fields(phrase).fields:
            if field.policy != "B" or field.key not in find_keys():
                continue
            if _disagrees(phrase, _reading(field.key, constraints, preferences)):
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
    if _SOFT.search(newest):
        # A wish is settled by a preferred roof, never by a requirement.
        settled = roof.in_preferred_group and not roof.in_required_group
    else:
        # A requirement is settled only by a required roof or a convertible body.
        settled = roof.in_required_group or "convertible" in (filters.body_type or [])
    if mentions.ambiguous and not settled:
        return Ambiguity(kind=AmbiguityKind.roof_kind), added
    return None, added
