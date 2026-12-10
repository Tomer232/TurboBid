"""Find and remove private details in text (037a SC-1 to SC-3, 042 PI-2, 043 GD-1 to GD-3).

Pure code: no I/O and no model, so the same text always gives the same result. Two rule sets
share one copy of each pattern:

- `scrub_spans` is what the document reader removes from catalogue fields and quotes.
- `guard_text` is the buyer boundary (D-17): the reader's rules, plus a person's details
  after their label, VINs and labelled amounts. It runs wherever text leaves toward a buyer
  or a model.
"""

from __future__ import annotations

import re
from collections.abc import Iterable

REMOVED_HEBREW = "[הוסר]"
REMOVED_OTHER = "[removed]"
Span = tuple[int, int]

_HEBREW_LETTER = re.compile(r"[א-ת]")
_LATIN_LETTER = re.compile(r"[A-Za-z]")

# A number glued to a Latin letter or digit is part of something longer, such as a VIN.
_NOT_AFTER = r"(?<![0-9A-Za-z+])"
_NOT_BEFORE = r"(?![0-9A-Za-z])"

# Eight-digit IDs are not padded: eight digits are also how plates and invoices are written.
# Digits that run on after a separator belong to a longer number, and after `/` to a tyre
# size, a fraction or a dimension, such as the `235` of `123456 235/50 R19`.
ISRAELI_ID = re.compile(rf"{_NOT_AFTER}(?<!\d[- ])\d(?:[- ]?\d){{8}}{_NOT_BEFORE}(?![- /]\d)")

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

# GD-2.4: after a person label, the value up to the end of the line, the next `|` or 40
# characters. A Hebrew label may carry a one-letter prefix (ו, ל, ה ...). English labels
# that are also ordinary words (owner, driver, insured, address) count only before a colon.
_HEBREW_PERSON_LABEL = (
    r"(?<![א-ת])[לבהמוש]?(?:"
    r"שם המבוטח|שם הלקוח|שם בעל הרכב|שם הבעלים|שם הנהג|שם פרטי|שם משפחה|שם(?=\s*:)|"
    r"בעל הפוליסה|נהג מורשה|כתובת|רחוב|מיקוד|תאריך לידה|ת\. ?לידה|"
    r"ת\. ?ז\.?|ת[\"״]ז|תעודת זהות|מספר זהות|רישיון נהיגה|רשיון נהיגה"
    r")(?![א-ת])"
)
# "Garage name:" and the like name a business, which is not private (GD-3).
_BUSINESS_BEFORE_NAME = "".join(
    rf"(?<!{word} )" for word in ("garage", "company", "insurer", "station", "dealer", "business")
)
_ENGLISH_PERSON_LABEL = (
    rf"\b{_BUSINESS_BEFORE_NAME}"
    r"(?:name|insured|policy ?holder|owner|driver|address|street|date of birth|DOB|ID)(?=[ \t]*:)"
    r"|\b(?:policy ?holder|date of birth|DOB|ID no\.?|ID number|driving licen[cs]e"
    r"|driver['’]s licen[cs]e)(?![A-Za-z])"
)
PERSON_VALUE = re.compile(
    rf"(?:{_HEBREW_PERSON_LABEL}|{_ENGLISH_PERSON_LABEL})"
    r"[ \t:#.\-–]*(?:\|[ \t]*)?(?P<value>[^\n|]{1,40})",
    re.IGNORECASE,
)

# GD-2.5: any 17-character VIN, and a chassis number after its label. A chassis number has
# a digit, so the inspection heading "שלדה ומרכב" keeps its second word.
VIN = re.compile(
    r"(?<![0-9A-Za-z])(?=[0-9A-Z]*[A-Z])(?=[A-Z]*[0-9])[A-HJ-NPR-Z0-9]{17}(?![0-9A-Za-z])"
)
CHASSIS_NUMBER = re.compile(
    r"(?:מספר שלדה|(?<![א-ת])שלדה(?![א-ת])|\bVIN\b|\bchassis\b)(?:[ \t:#.\-–]|no\.?)*"
    r"(?P<value>(?=[0-9A-Za-z-]*[0-9])[0-9A-Za-z][0-9A-Za-z-]{4,})",
    re.IGNORECASE,
)

