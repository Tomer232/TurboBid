"""Catalogue field scrubbing (037a SC-1 to SC-3, AC-7), including 016's ID and phone patterns."""

from __future__ import annotations

import pytest
from agent.personal_details import is_valid_israeli_id, remove_personal_details, scrub_fields
from agent.schemas import ReadField

pytestmark = pytest.mark.nodb

PLATE = "1234567"
VIN = "WVWZZZ1KZAW123456"
KEPT = [PLATE, VIN]
VALID_ID = "123456782"
INVALID_ID = "123456789"


def removed(text: str, listed: list[str] | None = None) -> str:
    return remove_personal_details(text, listed or [], KEPT)


def test_ac6_listed_details_id_phones_removed_plate_and_vin_kept():
    """AC-6 / PD-1, PD-2: listed name and address, a valid ID the model missed and a phone
    in each format are removed; the plate, the VIN and a number failing the check digit
    stay."""
    page = (
        "Owner: Dana Levi, ID 123456782\n"
        "Address: 12 Herzl St, Haifa\n"
        "Mobile 052-1234567, also 0521234567 or +972-52-123-4567 or +972521234567\n"
        "Home 03-6123456, office +972 3 6123456\n"
        "Plate 12-345-67, VIN WVWZZZ1KZAW123456\n"
        "Serial 123456789"
    )

    result = removed(page, ["Dana Levi", "12 Herzl St, Haifa"])

    assert result == (
        "Owner: [removed], ID [removed]\n"
        "Address: [removed]\n"
        "Mobile [removed], also [removed] or [removed] or [removed]\n"
        "Home [removed], office [removed]\n"
        "Plate 12-345-67, VIN WVWZZZ1KZAW123456\n"
        "Serial 123456789"
    )


def test_pd1_hebrew_page_gets_the_hebrew_mark():
    """PD-1: the mark follows the page's dominant script."""
    page = "שם הבעלים: ישראל ישראלי\nת.ז. 123456782\nטלפון 054-7654321\nמספר רכב 1234567"

    result = removed(page, ["ישראל ישראלי"])

    assert result == "שם הבעלים: [הוסר]\nת.ז. [הוסר]\nטלפון [הוסר]\nמספר רכב 1234567"


def test_pd2_every_occurrence_of_a_listed_detail_is_removed():
    page = "Insured: Dana Levi. Driver: Dana Levi."
    assert removed(page, ["Dana Levi"]) == "Insured: [removed]. Driver: [removed]."


def test_pd2_listed_plate_or_vin_is_never_removed():
    """PD-2: the model listing the plate or VIN does not remove them."""
    page = "Plate 12-345-67 VIN WVWZZZ1KZAW123456"
    assert removed(page, ["12-345-67", VIN, "WVWZZZ1KZAW123456 "]) == page


def test_pd2_overlapping_details_give_one_mark():
    page = "Dana Levi 052-1234567"
    assert removed(page, ["Dana Levi", "Dana Levi 052-1234567"]) == "[removed]"


def test_sc1_blank_details_are_ignored() -> None:
    assert removed("A garage invoice", [" ", ""]) == "A garage invoice"


@pytest.mark.parametrize(
    "written",
    ["123456782", "12345678-2", "123-456-782", "123 456 782", "12-345678-2"],
    ids=["plain", "check_digit_apart", "three_threes", "spaces", "mixed_groups"],
)
def test_pd2_valid_id_with_or_without_separators_is_removed(written):
    assert removed(f"ID {written}.") == "ID [removed]."


def test_ac6_number_failing_the_check_digit_is_kept():
    page = f"Invoice {INVALID_ID}"
    assert removed(page) == page


def test_pd2_digits_inside_a_longer_number_or_code_are_kept():
    """A valid nine-digit run inside a VIN or a longer number is not an ID."""
    page = f"Ref X{VALID_ID} and 9{VALID_ID}"
    assert removed(page) == page


@pytest.mark.parametrize(
    "phone",
    [
        "0521234567",
        "052-1234567",
        "052-123-4567",
        "052 123 4567",
        "050 123 45 67",
        "0 50-1 23-45 67",
        "+972521234567",
        "+972-52-1234567",
        "+972 52 123 4567",
        "+972 50-1-23 45-67",
        "02-6234567",
        "036123456",
        "+972-4-8123456",
        "077-1234567",
    ],
)
def test_pd2_israeli_phone_numbers_are_removed(phone):
    assert removed(f"Call {phone} today") == "Call [removed] today"


def test_pd2_kept_value_is_kept_even_when_it_looks_like_a_landline():
    """The pattern pass never removes a kept value, whatever it looks like."""
    assert remove_personal_details("Plate 031234567", [], ["031234567"]) == "Plate 031234567"


def test_pd2_text_with_nothing_personal_is_unchanged():
    page = "Odometer: 123456 km\nBrakes: minor remark, rear pads worn\nDate: 2026-03-01"
    assert removed(page) == page


