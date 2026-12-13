"""Pure catalogue validation (037a VA-1, VA-2, VA-4, AC-15, AC-16)."""

from __future__ import annotations

import ast
from datetime import date
from pathlib import Path

import pytest
from agent import field_validation, personal_details
from agent.document_fields import FieldKind
from agent.field_validation import ExtractedField, FieldValue, normalise, validate_fields
from agent.schemas import ReadField

pytestmark = pytest.mark.nodb
TODAY = date(2026, 12, 9)


def check(name: str, value: FieldValue, quote: str, page_text: str) -> ReadField:
    (checked,) = validate_fields([ExtractedField(name, value, quote, 1)], {1: page_text}, TODAY)
    return checked


@pytest.mark.parametrize(
    ("name", "value", "verified"),
    [
        ("plate", "1234567", True),
        ("plate", "12345678", True),
        ("plate", "123456", False),
        ("plate", "12A4567", False),
        ("vin", "WVWZZZ1KZAW123456", True),
        ("vin", "WVWZZZ1KZAW12345", False),
        ("vin_ending", "12345", True),
        ("vin_ending", "WVWZZZ1KZAW123456", False),
        ("vin_ending", "1234", False),
        ("inspection.date", "2026-12-09", True),
        ("inspection.date", "2026-02-30", False),
        ("inspection.date", "03/12/2026", False),
        ("odometer", 123456, True),
        ("inspection.odometer", -5, False),
        ("service_visit.1.odometer", 0, False),
        ("odometer", "123,456", False),
        ("claims_period.1.claims_count", 0, True),
        ("claims_period.1.claims_count", -1, False),
        ("claims_period.1.claims_count", True, False),
        ("claims_period.1.basis", "previous_insurer_letter", True),
        ("claims_period.1.basis", "seller_estimate", False),
        ("claim.1.damage_type", "total_loss", True),
        ("claim.1.damage_type", "flood", False),
        ("claim.1.loss_of_value_percent", 100, True),
        ("claim.1.loss_of_value_percent", 101, False),
        ("inspection.finding.brakes", "minor", True),
        ("inspection.finding.brakes", "worn", False),
        ("service_visit.1.kind", "body_repair", True),
        ("service_visit.1.kind", "bodywork", False),
        ("year", 2019, True),
        ("year", 1850, False),
        ("use", "private", True),
        ("use", "unknown", False),
        ("service_visit.1.work", "a" * 200, True),
        ("service_visit.1.work", "a" * 201, False),
        ("equipment.1", "a" * 80, True),
        ("equipment.1", "a" * 81, False),
        ("note.1", "a" * 200, True),
        ("note.1", "a" * 201, False),
    ],
)
def test_va1_validation_table(name: str, value: FieldValue, verified: bool) -> None:
    quote = str(value)
    checked = check(name, value, quote, f"Header\n{quote}\nFooter")
    assert (checked.status, checked.value) == ("verified" if verified else "unverified", value)


@pytest.mark.parametrize(
    ("name", "raw", "normalised"),
    [
        ("vin", "wvw zzz-1kz aw1 23456", "WVWZZZ1KZAW123456"),
        ("vin_ending", "w1 23456", "W123456"),
        ("plate", "12-345-67", "1234567"),
    ],
)
def test_va1_identifiers_are_normalised(name: str, raw: str, normalised: str) -> None:
    checked = check(name, raw, raw, f"{name}: {raw}")
    assert (checked.status, checked.value) == ("verified", normalised)


@pytest.mark.parametrize(
    ("quote", "page", "status"),
    [
        ("  Odometer: 123456 km ", "Odometer:\n\t 123456   km", "verified"),
        ("Odometer: 99", "Odometer: 123456", "unverified"),
        ("", "Odometer: 123456", "unverified"),
        ("X" * 300, "X" * 300, "verified"),
    ],
)
def test_va2_quote_must_be_present_and_short(quote: str, page: str, status: str) -> None:
    checked = check("odometer", 123456, quote, page)
    assert (checked.status, checked.value) == (status, 123456)