# GD-7: an amount after a price label, also when it is printed without a currency.
# A number followed by "km" is an odometer reading and one followed by `/` a date.
_KILOMETRES = r'(?:km|ק["״]?מ)'
_MONEY_LABEL = (
    r"(?:(?<![א-ת])(?:סה[\"״]כ|מחיר|עלות|פרמיה|לתשלום|מע[\"״]מ|סכום|השתתפות עצמית)(?![א-ת])"
    r"|\b(?:total|price|cost|premium|amount|VAT|excess|deductible)\b)"
)
LABELLED_AMOUNT = re.compile(
    rf"{_MONEY_LABEL}"
    rf"(?:(?!{_KILOMETRES})[^\n|0-9]){{0,20}}?(?P<value>\d[\d,.]*+)(?![/\-]\d|\s*{_KILOMETRES})",
    re.IGNORECASE,
)
# GD-7: a table prints its money labels once, in the header row, and its amounts in the
# cells below without a currency.
MONEY_HEADER = re.compile(rf"{_MONEY_LABEL}|{_CURRENCY}", re.IGNORECASE)
_TABLE_NUMBER = re.compile(r"\d[\d,.]*")

SHORTEST_TERM = 3


def guard_text(
    text: str, private_terms: Iterable[str] = (), kept_values: Iterable[str] = ()
) -> str:
    """GD-1: `text` with every private span replaced by the removal mark of its script.

    `private_terms` are the listing's stored private terms (and its VIN); `kept_values` (the
    listing's plate) are never removed unless they sit inside a removed span."""
    return masked(text, guard_spans(text, private_terms, kept_values))


def guard_spans(text: str, private_terms: Iterable[str], kept_values: Iterable[str]) -> list[Span]:
    candidates = _term_spans(text, private_terms) + _pattern_spans(text)
    candidates += _value_spans(PERSON_VALUE, text) + _value_spans(CHASSIS_NUMBER, text)
    candidates += _value_spans(LABELLED_AMOUNT, text) + _table_money_spans(text)
    candidates += [match.span() for match in VIN.finditer(text)]
    return _outside(candidates, _kept_spans(text, kept_values))


def scrub_spans(
    text: str,
    personal_details: Iterable[str],
    kept_values: Iterable[str] = (),
    *,
    chassis_number: str | None = None,
) -> list[Span]:
    """What the document reader removes (037a SC-1, 042 PI-2): listed details, IDs, phones,
    emails, money and labelled identifiers. A nine-digit chassis number the reader verified
    is not an ID."""
    chassis_spans = set(_kept_spans(text, [chassis_number])) if chassis_number else set()
    candidates = [
        span
        for span in _term_spans(text, personal_details) + _pattern_spans(text)
        if span not in chassis_spans
    ]
    return _outside(candidates, _kept_spans(text, kept_values))


def masked(text: str, spans: list[Span]) -> str:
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


def _pattern_spans(text: str) -> list[Span]:
    spans = [
        match.span()
        for match in ISRAELI_ID.finditer(text)
        if is_valid_israeli_id(re.sub(r"\D", "", match.group()))
    ]
    spans += _labelled_number_spans(text)
    spans += [
        match.span()
        for pattern in (ISRAELI_PHONE, EMAIL, MONEY)
        for match in pattern.finditer(text)
    ]
    return spans


