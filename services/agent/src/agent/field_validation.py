"""Validation of extracted fields, in code and never in the prompt (D-7, VA-1 to VA-4).

One pure function takes extracted fields and page texts and returns bounded catalogue
fields with verification statuses. This module calls no model (AC-16).
"""

from __future__ import annotations

import re
import unicodedata
from dataclasses import dataclass
from datetime import date

from agent.document_fields import ENUM_VALUES, SHORT_TEXT_LIMIT, TEXT_LIMITS, FieldKind, field_kind
from agent.schemas import FieldStatus, ReadField

FieldValue = str | int | bool
LATIN_RUN = re.compile(r"[A-Za-z0-9]+")
QUOTE_LIMIT = 300


@dataclass(frozen=True)
class ExtractedField:
    name: str
    value: FieldValue
    quote: str
    page: int


def validate_fields(
    fields: list[ExtractedField],
    page_texts: dict[int, str],
    today: date,
    *,
    allow_reordered: bool = False,
) -> list[ReadField]:
    """VA-1 and VA-2 for every field. A verified plate or VIN is returned normalised."""
    starts = {
        field.name.removesuffix(".from"): parse_date(field.value.strip())
        for field in fields
        if field.name.startswith("claims_period.")
        and field.name.endswith(".from")
        and isinstance(field.value, str)
    }
    checked: list[ReadField] = []
    for field in fields:
        kind = field_kind(field.name)
        if kind is None or len(field.quote) > QUOTE_LIMIT:
            continue
        if kind == FieldKind.short_text and len(str(field.value)) > SHORT_TEXT_LIMIT:
            continue
        normalised = normalise(kind, field.value)
        start = starts.get(field.name.removesuffix(".to"))
        end = parse_date(str(normalised)) if start is not None else None
        passes = (
            normalised is not None
            and value_is_valid(kind, normalised, today)
            and (start is None or (end is not None and end >= start))
            and quote_is_on_page(
                field.quote, page_texts.get(field.page), allow_reordered=allow_reordered
            )
        )
        checked.append(
            ReadField(
                name=field.name,
                value=normalised if passes else field.value,
                quote=field.quote,
                page=field.page,
                status=FieldStatus.verified if passes else FieldStatus.unverified,
            )
        )
    return checked


def normalise(kind: FieldKind, value: FieldValue) -> FieldValue | None:
    """Plates keep digits only; VINs are upper-cased without anything but letters and
    digits (006a E-3). None when the value is of the wrong JSON type for its kind."""
    if kind in (FieldKind.odometer, FieldKind.count, FieldKind.year, FieldKind.percent):
        return value if isinstance(value, int) and not isinstance(value, bool) else None
    if not isinstance(value, str):
        return None
    if kind == FieldKind.plate:
        return re.sub(r"[\s-]", "", value)
    if kind in (FieldKind.vin, FieldKind.vin_ending):
        return re.sub(r"[^A-Za-z0-9]", "", value).upper()
    return value.strip()


def value_is_valid(kind: FieldKind, value: FieldValue, today: date) -> bool:
    if kind in ENUM_VALUES:
        return value in ENUM_VALUES[kind]
    if kind in TEXT_LIMITS:
        return 0 < len(str(value)) <= TEXT_LIMITS[kind]
    match kind:
        case FieldKind.plate:
            return re.fullmatch(r"[0-9]{7,8}", str(value)) is not None
        case FieldKind.vin:
            return len(str(value)) == 17
        case FieldKind.vin_ending:
            return 5 <= len(str(value)) <= 16
        case FieldKind.date:
            parsed = parse_date(str(value))
            return parsed is not None and parsed <= today
        case FieldKind.date_may_be_future:
            return parse_date(str(value)) is not None
        case FieldKind.odometer:
            return int(value) > 0
        case FieldKind.count:
            return int(value) >= 0
        case FieldKind.percent:
            return 0 <= int(value) <= 100
        case FieldKind.year:
            return 1900 <= int(value) <= today.year + 1
        case FieldKind.text | FieldKind.short_text:
            return value != ""
    return False


def parse_date(value: str) -> date | None:
    try:
        return date.fromisoformat(value) if re.fullmatch(r"\d{4}-\d{2}-\d{2}", value) else None
    except ValueError:
        return None


def quote_is_on_page(quote: str, page_text: str | None, *, allow_reordered: bool = False) -> bool:
    """VA-2: match exact text first, then account for Latin runs reordered by a PDF."""
    if page_text is None:
        return False
    wanted = collapse_whitespace(quote)
    if not wanted:
        return False
    if wanted in collapse_whitespace(page_text):
        return True
    return (
        allow_reordered and len(quote) <= QUOTE_LIMIT and reordered_latin_quote(wanted, page_text)
    )


def reordered_latin_quote(quote: str, page_text: str) -> bool:
    runs = LATIN_RUN.findall(quote)
    if (
        not 1 <= len(runs) <= 2
        or not all(layout_separator(char) for char in LATIN_RUN.sub("", quote))
        or quote_is_date(quote)
    ):
        return False
    expected = "".join(runs)
    return any(
        adjacent_runs_match(expected, line) or swapped_punctuated_pair(quote, line)
        for line in page_text.splitlines()
    )


def quote_is_date(quote: str) -> bool:
    try:
        date.fromisoformat(quote)
        return True
    except ValueError:
        pass
    # Day-first dates with punctuation already have three runs.
    return len(quote) == 8 and parse_date(f"{quote[4:]}-{quote[2:4]}-{quote[:2]}") is not None


def adjacent_runs_match(expected: str, line: str) -> bool:
    previous = None
    for run in LATIN_RUN.finditer(line):
        if run[0] == expected:
            return True
        if (
            previous is not None
            and (previous[0] + run[0] == expected or run[0] + previous[0] == expected)
            and all(layout_separator(char) for char in line[previous.end() : run.start()])
        ):
            return True
        previous = run
    return False


def swapped_punctuated_pair(quote: str, page_text: str) -> bool:
    # The punctuation can travel with a run, as when "Q-3" is stored as "-3Q".
    pair = re.fullmatch(r"([A-Za-z0-9]+)\s*([^\w\s]+)\s*([A-Za-z0-9]+)", quote)
    if pair is None:
        return False
    first, separator, second = pair.groups()
    swapped = rf"{re.escape(separator)}\s*{second}\s*{first}"
    return re.search(rf"(?<![A-Za-z0-9]){swapped}(?![A-Za-z0-9])", page_text) is not None


def layout_separator(char: str) -> bool:
    return char.isspace() or unicodedata.category(char).startswith("P")


def collapse_whitespace(text: str) -> str:
    return " ".join(text.split())
