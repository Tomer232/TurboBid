"""The English car name in the listing card does not repeat the make."""

import pytest
from listing.listing_card import _car_lines

pytestmark = pytest.mark.nodb


def _name_line(car: dict[str, str | None]) -> str | None:
    return _car_lines(car, seats=None)[0]


def test_commercial_name_starting_with_the_make_is_not_repeated() -> None:
    assert _name_line({"make_en": "Mazda", "commercial_name": "MAZDA 3"}) == "MAZDA 3"


def test_make_of_two_words_is_not_repeated() -> None:
    car = {"make_en": "Land Rover", "commercial_name": "LAND ROVER DEFENDER"}
    assert _name_line(car) == "LAND ROVER DEFENDER"


def test_whitespace_only_commercial_name_is_skipped() -> None:
    assert _name_line({"make_en": "Mazda", "commercial_name": "  "}) == "Mazda"


def test_commercial_name_without_the_make_is_joined_to_it() -> None:
    assert _name_line({"make_en": "Mazda", "commercial_name": "CX-5"}) == "Mazda CX-5"


def test_make_that_is_only_a_prefix_of_a_longer_word_is_still_joined() -> None:
    assert _name_line({"make_en": "Mini", "commercial_name": "MINICOOPER"}) == "Mini MINICOOPER"


def test_missing_part_is_skipped() -> None:
    assert _name_line({"make_en": "Mazda"}) == "Mazda"
    assert _name_line({"commercial_name": "CX-5"}) == "CX-5"


def test_hebrew_name_is_unchanged() -> None:
    car = {"make_en": "Mazda", "commercial_name": "MAZDA 3", "make_he": "מאזדה", "model_he": "3"}
    assert _name_line(car) == "MAZDA 3 | מאזדה 3"
