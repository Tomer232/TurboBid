"""Validation of extracted fields, in code and never in the prompt (D-7, VA-1 to VA-4).

One pure function: the extracted fields and the page texts in, each field with its status
out. A field that fails a rule keeps its value as the model returned it and becomes
`unverified`; nothing is corrected. This module calls no model (AC-15).
"""

from __future__ import annotations

import re
from dataclasses import dataclass
from datetime import date

from agent.document_fields import ENUM_VALUES, FieldKind, field_kind
from agent.schemas import DocumentType, FieldStatus, ReadField

FieldValue = str | int | bool


@dataclass(frozen=True)
class ExtractedField:
    name: str
    value: FieldValue
    quote: str
    page: int


def validate_fields(
    document_type: DocumentType,
    fields: list[ExtractedField],
    page_texts: dict[int, str],
    today: date,
) -> list[ReadField]:
    """VA-1 and VA-2 for every field. A verified plate or VIN is returned normalised."""
    checked: list[ReadField] = []
    for field in fields:
        kind = field_kind(document_type, field.name)
        normalised = normalise(kind, field.value) if kind else None
        passes = (
            normalised is not None
            and value_is_valid(kind, normalised, today)
            and quote_is_on_page(field.quote, page_texts.get(field.page))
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
    if kind in (FieldKind.odometer, FieldKind.count, FieldKind.year):
        return value if isinstance(value, int) and not isinstance(value, bool) else None
    if kind == FieldKind.flag:
        return value if isinstance(value, bool) else None
    if not isinstance(value, str):
        return None
    if kind == FieldKind.plate:
        return re.sub(r"[\s-]", "", value)
    if kind == FieldKind.vin:
        return re.sub(r"[^A-Za-z0-9]", "", value).upper()
    return value.strip()


def value_is_valid(kind: FieldKind, value: FieldValue, today: date) -> bool:
    match kind:
        case FieldKind.plate:
            return re.fullmatch(r"[0-9]{7,8}", str(value)) is not None
        case FieldKind.vin:
            return len(str(value)) == 17
        case FieldKind.date:
            parsed = parse_date(str(value))
            return parsed is not None and parsed <= today
        case FieldKind.date_may_be_future:
            return parse_date(str(value)) is not None
        case FieldKind.odometer:
            return int(value) > 0
        case FieldKind.count:
            return int(value) >= 0
        case FieldKind.year:
            return 1900 <= int(value) <= today.year + 1
        case FieldKind.damage_type | FieldKind.finding:
            return value in ENUM_VALUES[kind]
        case FieldKind.flag:
            return True
        case FieldKind.text:
            return value != ""


def parse_date(value: str) -> date | None:
    try:
        return date.fromisoformat(value) if re.fullmatch(r"\d{4}-\d{2}-\d{2}", value) else None
    except ValueError:
        return None


def quote_is_on_page(quote: str, page_text: str | None) -> bool:
    """VA-2: the quote appears word for word in its page, whitespace normalised."""
    if page_text is None:
        return False
    wanted = collapse_whitespace(quote)
    return wanted != "" and wanted in collapse_whitespace(page_text)


def collapse_whitespace(text: str) -> str:
    return " ".join(text.split())
