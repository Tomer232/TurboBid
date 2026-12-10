"""The buyer guard (spec 043 GD-1 to GD-3, AC-8, AC-9, AC-20). Every name, number, plate and
VIN below is made up. `123456782` has a valid ID check digit; `123456789` does not."""

from __future__ import annotations

import pytest
from tb_common.private_text import (
    REMOVED_HEBREW,
    REMOVED_OTHER,
    guard_text,
    is_valid_israeli_id,
    masked,
    removal_mark,
    scrub_spans,
)

PLATE = "1234567"
LISTING_VIN = "WAUZZZF30N1234567"
TERMS = ["ישראל ישראלי", "Dana Levi", "5550001234", LISTING_VIN]
H = REMOVED_HEBREW
E = REMOVED_OTHER


def guarded(text: str) -> str:
    return guard_text(text, TERMS, [PLATE])


MUST_MASK = [
    # GD-2.1: listed terms, in any case and across any whitespace.
    ("שם: ישראל ישראלי", f"שם: {H}"),
    ("המבוטח ישראל   ישראלי נוהג ברכב", f"המבוטח {H} נוהג ברכב"),
    ("Driver DANA  LEVI drives the car", f"Driver {E} drives the car"),
    ("dana\nlevi signed the form", f"{E} signed the form"),
    ("Reference 555-000-1234 on page two", f"Reference {E} on page two"),
    # GD-2.2: IDs by check digit, phones, emails, money.
    ("מספר 123456782 בטופס", f"מספר {H} בטופס"),
    ("Holder 12345678-2 listed", f"Holder {E} listed"),
    ("טלפון 052-123-4567", f"טלפון {H}"),
    ("Call +972 52 123 4567 now", f"Call {E} now"),
    ("Write to dana.levi@example.com today", f"Write to {E} today"),
    ("פרמיה שנתית ₪3,450", f"פרמיה שנתית {H}"),
    ("Service cost 1,250 NIS", f"Service cost {E}"),
    # GD-2.3: labelled identifiers (042 PI-2).
    ("דוח עבר ביטוחי לפוליסה 5550009876", f"דוח עבר ביטוחי לפוליסה {H}"),
    ("Claim no. 7788990 was closed", f"Claim no. {E} was closed"),
    # GD-2.4: a person's details after their label.
    ("שם המבוטח: משה כהן | רכב פרטי", f"שם המבוטח: {H} | רכב פרטי"),
    ("כתובת: הרצל 12, חיפה", f"כתובת: {H}"),
    ("תאריך לידה: 01/02/1980", f"תאריך לידה: {H}"),
    ('ת"ז 123456789', f'ת"ז {H}'),
    ("ת.ז. 123456789 של הנהג", f"ת.ז. {H}"),
    ("Insured: Avi Cohen", f"Insured: {E}"),
    ("Name: Ruth Mizrahi", f"Name: {E}"),
    ("Driver's license 7654321 class B", f"Driver's license {E}"),
    ("Date of birth 1980-02-01", f"Date of birth {E}"),
    ("Policyholder | Yael Bar | Haifa", f"Policyholder | {E} | Haifa"),
    # GD-2.5: VINs.
    ("שלדה WBA3A5C50DF123456 נבדקה", f"שלדה {H} נבדקה"),
    ("VIN: wauzzzf30n1234567", f"VIN: {E}"),
    ("Chassis no. AB12345 checked", f"Chassis no. {E} checked"),
    ("Listing VIN WAUZZZ-F30N-1234567 on page 1", f"Listing VIN {E} on page 1"),
    ("מספר שלדה: JH4KA8260MC012345", f"מספר שלדה: {H}"),
    # GD-7: amounts after a price label, with or without a currency.
    ('סה"כ לתשלום 1,250.00', f'סה"כ לתשלום {H}'),
    ("Total: 980.50", f"Total: {E}"),
]

