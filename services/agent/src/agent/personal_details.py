"""Removing an owner's personal details from page text before it becomes chunks (spec 016
D-13, PD-1, PD-2).

Two layers: every occurrence of each string the reading model listed as a name, ID number,
address or phone number, then a pattern pass for the Israeli ID and phone numbers the model
missed. The car's plate and VIN are facts, never personal details, and are always kept.
"""

from __future__ import annotations

import re
from collections.abc import Iterable

REMOVED_HEBREW = "[הוסר]"
REMOVED_OTHER = "[removed]"

_HEBREW_LETTER = re.compile(r"[א-ת]")
_LATIN_LETTER = re.compile(r"[A-Za-z]")

# A number glued to a Latin letter or digit is part of something longer, such as a VIN.
_NOT_AFTER = r"(?<![0-9A-Za-z+])"
_NOT_BEFORE = r"(?![0-9A-Za-z])"

# Nine digits, alone or in the two ways they are commonly split. Eight-digit IDs are not
# padded: eight digits are also how plates and invoice numbers are written.
ISRAELI_ID = re.compile(
    rf"{_NOT_AFTER}(?:\d{{9}}|\d{{8}}[- ]\d|\d{{3}}[- ]\d{{3}}[- ]\d{{3}}){_NOT_BEFORE}"
)

# Mobile and 07x numbers have a two-digit area code, landlines one digit. With +972 the
# leading 0 is dropped.
ISRAELI_PHONE = re.compile(
    rf"{_NOT_AFTER}(?:\+972[- ]?|0)"
    r"(?:[57]\d|[2-489])[- ]?\d{3}[- ]?\d{4}"
    rf"{_NOT_BEFORE}"
)

# Shorter strings (a lone letter or digit) would wipe text that is not about the owner.
MIN_LISTED_LENGTH = 2


def remove_personal_details(
    text: str, personal_details: Iterable[str], kept_values: Iterable[str]
) -> str:
    """`text` with each personal detail replaced by the removal mark of its script.
    `kept_values` (the plate, the VIN) are never removed, whatever separators they are
    written with."""
    kept = _kept_spans(text, kept_values)
    spans = [
        span
        for span in _listed_spans(text, personal_details) + _pattern_spans(text)
        if not any(_overlap(span, kept_span) for kept_span in kept)
    ]
    if not spans:
        return text
    mark = removal_mark(text)
    pieces: list[str] = []
    position = 0
    for start, end in _merged(spans):
        pieces.append(text[position:start])
        pieces.append(mark)
        position = end
    pieces.append(text[position:])
    return "".join(pieces)


def removal_mark(text: str) -> str:
    """PD-1: the mark in the page's dominant script."""
    hebrew = len(_HEBREW_LETTER.findall(text))
    latin = len(_LATIN_LETTER.findall(text))
    return REMOVED_HEBREW if hebrew > latin else REMOVED_OTHER


def is_valid_israeli_id(digits: str) -> bool:
    """The ID check digit: digits weighted 1, 2, 1, 2 ..., each product's digits summed,
    the total a multiple of 10."""
    if len(digits) != 9 or not digits.isdigit():
        return False
    total = 0
    for index, digit in enumerate(digits):
        product = int(digit) * (1 if index % 2 == 0 else 2)
        total += product // 10 + product % 10
    return total % 10 == 0


Span = tuple[int, int]


def _listed_spans(text: str, personal_details: Iterable[str]) -> list[Span]:
    spans: list[Span] = []
    for detail in {d.strip() for d in personal_details}:
        if len(detail) >= MIN_LISTED_LENGTH:
            spans.extend(match.span() for match in re.finditer(re.escape(detail), text))
    return spans


def _pattern_spans(text: str) -> list[Span]:
    ids = [
        match.span()
        for match in ISRAELI_ID.finditer(text)
        if is_valid_israeli_id(re.sub(r"\D", "", match.group()))
    ]
    phones = [match.span() for match in ISRAELI_PHONE.finditer(text)]
    return ids + phones


def _kept_spans(text: str, kept_values: Iterable[str]) -> list[Span]:
    """Where the kept values stand in `text`, written with or without separators: the plate
    `1234567` is found as `12-345-67` too. Digits just before or after it, even across a
    hyphen or space, mean it is part of a longer number, such as a phone number."""
    spans: list[Span] = []
    for value in kept_values:
        characters = [char for char in value if char.isalnum()]
        if not characters:
            continue
        pattern = "[- ]?".join(re.escape(char) for char in characters)
        whole = rf"(?<![0-9A-Za-z])(?<!\d[- ]){pattern}(?![0-9A-Za-z])(?![- ]\d)"
        spans.extend(match.span() for match in re.finditer(whole, text, re.IGNORECASE))
    return spans


def _overlap(first: Span, second: Span) -> bool:
    return first[0] < second[1] and second[0] < first[1]


def _merged(spans: list[Span]) -> list[Span]:
    """Overlapping or touching spans become one, so a removal is never marked twice."""
    merged: list[Span] = []
    for start, end in sorted(spans):
        if merged and start <= merged[-1][1]:
            merged[-1] = (merged[-1][0], max(merged[-1][1], end))
        else:
            merged.append((start, end))
    return merged
