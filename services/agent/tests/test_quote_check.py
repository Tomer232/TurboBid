"""The quote check: spec 008b QB-5 (AC-14). Pure code, no database."""

from __future__ import annotations

import pytest
from agent.quote_check import normalise, quote_found

pytestmark = pytest.mark.nodb

SOURCE = "בדיקת רכב: בלמים תקינים.\nמונה: 123456 ק״מ"


@pytest.mark.parametrize(
    "quote",
    [
        "בלמים תקינים.",
        "בלמים   תקינים.",
        "תקינים.\nמונה: 123456",
        "  תקינים.\r\n\tמונה:  123456 ",
    ],
    ids=["exact", "extra_spaces", "line_break_as_in_source", "other_whitespace"],
)
def test_ac14_whitespace_differences_pass(quote):
    """AC-14: whitespace and line breaks are normalised on both sides."""
    assert quote_found(quote, SOURCE)


@pytest.mark.parametrize(
    "quote",
    [
        "בלמים תקינות.",  # one letter
        "בְּלמים תקינים.",  # niqqud added
        "בלמים תקינים!",  # punctuation changed
        "בלמים, תקינים.",  # punctuation added
        "123457",  # one digit
        "",  # nothing
        "   ",
    ],
    ids=["letter", "niqqud", "punctuation_changed", "punctuation_added", "digit", "empty", "blank"],
)
def test_ac14_any_other_difference_fails(quote):
    """AC-14: no case folding, no punctuation or niqqud removal; an empty quote proves
    nothing."""
    assert not quote_found(quote, SOURCE)


def test_ac14_english_is_case_sensitive():
    assert quote_found("Odometer: 123456 km", "Odometer: 123456 km")
    assert not quote_found("odometer: 123456 km", "Odometer: 123456 km")


def test_qb5_unicode_forms_are_unified():
    """QB-5: NFC on both sides, so a composed and a decomposed letter compare equal."""
    composed, decomposed = "café", "café"
    assert normalise(decomposed) == composed
    assert quote_found(decomposed, f"Le {composed} est fermé")