MUST_KEEP = [
    # GD-3 and AC-8: businesses, dates, licence numbers, odometer readings and the plate.
    "שם המוסך: אלון מוטורס",
    "תאריך הבדיקה 01/08/2026",
    "רשיון משרד התחבורה 3053",
    "קילומטראז' 10043",
    "מספר רכב 12-345-67",
    "Plate 1234567 checked",
    "Garage name: Alon Motors",
    "Insurer: Harel Insurance",
    "חברת ביטוח: הראל",
    "Odometer 10,043 km",
    'סה"כ ק"מ 10043',
    "Total 10043 km",
    "Price as of 01/08/2026",
    "Inspection date 2026-08-01",
    "שלדה ומרכב: תקין",
    "Chassis and body: no findings",
    "Number of owners: 2",
    "Serial 123456789",
    "Engine oil and filter replaced",
    "התקנת מערכת מולטימדיה",
    "Warranty valid for 12 months",
    "בדיקת בלמים עברה בהצלחה",
    "Owners | 2 | private",
    "The driver side mirror was replaced",
    "Idle speed normal: 750 rpm",
    "Claim count 0",
    "Coverage from 01/08/2026 to 31/07/2027",
    "תקופת הביטוח: מ-01/08/2026 עד-31/07/2027",
    "Manufacturer: Audi AG",
    "Reference number 12",
    "Policy 1234 renewed",
    "Claim 01-08-2026 closed",
    "רישיון מוסך 3053",
    "da",
]


@pytest.mark.parametrize(("text", "expected"), MUST_MASK)
def test_ac8_must_mask(text: str, expected: str) -> None:
    assert guarded(text) == expected


@pytest.mark.parametrize("text", MUST_KEEP)
def test_ac8_must_keep(text: str) -> None:
    assert guarded(text) == text


def test_nf_guard_table_has_at_least_40_cases_half_of_each_kind() -> None:
    assert len(MUST_MASK) + len(MUST_KEEP) >= 40
    assert min(len(MUST_MASK), len(MUST_KEEP)) >= 20


def test_ac9_vin_in_any_text_is_masked_without_listing_terms() -> None:
    assert guard_text("Car WAUZZZF30N1234567 inspected") == f"Car {E} inspected"


def test_gd2_terms_shorter_than_three_characters_are_ignored() -> None:
    assert guard_text("Ab drove", ["Ab", " ", ""]) == "Ab drove"


def test_gd3_plate_inside_a_masked_span_is_masked() -> None:
    assert guarded("Owner: 12-345-67 Haifa") == f"Owner: {E}"


def test_gd2_label_with_no_value_masks_nothing() -> None:
    assert guarded("שם המבוטח:   \nרכב") == "שם המבוטח:   \nרכב"


def test_kept_value_without_letters_or_digits_is_ignored() -> None:
    assert guard_text("call 052-123-4567", [], ["--"]) == f"call {E}"


def test_reader_scrub_keeps_its_verified_nine_digit_chassis_number() -> None:
    text = "Chassis 123456782"
    assert scrub_spans(text, [], chassis_number="123456782") == []
    assert scrub_spans(text, []) == [(8, 17)]


def test_masked_merges_overlapping_spans_into_one_mark() -> None:
    assert masked("Dana Levi 052", [(0, 9), (5, 13)]) == E
    assert masked("unchanged", []) == "unchanged"


def test_removal_mark_follows_the_dominant_script() -> None:
    assert removal_mark("שלום world") == E
    assert removal_mark("שלום עולם") == H


@pytest.mark.parametrize(
    ("digits", "valid"),
    [("123456782", True), ("123456789", False), ("12345678", False), ("12345678a", False)],
)
def test_israeli_id_check_digit(digits: str, valid: bool) -> None:
    assert is_valid_israeli_id(digits) is valid


@pytest.mark.parametrize("text", ["235/50 R19 99 V", "DNN 123453 235/50 R19 99 V", "205/55R16 91H"])
def test_gd1_gd2_a_tyre_size_is_kept_after_a_number_on_the_same_line(text: str) -> None:
    assert guarded(text) == text


def test_gd2_digits_that_run_on_into_a_slash_and_a_digit_are_not_an_id() -> None:
    # The live licence page: an engine number, then the tyre width; together they pass the
    # ID check digit.
    assert is_valid_israeli_id("123453235")
    assert guarded("DNN 123453 235/50 R19 99 V") == "DNN 123453 235/50 R19 99 V"


@pytest.mark.parametrize(
    ("text", "expected"),
    [
        ("123456782 expires 12/2026", f"{E} expires 12/2026"),
        ("123456782, 12/2026", f"{E}, 12/2026"),
    ],
)
def test_gd2_an_id_before_a_date_is_still_masked(text: str, expected: str) -> None:
    assert guarded(text) == expected


@pytest.mark.parametrize(
    "text",
    ["The list price is 189,900 ₪.", "List price ₪189900", "מחיר מחירון 189,900 ש״ח"],
)
def test_gd7_a_kept_amount_stands_with_separators_and_a_currency_sign(text: str) -> None:
    assert guard_text(text, [], ["189900"]) == text