def test_va2_long_quote_is_dropped() -> None:
    quote = "X" * 301
    fields = [ExtractedField("odometer", 123456, quote, 1)]
    assert validate_fields(fields, {1: quote}, TODAY) == []


@pytest.mark.parametrize(
    "name",
    [
        "make",
        "model",
        "colour",
        "claims_period.1.insurer",
        "service_visit.1.garage_name",
        "inspection.station_name",
    ],
)
def test_va1_long_free_text_value_is_dropped(name: str) -> None:
    value = "X" * 81
    fields = [ExtractedField(name, value, value, 1)]
    assert validate_fields(fields, {1: value}, TODAY) == []
    assert check(name, value[:80], value[:80], value).status == "verified"


def test_va2_quote_on_another_page_or_a_missing_page_is_unverified() -> None:
    fields = [
        ExtractedField("odometer", 123456, "Odometer: 123456", 2),
        ExtractedField("plate", "1234567", "Plate 1234567", 9),
    ]
    pages = {1: "Odometer: 123456", 2: "Signature", 3: "Plate 1234567"}
    assert [field.status for field in validate_fields(fields, pages, TODAY)] == ["unverified"] * 2


@pytest.mark.parametrize(
    ("name", "value", "quote", "page_text", "status"),
    [
        ("plate", "12345678", "מספר רכב: 123-45-678", "12345678 :בכר רפסמ", "verified"),
        ("plate", "12345678", "12345678", "בכר רפסמ: 123 45 678", "verified"),
        (
            "vin",
            "TESTVIN0000000001",
            "מספר שלדה: TESTVIN0000000001",
            "TESTVIN-0000000001 הדלש רפסמ",
            "verified",
        ),
        ("plate", "12345678", "מספר רכב: 123-45-678", "12345478 :בכר רפסמ", "unverified"),
        ("plate", "12345678", "12345478", "12345478", "unverified"),
        ("plate", "12345678", "12345678", "012345678", "unverified"),
        ("plate", "12345678", "12345678", "0-123-45-678", "unverified"),
        ("plate", "12345678", "12345678", "0 123 45 678", "unverified"),
        ("plate", "12345678", "12345678", "123\n45 678", "unverified"),
        ("plate", "12345678", "12345678", "45 678 123", "unverified"),
    ],
)
def test_041_ac4_vehicle_identifiers_in_a_text_layer(
    name: str, value: str, quote: str, page_text: str, status: str
) -> None:
    (checked,) = validate_fields(
        [ExtractedField(name, value, quote, 1)], {1: page_text}, TODAY, allow_reordered=True
    )
    assert (checked.status, checked.value, checked.quote) == (status, value, quote)


GLUED_LICENCE_PAGE = "12345678M1פרטי נוסעים04/08/2024\n12345678-24-0\nמספר רשומה 12345678-24-00"


@pytest.mark.parametrize(
    ("page_text", "status"),
    [
        (GLUED_LICENCE_PAGE, "verified"),
        ("פרטי12345678M1", "verified"),
        ("12345678-24-0\n12345678-24-00", "unverified"),
        ("123456781M1פרטי נוסעים", "unverified"),
        ("912345678M1פרטי נוסעים", "unverified"),
        ("12345478M1פרטי נוסעים", "unverified"),
    ],
)
def test_041_wc4_plate_glued_to_a_neighbouring_field(page_text: str, status: str) -> None:
    for allow_reordered in (False, True):
        (checked,) = validate_fields(
            [ExtractedField("plate", "12345678", "12345678", 1)],
            {1: page_text},
            TODAY,
            allow_reordered=allow_reordered,
        )
        assert checked.status == status


