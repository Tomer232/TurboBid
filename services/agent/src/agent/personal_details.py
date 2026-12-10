"""Remove private details from catalogue fields and quotes (037a SC-1 to SC-3)."""

from __future__ import annotations

import re
from collections.abc import Iterable

from agent.schemas import FieldStatus, ReadField

REMOVED_HEBREW = "[הוסר]"
REMOVED_OTHER = "[removed]"
Span = tuple[int, int]

_HEBREW_LETTER = re.compile(r"[א-ת]")
_LATIN_LETTER = re.compile(r"[A-Za-z]")

# A number glued to a Latin letter or digit is part of something longer, such as a VIN.
_NOT_AFTER = r"(?<![0-9A-Za-z+])"
_NOT_BEFORE = r"(?![0-9A-Za-z])"

# Eight-digit IDs are not padded: eight digits are also how plates and invoices are written.
ISRAELI_ID = re.compile(rf"{_NOT_AFTER}(?<!\d[- ])\d(?:[- ]?\d){{8}}{_NOT_BEFORE}(?![- ]\d)")

# Mobile and 07x numbers can have separators between any digits. With +972 the
# leading 0 is dropped.
ISRAELI_PHONE = re.compile(
    rf"{_NOT_AFTER}(?:\+972|0)[- ]*"
    r"(?:[57](?:[- ]*\d){8}|[2-489][- ]?\d{3}[- ]?\d{4})"
    rf"{_NOT_BEFORE}"
)

EMAIL = re.compile(r"[\w.!#$%&'*+/=?^_-]+@[\w-]+(?:\.[\w-]+)+")
_AMOUNT = r"[+-]?[0-9]+(?:[,.][0-9]+)*"
_CURRENCY_WORD = r'(?<![^\W\d])(?:ש["״]ח|שח|שקל|שקלים|USD|EUR|NIS|ILS)(?![^\W\d])'
_CURRENCY = rf"(?:[₪$€]|{_CURRENCY_WORD})"
MONEY = re.compile(rf"(?:{_CURRENCY}\s*{_AMOUNT}|{_AMOUNT}\s*{_CURRENCY})", re.IGNORECASE)

# 042 PI-2: a policy, claim, customer, account, card, reference or contract number is
# found by the label beside it, in either order and on the same line. Only the number is
# removed. A number followed by `/` or `.` and a digit is part of a date.
_HEBREW_LABEL = r"(?<![א-ת])[לבהמוש]?(?:פוליסה|פוליסת|תביעה|לקוח|חשבון|כרטיס|אסמכתא|חוזה)(?![א-ת])"
_ENGLISH_LABEL = r"\b(?:policy|claim|customer|account|card|reference|ref|contract)\b"
_LABEL = rf"(?:{_HEBREW_LABEL}|{_ENGLISH_LABEL})"
_LABEL_TO_NUMBER = r"[ \t:#]*(?:(?:מס['׳]|מספר|no\.?)[ \t:#]*)?"
_NUMBER = r"\d+(?:(?:[ \t]*-[ \t]*|[ \t]+)\d+)*(?![0-9A-Za-z/]|\.\d)"
LABELLED_NUMBER = re.compile(
    rf"{_LABEL}{_LABEL_TO_NUMBER}(?P<after>{_NUMBER})"
    rf"|(?<![0-9A-Za-z/.\-])(?P<before>{_NUMBER}){_LABEL_TO_NUMBER}{_LABEL}",
    re.IGNORECASE,
)
_DASHED_DATE = re.compile(r"\d{1,2}\s*-\s*\d{1,2}\s*-\s*\d{2,4}|\d{4}\s*-\s*\d{1,2}\s*-\s*\d{1,2}")
_SHORTEST_IDENTIFIER = 5