@pytest.mark.parametrize(
    ("digits", "valid"),
    [("123456782", True), ("000000018", True), (INVALID_ID, False), ("12345678", False)],
)
def test_pd2_israeli_id_check_digit(digits, valid):
    assert is_valid_israeli_id(digits) is valid


def test_ac7_scrub_drops_values_and_redacts_quotes_preserving_identifiers() -> None:
    quote = (
        f"Request: Oil changed; {VALID_ID}, 052-1234567, example@example.test, 1,250 ₪; "
        f"serial {INVALID_ID}; plate 12-345-67; VIN {VIN}; ending 000000018."
    )
    fields = [
        ReadField(
            name="service_visit.1.work",
            value="Fictional Person asked for oil",
            quote="Oil changed",
            page=1,
            status="verified",
        ),
        ReadField(
            name="service_visit.1.kind", value="routine", quote=quote, page=1, status="verified"
        ),
        ReadField(name="vin", value=VIN, quote=VIN, page=1, status="verified"),
        ReadField(
            name="vin_ending", value="000000018", quote="000000018", page=1, status="verified"
        ),
        ReadField(
            name="service_visit.2.work",
            value="Total ILS 120",
            quote="Total ILS 120",
            page=1,
            status="unverified",
        ),
    ]

    kind, vin, ending = scrub_fields(fields, ["Fictional\nPerson", VIN], PLATE)

    assert kind.value == "routine"
    assert kind.quote == (
        f"Request: Oil changed; [removed], [removed], [removed], [removed]; "
        f"serial {INVALID_ID}; plate 12-345-67; VIN {VIN}; ending [removed]."
    )
    assert vin == fields[2]
    assert ending == fields[3]
    assert fields[1].quote == quote


@pytest.mark.parametrize("name", ["vin", "vin_ending"])
@pytest.mark.parametrize("status", ["verified", "unverified"])
def test_sc1_nine_digit_chassis_exemption_stays_in_its_field(name: str, status: str) -> None:
    digits = "123 456 782"
    chassis = ReadField(name=name, value=VALID_ID, quote=f"Chassis {digits}", page=1, status=status)
    note = ReadField(
        name="note.1",
        value="Oil changed",
        quote=f"Oil changed, ID {digits}",
        page=1,
        status="verified",
    )
    private_value = note.model_copy(update={"name": "note.2", "value": VALID_ID})

    kept, redacted = scrub_fields([chassis, note, private_value], [digits], PLATE)

    assert kept == chassis
    assert redacted.quote == "Oil changed, ID [removed]"


@pytest.mark.parametrize(
    "amount",
    [
        "₪ 1,250.50",
        '500 ש"ח',
        "ש״ח 30",
        "90 שח",
        "90שח",
        "שקל 1",
        "2 שקלים",
        "NIS 94",
        "3.50 ILS",
        "$40",
        "75 €",
        "USD 55",
        "65 EUR",
    ],
)
def test_sc1_money_patterns_accept_both_currency_orders(amount: str) -> None:
    assert removed(f"Total: {amount}") == "Total: [removed]"


@pytest.mark.parametrize("text", ["100 שחיקים", "100 שחוקים", "שחוקים 100", "NISSAN 90"])
def test_sc1_currency_codes_must_be_whole_words(text: str) -> None:
    assert removed(text) == text


# Spec 042 PI-2, PI-3. Every number below is made up.
@pytest.mark.parametrize(
    ("text", "expected"),
    [
        ("דוח עבר ביטוחי לפוליסה 5550001234", "דוח עבר ביטוחי לפוליסה [הוסר]"),
        ("Policy no. 55500-01234", "Policy no. [removed]"),
        ("5550001234 :מספר תביעה", "[הוסר] :מספר תביעה"),
        ("מספר פוליסה:5550001234:תקופת הביטוח", "מספר פוליסה:[הוסר]:תקופת הביטוח"),
        ("Claim #12345 on 01.08.2026", "Claim #[removed] on 01.08.2026"),
        ("CUSTOMER 55500 01234", "CUSTOMER [removed]"),
        ("מס' חוזה 77700012", "מס' חוזה [הוסר]"),
    ],
)
def test_042_ac5_pi2_labelled_identifiers_are_removed(text: str, expected: str) -> None:
    assert removed(text) == expected


@pytest.mark.parametrize(
    "text",
    [
        "תקופת הפוליסה: 01/08/2026",
        "תקופת הפוליסה: 01-08-2026",
        "קילומטראז - 10043",
        "רשיון משרד התחבורה 3053",
        "פוליסה 1234",
        "פוליסה\n5550001234",
        "Policy for plate 12-345-67",
        "פוליסה 12-345-67",
        "חשבונית 5550001234",
    ],
)
def test_042_ac5_pi3_dates_unlabelled_numbers_and_the_plate_are_kept(text: str) -> None:
    assert removed(text) == text


def test_042_ac5_value_holding_a_policy_number_is_dropped() -> None:
    note = ReadField(
        name="note.1", value="פוליסה 5550001234", quote="פוליסה", page=1, status="verified"
    )
    assert scrub_fields([note], [], PLATE) == []
