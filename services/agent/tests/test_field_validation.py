"""Validation in code: D-7, VA-1 to VA-4 (AC-5, AC-6, AC-15). No mocks: the function is pure."""

from __future__ import annotations

import ast
from datetime import date
from pathlib import Path

import pytest
from agent import field_validation
from agent.field_validation import ExtractedField, validate_fields
from agent.schemas import DocumentType

pytestmark = pytest.mark.nodb

TODAY = date(2026, 12, 3)


def check(document_type: DocumentType, name: str, value, quote: str, page_text: str):
    (checked,) = validate_fields(
        document_type, [ExtractedField(name, value, quote, 1)], {1: page_text}, TODAY
    )
    return checked


# (type, field, value, verified). Each value is quoted as written, so only VA-1 decides.
VALUE_CASES = [
    (DocumentType.claims_report, "plate", "1234567", True),
    (DocumentType.claims_report, "plate", "12345678", True),
    (DocumentType.claims_report, "plate", "123456", False),
    (DocumentType.claims_report, "plate", "12A4567", False),
    (DocumentType.inspection_report, "vin", "WVWZZZ1KZAW123456", True),
    (DocumentType.inspection_report, "vin", "WVWZZZ1KZAW12345", False),
    (DocumentType.inspection_report, "date", "2026-12-03", True),
    (DocumentType.inspection_report, "date", "2026-12-04", False),
    (DocumentType.inspection_report, "date", "2026-02-30", False),
    (DocumentType.inspection_report, "date", "03/12/2026", False),
    (DocumentType.inspection_report, "odometer", 123456, True),
    (DocumentType.inspection_report, "odometer", -5, False),
    (DocumentType.inspection_report, "odometer", 0, False),
    (DocumentType.inspection_report, "odometer", "123,456", False),
    (DocumentType.claims_report, "claims_count", 0, True),
    (DocumentType.claims_report, "claims_count", -1, False),
    (DocumentType.claims_report, "claim.1.damage_type", "total_loss", True),
    (DocumentType.claims_report, "claim.1.damage_type", "flood", False),
    (DocumentType.inspection_report, "finding.brakes", "minor", True),
    (DocumentType.inspection_report, "finding.brakes", "worn", False),
    (DocumentType.vehicle_licence, "lien_remark", True, True),
    (DocumentType.vehicle_licence, "lien_remark", "yes", False),
    (DocumentType.vehicle_licence, "year", 2019, True),
    (DocumentType.vehicle_licence, "year", 1850, False),
    (DocumentType.vehicle_licence, "validity_date", "2027-05-01", True),
    (DocumentType.lien_report, "active_pledges", True, False),
]


@pytest.mark.parametrize(("document_type", "name", "value", "verified"), VALUE_CASES)
def test_ac5_validation_table(document_type, name, value, verified):
    """AC-5 / VA-1: a failing field comes back `unverified` with the value unchanged; a
    valid one comes back `verified`."""
    quote = f"{name}: {value}"
    checked = check(document_type, name, value, quote, f"Header\n{quote}\nFooter")

    assert checked.status == ("verified" if verified else "unverified")
    if not verified:
        assert checked.value == value


def test_ac5_vin_with_spaces_and_dashes_normalises_to_17_characters():
    """AC-5: a VIN with spaces and dashes that normalises to 17 characters is verified; the
    verified value is the normalised VIN, as listing-service compares it (006a E-3)."""
    checked = check(
        DocumentType.inspection_report,
        "vin",
        "wvw zzz-1kz aw1 23456",
        "VIN: wvw zzz-1kz aw1 23456",
        "VIN: wvw zzz-1kz aw1 23456",
    )
    assert checked.status == "verified"
    assert checked.value == "WVWZZZ1KZAW123456"


def test_ac5_plate_with_dashes_is_verified_as_digits():
    """VA-1: a plate is 7 or 8 digits after normalisation; plates are kept as digits."""
    checked = check(DocumentType.lien_report, "plate", "12-345-67", "12-345-67", "Plate 12-345-67")
    assert (checked.status, checked.value) == ("verified", "1234567")


def test_ac6_quote_on_its_page_is_verified_and_elsewhere_is_not():
    """AC-6 / VA-2: the quote must be word for word on its page."""
    page = "Testing station Ramat Gan\nOdometer: 123456 km"
    on_page = check(DocumentType.inspection_report, "odometer", 123456, "Odometer: 123456", page)
    not_on_page = check(DocumentType.inspection_report, "odometer", 123456, "Odometer: 99", page)

    assert on_page.status == "verified"
    assert not_on_page.status == "unverified"
    assert not_on_page.value == 123456


def test_ac6_whitespace_differences_do_not_fail_the_quote():
    """AC-6: line breaks, tabs and repeated spaces are normalised on both sides."""
    page = "Odometer:\n\t 123456   km"
    checked = check(
        DocumentType.inspection_report, "odometer", 123456, "  Odometer: 123456 km ", page
    )
    assert checked.status == "verified"


def test_ac6_quote_on_another_page_or_a_missing_page_is_unverified():
    """VA-2: the quote is checked against the page the model named, not the whole file."""
    fields = [
        ExtractedField("odometer", 123456, "Odometer: 123456", 2),
        ExtractedField("plate", "1234567", "Plate 1234567", 9),
    ]
    pages = {1: "Odometer: 123456", 2: "Signature", 3: "Plate 1234567"}
    checked = validate_fields(DocumentType.garage_invoice, fields, pages, TODAY)
    assert [f.status for f in checked] == ["unverified", "unverified"]


def test_ac18_validity_date_ahead_is_verified_and_inspection_date_ahead_is_not():
    """AC-18 / VA-1: `validity_date` and `period_to` only have to parse; other dates must
    not be in the future."""
    two_years_ahead = "2028-12-03"
    licence = check(
        DocumentType.vehicle_licence, "validity_date", two_years_ahead, "2028-12-03", "2028-12-03"
    )
    period_end = check(
        DocumentType.claims_report, "period_to", two_years_ahead, "2028-12-03", "2028-12-03"
    )
    inspection = check(
        DocumentType.inspection_report, "date", two_years_ahead, "2028-12-03", "2028-12-03"
    )
    assert (licence.status, period_end.status, inspection.status) == (
        "verified",
        "verified",
        "unverified",
    )


def test_va4_empty_quote_is_unverified():
    checked = check(DocumentType.garage_invoice, "garage_name", "Garage", "", "Garage")
    assert checked.status == "unverified"


def test_ac15_validation_imports_no_bedrock_client():
    """AC-15 / VA-4: the validation module imports nothing that can call a model."""
    source = Path(field_validation.__file__).read_text(encoding="utf-8")
    imported = set()
    for node in ast.walk(ast.parse(source)):
        if isinstance(node, ast.Import):
            imported.update(alias.name for alias in node.names)
        elif isinstance(node, ast.ImportFrom):
            imported.add(node.module or "")
    forbidden = {"boto3", "botocore", "agent.bedrock", "agent.document_model", "langfuse"}
    assert not {m for m in imported if any(m.startswith(f) for f in forbidden)}
