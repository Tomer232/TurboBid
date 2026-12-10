"""Remove private details from catalogue fields and quotes (037a SC-1 to SC-3). The patterns
live in tb_common.private_text, shared with the buyer guard (043 GD-1)."""

from __future__ import annotations

import re
from collections.abc import Iterable

from tb_common.private_text import Span, is_valid_israeli_id, masked, scrub_spans

from agent.schemas import FieldStatus, ReadField

__all__ = ["is_valid_israeli_id", "private_spans", "remove_personal_details", "scrub_fields"]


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
    return scrub_spans(text, personal_details, kept_values, chassis_number=chassis_number)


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
    return masked(
        text, private_spans(text, personal_details, kept_values, chassis_number=chassis_number)
    )