@pytest.mark.parametrize(
    ("quote", "stored", "status"),
    [
        ("Q-3", "-3Q", "verified"),
        ("Q-3", "Q   3", "verified"),
        ("Q-3", "-3\nQ", "unverified"),
        ("Q-3", "3B", "unverified"),
        ("Q-3", "3Q", "unverified"),
        ("Q-3", "3 טקסט Q", "unverified"),
        ("WVWZZZ1KZAW123456", "KZAW123456 WVWZZZ1", "verified"),
        ("WVWZZZ1KZAW123456", "KZAW123456WVWZZZ1", "unverified"),
        ("WVWZZZ1KZAW123456", "KZA WVWZZZ1 W123456", "unverified"),
        ("1234567", "3456712", "unverified"),
        ("120000", "000120", "unverified"),
        ("2020 0", "2019 0\n2020 1", "unverified"),
        (
            "01/01/2020 31/12/2020 0",
            "01/01/2019 31/12/2019 0\n01/01/2020 31/12/2020 1",
            "unverified",
        ),
        ("A B C", "C A B", "unverified"),
        ("15/03/2022", "2022/15/03", "unverified"),
        ("20220315", "0315 2022", "unverified"),
        ("15032022", "2022 1503", "unverified"),
        ("שלדה Q-3", "שלדה -3Q", "unverified"),
    ],
)
def test_va2_pdf_reordering_preserves_all_characters(quote: str, stored: str, status: str) -> None:
    (checked,) = validate_fields(
        [ExtractedField("equipment.1", "Qualified alarm", quote, 1)],
        {1: stored},
        TODAY,
        allow_reordered=True,
    )
    assert checked.status == status


@pytest.mark.parametrize(
    ("name", "status"),
    [
        ("validity_date", "verified"),
        ("claims_period.1.to", "verified"),
        ("claims_period.1.from", "unverified"),
        ("service_visit.1.date", "unverified"),
        ("inspection.date", "unverified"),
    ],
)
def test_ac15_future_dates(name: str, status: str) -> None:
    assert check(name, "2027-12-09", "2027-12-09", "2027-12-09").status == status


def test_va1_period_end_must_not_be_before_start() -> None:
    fields = [
        ExtractedField("claims_period.1.to", " 2025-01-01 ", "End 2025-01-01", 1),
        ExtractedField("claims_period.1.from", "2026-01-01", "Start 2026-01-01", 1),
    ]
    end, start = validate_fields(fields, {1: "Start 2026-01-01\nEnd 2025-01-01"}, TODAY)
    assert (end.status, end.value, start.status) == ("unverified", " 2025-01-01 ", "verified")


@pytest.mark.parametrize("module_path", [field_validation.__file__, personal_details.__file__])
def test_ac16_validation_and_scrub_import_no_bedrock(module_path: str) -> None:
    imported = set()
    for node in ast.walk(ast.parse(Path(module_path).read_text(encoding="utf-8"))):
        if isinstance(node, ast.Import):
            imported.update(alias.name for alias in node.names)
        elif isinstance(node, ast.ImportFrom):
            imported.add(node.module or "")
    forbidden = ("boto3", "botocore", "agent.bedrock", "agent.document_model", "langfuse")
    assert not {module for module in imported if module.startswith(forbidden)}


# Spec 042. Every number below is made up.
GLUED_POLICY_LINE = "מספר פוליסה:5550001234:תקופת הביטוחמ-01/08/2026-עד31/07/2027()בחצות"
PRINTED_POLICY_PERIOD = "תקופת הביטוח: מ-01/08/2026 עד-31/07/2027 (בחצות)"


def check_in_text_layer(name: str, value: FieldValue, quote: str, page_text: str) -> ReadField:
    (checked,) = validate_fields(
        [ExtractedField(name, value, quote, 1)], {1: page_text}, TODAY, allow_reordered=True
    )
    return checked


@pytest.mark.parametrize(
    ("name", "value"), [("policy_period.from", "2026-08-01"), ("policy_period.to", "2027-07-31")]
)
def test_042_qc1_glued_text_layer_verifies_a_policy_period(name: str, value: str) -> None:
    """042 PC-1, PC-3, QC-1: both dates may be in the future."""
    checked = check_in_text_layer(name, value, PRINTED_POLICY_PERIOD, GLUED_POLICY_LINE)
    assert (checked.status, checked.value) == ("verified", value)