def scrub_fields(
    fields: list[ReadField], personal_details: Iterable[str], listing_plate: str | None
) -> list[ReadField]:
    """Drop fields with private values and redact private spans in surviving quotes."""
    details = tuple(personal_details)
    identified_fields = [(field, nine_digit_chassis_number(field)) for field in fields]
    kept = [listing_plate] if listing_plate else []
    kept.extend(
        str(field.value)
        for field, chassis_number in identified_fields
        if chassis_number is None
        and field.status == FieldStatus.verified
        and field.name in {"plate", "vin", "vin_ending"}
    )
    return [
        field.model_copy(
            update={
                "quote": remove_personal_details(
                    field.quote, details, kept, chassis_number=chassis_number
                )
            }
        )
        for field, chassis_number in identified_fields
        if not private_spans(str(field.value), details, kept, chassis_number=chassis_number)
    ]


def nine_digit_chassis_number(field: ReadField) -> str | None:
    if field.name not in {"vin", "vin_ending"}:
        return None
    number = re.sub(r"[- ]", "", str(field.value))
    return number if re.fullmatch(r"[0-9]{9}", number) else None


def private_spans(
    text: str,
    personal_details: Iterable[str],
    kept_values: Iterable[str] = (),
    *,
    chassis_number: str | None = None,
) -> list[Span]:
    kept = _kept_spans(text, kept_values)
    chassis_spans = set(_kept_spans(text, [chassis_number])) if chassis_number else set()
    id_candidates = _listed_spans(text, personal_details) + _id_spans(text)
    id_candidates.extend(_labelled_number_spans(text))
    matches = [span for span in id_candidates if span not in chassis_spans]
    matches.extend(
        match.span()
        for pattern in (ISRAELI_PHONE, EMAIL, MONEY)
        for match in pattern.finditer(text)
    )
    return [
        (start, end)
        for start, end in matches
        if not any(left <= start and end <= right for left, right in kept)
    ]


def remove_personal_details(
    text: str,
    personal_details: Iterable[str],
    kept_values: Iterable[str],
    *,
    chassis_number: str | None = None,
) -> str:
    """`text` with each personal detail replaced by the removal mark of its script.
    `kept_values` (the plate, the VIN) are never removed, whatever separators they are
    written with."""
    spans = private_spans(text, personal_details, kept_values, chassis_number=chassis_number)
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
    """Choose the removal mark in the text's dominant script."""
    hebrew = len(_HEBREW_LETTER.findall(text))
    latin = len(_LATIN_LETTER.findall(text))
    return REMOVED_HEBREW if hebrew > latin else REMOVED_OTHER


def is_valid_israeli_id(digits: str) -> bool:
    """The ID check digit: digits weighted 1, 2, 1, 2 ..., each product's digits summed,
    the total a multiple of 10."""
    if len(digits) != 9 or not digits.isdecimal():
        return False
    total = 0
    for index, digit in enumerate(digits):
        product = int(digit) * (1 if index % 2 == 0 else 2)
        total += product // 10 + product % 10
    return total % 10 == 0


def _listed_spans(text: str, personal_details: Iterable[str]) -> list[Span]:
    spans: list[Span] = []
    for words in {tuple(detail.split()) for detail in personal_details} - {()}:
        pattern = r"\s+".join(re.escape(word) for word in words)
        spans.extend(match.span() for match in re.finditer(pattern, text))
    return spans


def _id_spans(text: str) -> list[Span]:
    return [
        match.span()
        for match in ISRAELI_ID.finditer(text)
        if is_valid_israeli_id(re.sub(r"\D", "", match.group()))
    ]


def _labelled_number_spans(text: str) -> list[Span]:
    spans: list[Span] = []
    for match in LABELLED_NUMBER.finditer(text):
        group = "after" if match["after"] is not None else "before"
        number = match[group]
        if len(re.sub(r"\D", "", number)) >= _SHORTEST_IDENTIFIER and not _DASHED_DATE.fullmatch(
            number
        ):
            spans.append(match.span(group))
    return spans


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


def _merged(spans: list[Span]) -> list[Span]:
    """Overlapping or touching spans become one, so a removal is never marked twice."""
    merged: list[Span] = []
    for start, end in sorted(spans):
        if merged and start <= merged[-1][1]:
            merged[-1] = (merged[-1][0], max(merged[-1][1], end))
        else:
            merged.append((start, end))
    return merged
