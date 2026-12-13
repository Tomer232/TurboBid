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
LETTER_OR_DIGIT_RUN = re.compile(r"[A-Za-z]+|[0-9]+")
QUOTE_LIMIT = 300
# What a glued text layer drops or moves (042 QC-1): whitespace, `: - – ( ) ,` and the
# left-to-right and right-to-left marks.
GLUE = re.compile(r"[\s:\-\u2013(),\u200e\u200f]")
IDENTIFIER_SPACES = " \t\u00a0\u2007\u2009\u202f"
IDENTIFIER_DASHES = "\u002d\u2010\u2011\u2012\u2013\u2212"
# Dates whose quote must print the date itself, so a label or an insurance year alone
# (`שנת ביטוח: 2026`) never verifies them (042 PC-3, 045 CY-1 and LQ-3).
DATE_PRINTED_IN_QUOTE = re.compile(
    r"validity_date|ownership_date|policy_period\.(?:from|to)|claims_period\.\d+\.(?:from|to)"
    r"|safety_repair\.date|service_visit\.\d+\.incident_date"
)
REPAIR_SCOPE = re.compile(r"service_visit\.\d+\.repair_scope")
# 051 findings: only wording that limits the work to the paint or surface supports a
# cosmetic-only scope. A price, a part name or a depreciation value never does.
COSMETIC_WORDING = (
    "קוסמטי",
    "שריט",
    "ליטוש",
    "פוליש",
    "צביעה",
    "תיקון צבע",
    "cosmetic",
    "scratch",
    "polish",
    "paint",
)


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
        if field.name.startswith(("claims_period.", "policy_period."))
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
            and quote_prints_value(field.name, normalised, field.quote)
            and field_quote_is_on_page(
                field, page_texts.get(field.page), allow_reordered=allow_reordered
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
        return "".join(c for c in value if not c.isspace() and c not in IDENTIFIER_DASHES)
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


def field_quote_is_on_page(
    field: ExtractedField, page_text: str | None, *, allow_reordered: bool
) -> bool:
    """VA-2 for one field. `allow_reordered` is set for a PDF text layer, which can store
    Latin runs out of order (037a) and glue words together (042 QC-1)."""
    kind = field_kind(field.name)
    if kind in (FieldKind.date, FieldKind.date_may_be_future):
        return quote_is_on_page(field.quote, page_text, allow_reordered=allow_reordered) or (
            allow_reordered and glued_quote_on_one_line(field.quote, page_text)
        )
    if kind not in (FieldKind.plate, FieldKind.vin):
        return quote_is_on_page(field.quote, page_text, allow_reordered=allow_reordered)
    identifier = normalise(kind, field.value)
    if page_text is None or not isinstance(identifier, str) or not identifier.isascii():
        return False
    if not 7 <= len(identifier) <= 17 or not identifier.isalnum() or len(field.quote) > QUOTE_LIMIT:
        return False
    if not quote_names_identifier(kind, identifier, field.quote):
        return False
    # A text layer can split the identifier or place the Hebrew label on its other side.
    if identifier_in_text(identifier, page_text):
        return allow_reordered or quote_is_on_page(field.quote, page_text)
    return (
        allow_reordered
        and kind == FieldKind.vin
        and not identifier.isdecimal()
        and normalise(kind, field.quote) == identifier
        and reordered_latin_quote(field.quote.strip(), page_text)
    )


def quote_names_identifier(kind: FieldKind, identifier: str, quote: str) -> bool:
    """A quote can hold a VIN out of order, as a PDF stores Latin runs (037a); the page must
    still hold the whole VIN (045 LQ-5)."""
    if identifier_in_text(identifier, quote):
        return True
    return kind == FieldKind.vin and any(
        identifier_in_text(form, quote) for form in reordered_vin_forms(identifier)
    )


def reordered_vin_forms(vin: str) -> set[str]:
    """The orders a VIN has been quoted in: its two halves swapped, or its letter and digit
    runs in reverse, as when `ABCDEFG12H3456789` is stored as `3456789H12ABCDEFG`."""
    rotations = {vin[split:] + vin[:split] for split in range(1, len(vin))}
    return rotations | {"".join(reversed(LETTER_OR_DIGIT_RUN.findall(vin)))}


def identifier_in_text(identifier: str, text: str) -> bool:
    spaces = f"[{IDENTIFIER_SPACES}]*"
    dash = f"[{re.escape(IDENTIFIER_DASHES)}]"
    separator = rf"{spaces}(?:{dash}{spaces})?"
    characters = separator.join(re.escape(char) for char in identifier)
    # A text layer glues a plate to the next field, as in "12345678M1"; only a digit ends it.
    touching = "[0-9]" if identifier.isdecimal() else "[A-Za-z0-9]"
    pattern = re.compile(
        rf"(?<!{touching}){characters}(?!{touching}|{spaces}{dash}{spaces}[A-Za-z0-9])",
        re.IGNORECASE | re.ASCII,
    )
    # A partial match inside a longer hyphenated number is not the identifier.
    prefix = re.compile(rf"[A-Za-z0-9]{spaces}{dash}{spaces}$")
    for match in pattern.finditer(text):
        before = text[: match.start()]
        if prefix.search(before) is not None:
            continue
        if identifier.isdecimal() and len(match[0]) > len(identifier):
            after = text[match.end() :]
            if (
                before.rstrip(IDENTIFIER_SPACES)[-1:].isdigit()
                or after.lstrip(IDENTIFIER_SPACES)[:1].isdigit()
            ):
                continue
        return True
    return False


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


def glued_quote_on_one_line(quote: str, page_text: str | None) -> bool:
    """042 QC-1: a text layer can drop the spaces between words and move a colon, hyphen or
    bracket, so a date quote is also looked for with those removed, inside one line."""
    wanted = without_glue(quote)
    if page_text is None or not wanted:
        return False
    return any(wanted in without_glue(line) for line in page_text.splitlines())


def without_glue(text: str) -> str:
    return GLUE.sub("", text)


def quote_prints_value(name: str, value: FieldValue, quote: str) -> bool:
    """A label alone, or a label beside another field's value, never verifies these fields
    (042 PC-3, 045 CY-1 and LQ-3). Plates and VINs get the same check with the page. A
    cosmetic-only repair scope needs cosmetic wording in its quote (051a A1)."""
    if DATE_PRINTED_IN_QUOTE.fullmatch(name):
        return quote_holds_date(quote, str(value))
    if name == "year":
        return re.search(rf"(?<!\d){value}(?!\d)", quote) is not None
    if name == "model":
        return collapse_whitespace(str(value)).casefold() in collapse_whitespace(quote).casefold()
    if REPAIR_SCOPE.fullmatch(name) and value == "cosmetic_only":
        return any(word in quote.casefold() for word in COSMETIC_WORDING)
    return True


def quote_holds_date(quote: str, iso_date: str) -> bool:
    """042 PC-3: the quote prints the field's own date, day first, with `/`, `.` or `-`.
    The ISO form of the same date counts as printed too."""
    parsed = parse_date(iso_date)
    if parsed is None:
        return False
    separator = r"[/.\-]"
    year = rf"(?:{parsed.year}|{parsed.year % 100:02d})"
    day_first = rf"0?{parsed.day}{separator}0?{parsed.month}{separator}{year}"
    printed = rf"(?<!\d)(?:{day_first}|{parsed.isoformat()})(?!\d)"
    return re.search(printed, quote) is not None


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