@pytest.mark.parametrize(
    ("quote", "value", "status"),
    [
        ("תקופת הביטוח: מ-01/08/2026", "2027-07-31", "unverified"),
        ("תקופת הביטוח: מ-01/08/2026", "2026-08-01", "verified"),
        ("תקופת הביטוח: מ-1.8.26 עד-31.7.27", "2026-08-01", "verified"),
        ("תקופת הביטוח: מ-1.8.26 עד-31.7.27", "2027-07-31", "verified"),
        ("תקופת הביטוח: מ-11/08/2026", "2026-08-01", "unverified"),
        ("תקופת הביטוח", "2026-08-01", "unverified"),
    ],
)
def test_042_ac3_pc3_policy_period_quote_must_print_its_own_date(
    quote: str, value: str, status: str
) -> None:
    assert check("policy_period.to", value, quote, quote).status == status


def test_042_ac3_pc2_policy_period_end_before_start_is_unverified() -> None:
    quote = "תקופת הביטוח: מ-01/08/2027 עד-31/07/2026"
    fields = [
        ExtractedField("policy_period.from", "2027-08-01", quote, 1),
        ExtractedField("policy_period.to", "2026-07-31", quote, 1),
    ]
    start, end = validate_fields(fields, {1: quote}, TODAY)
    assert (start.status, end.status) == ("verified", "unverified")


@pytest.mark.parametrize(
    ("name", "value", "quote", "page_text", "text_layer", "status"),
    [
        pytest.param(
            "policy_period.to",
            "2027-07-31",
            "תקופת הביטוח: מ-01/08/2026 עד-31/07/2027",
            "תקופת הביטוחמ-01/08/2026\n-עד31/07/2027()בחצות",
            True,
            "unverified",
            id="never-across-lines",
        ),
        pytest.param(
            "claims_period.1.from",
            "2024-01-01",
            "מתאריך: 01/01/2024",
            "מתאריך01/01/2024-",
            True,
            "verified",
            id="claims-period-date",
        ),
        pytest.param(
            "service_visit.1.work",
            "החלפת שמן",
            "החלפת שמן (תקופתי)",
            "החלפתשמן()תקופתי",
            True,
            "unverified",
            id="not-for-non-date-field",
        ),
        pytest.param(
            "policy_period.to",
            "2027-07-31",
            PRINTED_POLICY_PERIOD,
            GLUED_POLICY_LINE,
            False,
            "unverified",
            id="not-for-transcript",
        ),
        pytest.param(
            "policy_period.to",
            "2027-07-31",
            "תקופת הביטוח: מ-01/08/2026 עד-31/07/2027",
            "תקופת הביטוחמ-01082026-עד31/07/2027",
            True,
            "unverified",
            id="slash-is-kept",
        ),
    ],
)
def test_042_ac4_qc1_limits(
    name: str, value: str, quote: str, page_text: str, text_layer: bool, status: str
) -> None:
    (checked,) = validate_fields(
        [ExtractedField(name, value, quote, 1)], {1: page_text}, TODAY, allow_reordered=text_layer
    )
    assert checked.status == status


# Spec 045. Every plate, VIN and model below is made up.
LETTER_PAGE = (
    "שנת ביטוח: 2026 מספר רישוי: 1234567 לא הוגשו תביעות\n"
    "שנת ביטוח: 2025 לא היה מבוטח בחברתנו\n"
    "תאריך תחילת הפוליסה שבנדון ביום 01/08/26 וסיומה ביום 31/07/27"
)
POLICY_LINE = "תאריך תחילת הפוליסה שבנדון ביום 01/08/26 וסיומה ביום 31/07/27"


@pytest.mark.parametrize(
    ("name", "value", "quote", "status"),
    [
        ("claims_period.1.from", "2026-01-01", "שנת ביטוח: 2026", "unverified"),
        ("claims_period.1.to", "2026-12-31", "שנת ביטוח: 2026", "unverified"),
        ("claims_period.1.from", "2026-08-01", POLICY_LINE, "verified"),
        ("claims_period.1.to", "2027-07-31", POLICY_LINE, "verified"),
        ("claims_period.1.to", "2027-08-01", POLICY_LINE, "unverified"),
    ],
)
def test_045_ac3_cy1_claims_period_quote_must_print_its_own_date(
    name: str, value: str, quote: str, status: str
) -> None:
    """045 CY-1: a quote holding only the insurance year never verifies a date."""
    assert check(name, value, quote, LETTER_PAGE).status == status


