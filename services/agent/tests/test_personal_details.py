"""Removing personal details from page text: spec 016 D-13, PD-1, PD-2, AC-6. Pure code,
no database and no Bedrock (PD-4)."""

from __future__ import annotations

import pytest
from agent.personal_details import is_valid_israeli_id, remove_personal_details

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
        "Policy 123456789"
    )

    result = removed(page, ["Dana Levi", "12 Herzl St, Haifa"])

    assert result == (
        "Owner: [removed], ID [removed]\n"
        "Address: [removed]\n"
        "Mobile [removed], also [removed] or [removed] or [removed]\n"
        "Home [removed], office [removed]\n"
        "Plate 12-345-67, VIN WVWZZZ1KZAW123456\n"
        "Policy 123456789"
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


def test_pd2_one_character_strings_are_ignored():
    page = "A garage invoice for Dana"
    assert removed(page, ["a", " ", ""]) == page


@pytest.mark.parametrize(
    "written",
    ["123456782", "12345678-2", "123-456-782", "123 456 782"],
    ids=["plain", "check_digit_apart", "three_threes", "spaces"],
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
        "+972521234567",
        "+972-52-1234567",
        "+972 52 123 4567",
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