def test_gd7_an_amount_that_is_not_kept_is_masked() -> None:
    assert guard_text("Premium 1,250 ₪", [], ["189900"]) == f"Premium {E}"
    assert guard_text("Total 1,189,900 ₪", [], ["189900"]) == f"Total {E}"


def test_gd7_hebrew_table_masks_the_amounts_under_money_headers() -> None:
    table = "| כיסוי | השתתפות עצמית | פרמיה |\n|---|---|---|\n| פרק א' | 1,234 | 5,678 |"
    expected = f"| כיסוי | השתתפות עצמית | פרמיה |\n|---|---|---|\n| פרק א' | {H} | {H} |"
    assert guarded(table) == expected


def test_gd7_a_body_row_without_outer_pipes_lines_up_with_its_header() -> None:
    header = "| כיסוי | הערה | השתתפות עצמית | פרמיה |"
    row = "פרק א' - ביטוח הרכב - בתוקף | | 1,234 | 700 |"
    expected_row = f"פרק א' - ביטוח הרכב - בתוקף | | {H} | {H} |"
    assert guarded(f"{header}\n{row}") == f"{header}\n{expected_row}"


def test_gd7_english_table_masks_the_amounts_under_money_headers() -> None:
    table = "| Cover | Excess | Premium |\n| --- | --- | --- |\n| Chapter A | 1,234 | 5,678 |"
    expected = f"| Cover | Excess | Premium |\n| --- | --- | --- |\n| Chapter A | {E} | {E} |"
    assert guarded(table) == expected


def test_gd7_a_currency_in_the_header_marks_a_money_column() -> None:
    table = "| Part | Count | ₪ |\n| Brake pads | 2 | 350 |"
    assert guarded(table) == f"| Part | Count | ₪ |\n| Brake pads | 2 | {E} |"


@pytest.mark.parametrize(
    "table",
    [
        '| שנה | ק"מ |\n|---|---|\n| 2021 | 45,000 |\n| 2023 | 61,500 |',
        "| Date | Part | Count | Tyre |\n| 01/08/2026 | Brake pads | 2 | 205/55R16 |",
    ],
)
def test_gd7_a_table_without_money_headers_keeps_its_numbers(table: str) -> None:
    assert guarded(table) == table


def test_gd7_a_kept_price_in_a_money_column_stays_visible() -> None:
    table = "| Item | Price |\n| --- | --- |\n| List price | 189,900 |\n| Extras | 1,234 |"
    expected = f"| Item | Price |\n| --- | --- |\n| List price | 189,900 |\n| Extras | {E} |"
    assert guard_text(table, [], ["189900"]) == expected


POLICY_TABLE_HEADER = (
    "תיאור הכיסוי | תקרת סכום ביטוח | השתתפות עצמית | פרמיה שנתית | פרמיה ל-30 ימים"
)


def test_gd7_section_labels_inside_a_table_keep_its_money_columns() -> None:
    table = "\n".join(
        [
            "כיסויים בפוליסה",
            POLICY_TABLE_HEADER,
            "כיסויים בסיסיים:",
            "פרק א' - ביטוח הרכב - בתוקף | | 1,234 | 5,678 |",
            "השתתפות עצמית מוקטנת לתיקון במוסך הסדר (לפרק א) | | 700 | |",
            "פרק ב' - אחריות כלפי צד שלישי - בתוקף | 2,000,000 | | 1,377 |",
            "כיסויים נוספים:",
            "כתב שירות לשירותי דרך וגרירה - בתוקף | | | 265 |",
        ]
    )
    guarded_table = guarded(table)
    for amount in ("1,234", "5,678", "700", "2,000,000", "1,377", "265"):
        assert amount not in guarded_table
    assert "כיסויים בסיסיים:\nפרק א' - ביטוח הרכב - בתוקף | | " in guarded_table
    assert f"| | {H} | {H} |\nהשתתפות עצמית מוקטנת" in guarded_table


def test_gd7_a_blank_line_ends_a_table() -> None:
    text = f"{POLICY_TABLE_HEADER}\nפרק א' | | 1,234 | |\n\nשנה | ק\"מ | הערה\n2021 | 45,000 | |"
    guarded_text = guarded(text)
    assert "1,234" not in guarded_text
    assert guarded_text.endswith('\n\nשנה | ק"מ | הערה\n2021 | 45,000 | |')