TRANSCRIBED_LICENCE = (
    "מספר רכב 1234567 בתוקף עד 27/07/2027\n"
    "מספר שלדה TESTVIN0000000045 דגם AB12CD\n"
    "מועד עליה לכביש 07/2024 תאריך בעלות 28/07/24"
)


@pytest.mark.parametrize(
    ("name", "value", "quote", "status"),
    [
        ("validity_date", "2027-07-27", "בתוקף עד 27/07/2027", "verified"),
        ("ownership_date", "2024-07-28", "תאריך בעלות 28/07/24", "verified"),
        ("year", 2024, "מועד עליה לכביש 07/2024", "verified"),
        ("model", "AB12CD", "דגם AB12CD", "verified"),
        ("validity_date", "2027-07-27", "בתוקף עד", "unverified"),
        ("year", 2024, "מועד עליה לכביש", "unverified"),
        ("model", "AB12CD", "דגם", "unverified"),
        ("ownership_date", "2027-07-27", "תאריך בעלות 28/07/24", "unverified"),
        ("year", 2027, "מועד עליה לכביש 07/2024", "unverified"),
        ("validity_date", "2028-07-27", "בתוקף עד 27/07/2028", "unverified"),
    ],
)
def test_045_ac2_lq3_a_label_alone_or_another_fields_value_never_verifies(
    name: str, value: FieldValue, quote: str, status: str
) -> None:
    """045 LQ-3 against a transcript, where the labels are printed beside the values."""
    assert check(name, value, quote, TRANSCRIBED_LICENCE).status == status


VIN = "TESTVIN0000000045"
SWAPPED_VIN = f"{VIN[7:]}{VIN[:7]}"
ROAD_DATE = "מועד עליה לכביש 07/2024"


@pytest.mark.parametrize(
    ("name", "value", "quote", "page_text", "status"),
    [
        ("vin", VIN, f"{ROAD_DATE} {SWAPPED_VIN}", f"4202/7/42\n{VIN}", "verified"),
        ("vin", VIN, f"מספר שלדה {VIN[9:]} {VIN[:9]}", f"{VIN}\nAB12CD", "verified"),
        ("vin", VIN, f"{ROAD_DATE} {SWAPPED_VIN}", f"4202/7/42\n{SWAPPED_VIN}", "unverified"),
        ("vin", VIN, f"מספר שלדה {VIN[7:]}{VIN[:6]}", VIN, "unverified"),
        ("vin", VIN, f"מספר שלדה AB-{SWAPPED_VIN}", VIN, "unverified"),
        ("plate", "12345678", "מספר רכב 56781234", "12345678M1פרטי", "unverified"),
    ],
)
def test_045_ac12_lq5_vin_quoted_in_swapped_halves(
    name: str, value: str, quote: str, page_text: str, status: str
) -> None:
    """045 LQ-5: a transcript can store a VIN's halves the other way round. The quote passes
    only when the page holds the whole VIN; 041's hyphenated-number rule still applies, and
    a plate's digits are never rotated."""
    (checked,) = validate_fields(
        [ExtractedField(name, value, quote, 1)], {1: page_text}, TODAY, allow_reordered=True
    )
    assert checked.status == status


# Made up, in the shape of a real licence VIN: letter, digit, letter and digit runs.
FOUR_RUN_VIN = "ABCDEFG12H3456789"
REVERSED_FOUR_RUN_VIN = "3456789H12ABCDEFG"


