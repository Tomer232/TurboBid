"""The make and model spellings both services read (056I, 063B)."""

from __future__ import annotations

import re

from tb_common.vehicle_names import (
    ENGLISH_MAKE_ALIASES,
    HEBREW_MAKE_NAMES,
    HEBREW_MODEL_NAMES,
    name_spellings,
)

HEBREW = re.compile("[א-ת]")


def test_every_hebrew_spelling_names_one_make_or_model():
    spellings = [
        s for names in (*HEBREW_MAKE_NAMES.values(), *HEBREW_MODEL_NAMES.values()) for s in names
    ]
    assert all(HEBREW.search(spelling) for spelling in spellings)
    assert len(spellings) == len(set(spellings))


def test_model_names_are_registry_commercial_names_of_one_word():
    assert all(re.fullmatch("[A-Z0-9]+", name) for name in HEBREW_MODEL_NAMES)


def test_english_aliases_name_known_makes():
    assert set(ENGLISH_MAKE_ALIASES.values()) <= set(HEBREW_MAKE_NAMES)


def test_a_make_is_spelled_with_its_english_name_aliases_and_hebrew():
    spellings = name_spellings()
    assert ("volkswagen", "vw", "פולקסווגן", "פולקסוואגן") in spellings
    assert ("mercedes benz", "mercedes", "benz", "מרצדס", "מרצדס בנץ", "בנץ") in spellings
    assert ("POLO", "פולו") in spellings