def _term_spans(text: str, terms: Iterable[str]) -> list[Span]:
    """GD-2.1: each term in any case, across any whitespace. A term that is one run of
    letters and digits holding a digit (an ID, a policy number, a VIN) is also found with
    hyphens or spaces between its characters."""
    spans: list[Span] = []
    for term in {" ".join(term.split()) for term in terms}:
        if len(term) < SHORTEST_TERM:
            continue
        pattern = r"\s+".join(re.escape(word) for word in term.split())
        compact = re.sub(r"[- ]", "", term)
        if compact.isalnum() and any(char.isdigit() for char in compact):
            pattern = rf"{pattern}|{_separated(compact)}"
        spans += [match.span() for match in re.finditer(pattern, text, re.IGNORECASE)]
    return spans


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


def _value_spans(pattern: re.Pattern[str], text: str) -> list[Span]:
    """The `value` group of each match, without the spaces it ends with."""
    spans = []
    for match in pattern.finditer(text):
        start, end = match.span("value")
        end = start + len(match["value"].rstrip())
        if end > start:
            spans.append((start, end))
    return spans


def _table_money_spans(text: str) -> list[Span]:
    """GD-7: the numbers in each table cell whose column header names money or a currency.
    A table starts at a line holding `|`, which is its header, and ends at a blank line. A line
    without `|` inside it is a section label, such as "basic covers:", and the columns carry
    on below it."""
    spans: list[Span] = []
    money_columns: set[int] = set()
    in_table = False
    line_start = 0
    for line in text.splitlines(keepends=True):
        if not line.strip():
            in_table = False
        elif "|" in line and not in_table:
            in_table = True
            cells = enumerate(_table_cells(line))
            money_columns = {column for column, (_, cell) in cells if MONEY_HEADER.search(cell)}
        elif "|" in line:
            for column, (cell_start, cell) in enumerate(_table_cells(line)):
                if column in money_columns:
                    start = line_start + cell_start
                    spans += [
                        (start + number.start(), start + number.end())
                        for number in _TABLE_NUMBER.finditer(cell)
                    ]
        line_start += len(line)
    return spans


def _table_cells(line: str) -> list[tuple[int, str]]:
    """Each cell of a table row with where it starts in the line. A row may be written with
    or without its outer `|`, so the empty cell outside each one is dropped."""
    cells: list[tuple[int, str]] = []
    cell_start = 0
    for cell in line.split("|"):
        cells.append((cell_start, cell))
        cell_start += len(cell) + 1
    if not cells[0][1].strip():
        cells = cells[1:]
    if cells and not cells[-1][1].strip():
        cells = cells[:-1]
    return cells


def _kept_spans(text: str, kept_values: Iterable[str]) -> list[Span]:
    """Where the kept values stand in `text`, written with or without separators: the plate
    `1234567` is found as `12-345-67` and a kept price `189900` as `189,900 ₪` or `₪189900`
    (GD-7). Digits just before or after it, even across a separator, mean it is part of a
    longer number, such as a phone number."""
    spans: list[Span] = []
    for value in kept_values:
        characters = "".join(char for char in value if char.isalnum())
        if not characters:
            continue
        written = rf"(?:{_CURRENCY}\s*)?{_separated(characters, '[-., ]')}(?:\s*{_CURRENCY})?"
        whole = rf"(?<![0-9A-Za-z])(?<!\d[-., ]){written}(?![0-9A-Za-z])(?![-., ]\d)"
        spans += [match.span() for match in re.finditer(whole, text, re.IGNORECASE)]
    return spans


def _separated(characters: str, separator: str = "[- ]") -> str:
    return f"{separator}?".join(re.escape(char) for char in characters)


def _outside(spans: list[Span], kept: list[Span]) -> list[Span]:
    return [
        (start, end)
        for start, end in spans
        if not any(left <= start and end <= right for left, right in kept)
    ]


def _merged(spans: list[Span]) -> list[Span]:
    """Overlapping or touching spans become one, so a removal is never marked twice."""
    merged: list[Span] = []
    for start, end in sorted(spans):
        if merged and start <= merged[-1][1]:
            merged[-1] = (merged[-1][0], max(merged[-1][1], end))
        else:
            merged.append((start, end))
    return merged