@pytest.mark.parametrize(
    ("value", "quote", "page_text", "status"),
    [
        pytest.param(
            "abcdefg-12h 3456789",
            f"{ROAD_DATE} {REVERSED_FOUR_RUN_VIN}",
            f"4202/7/42\n{FOUR_RUN_VIN}",
            "verified",
            id="four-runs-reversed",
        ),
        pytest.param(
            "TESTABC1234567890",
            "מספר שלדה 1234567890TESTABC",
            "TESTABC1234567890",
            "verified",
            id="two-runs-reversed",
        ),
        pytest.param(
            "ABCDEFG1234567XYZ",
            "מספר שלדה XYZ1234567ABCDEFG",
            "ABCDEFG1234567XYZ",
            "verified",
            id="three-runs-reversed",
        ),
        pytest.param(
            FOUR_RUN_VIN,
            f"{ROAD_DATE} 12ABCDEFG3456789H",
            FOUR_RUN_VIN,
            "unverified",
            id="runs-in-another-order",
        ),
        pytest.param(
            FOUR_RUN_VIN,
            f"{ROAD_DATE} X{REVERSED_FOUR_RUN_VIN}",
            FOUR_RUN_VIN,
            "unverified",
            id="inside-a-longer-token",
        ),
        pytest.param(
            FOUR_RUN_VIN,
            f"{ROAD_DATE} {REVERSED_FOUR_RUN_VIN}",
            f"4202/7/42\n{FOUR_RUN_VIN[:-1]}",
            "unverified",
            id="page-without-the-whole-vin",
        ),
        pytest.param(FOUR_RUN_VIN, ROAD_DATE, FOUR_RUN_VIN, "unverified", id="label-alone"),
    ],
)
def test_045_lq5_vin_quoted_with_its_runs_reversed(
    value: str, quote: str, page_text: str, status: str
) -> None:
    """045 LQ-2, LQ-5: a text layer can store a VIN's letter and digit runs in reverse order,
    and the quote copies that order. The page must still hold the whole VIN in order."""
    checked = check_in_text_layer("vin", value, quote, page_text)
    stored_value = normalise(FieldKind.vin, value) if status == "verified" else value
    assert (checked.status, checked.value) == (status, stored_value)


@pytest.mark.parametrize("text_layer", [False, True])
def test_045_lq5_reversed_vin_only_on_the_page_stays_unverified(text_layer: bool) -> None:
    """A transcript or a text layer that holds only the reversed runs does not hold the VIN."""
    quote = f"{ROAD_DATE} {REVERSED_FOUR_RUN_VIN}"
    (checked,) = validate_fields(
        [ExtractedField("vin", FOUR_RUN_VIN, quote, 1)],
        {1: f"4202/7/42\n{REVERSED_FOUR_RUN_VIN}"},
        TODAY,
        allow_reordered=text_layer,
    )
    assert checked.status == "unverified"


@pytest.mark.parametrize(
    ("name", "value", "quote", "status"),
    [
        ("service_visit.1.repair_scope", "significant", "נזק משמעותי בחזית", "verified"),
        ("service_visit.1.repair_scope", "serious_structural", "נזק מבני לשלדה", "verified"),
        ("service_visit.1.repair_scope", "unspecified", "תיקון פחחות", "verified"),
        ("service_visit.1.repair_scope", "cosmetic_only", "תיקון שריטות בדלת", "verified"),
        ("service_visit.1.repair_scope", "cosmetic_only", "Cosmetic paint repair", "verified"),
        ("service_visit.1.repair_scope", "cosmetic_only", "החלפת פגוש 300 ש״ח", "unverified"),
        ("service_visit.1.repair_scope", "minor", "תיקון שריטות בדלת", "unverified"),
        ("service_visit.1.incident_date", "2026-03-01", "תאריך אירוע: 01/03/2026", "verified"),
        ("service_visit.1.incident_date", "2026-03-01", "תאריך אירוע", "unverified"),
        ("safety_repair.date", "2023-05-01", "תוקן נזק בטיחותי 01.05.2023", "verified"),
        ("safety_repair.date", "2023-05-01", "תוקן נזק בטיחותי", "unverified"),
        ("safety_repair.date", "2027-05-01", "תוקן נזק בטיחותי 01.05.2027", "unverified"),
        (
            "safety_repair.annotation",
            "תוקן נזק בטיחותי ונבדק",
            "תוקן נזק בטיחותי ונבדק",
            "verified",
        ),
    ],
)
def test_051a_a1_repair_scope_incident_and_licence_safety_repair(
    name: str, value: FieldValue, quote: str, status: str
) -> None:
    """051a A1: the reader's new fields. A cosmetic-only scope needs cosmetic wording in its
    quote; a price or a part name alone never verifies it. Dates must be printed."""
    assert check(name, value, quote, f"page: {quote}").status == status
