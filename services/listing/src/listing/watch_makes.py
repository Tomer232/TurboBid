"""The canonical make key of a make as a visitor wrote it, for a new-listing watch (056I).

A watch is matched in the browser against `listing.live`'s `make_code`, so a written make
must become the same key `live_match.make_key` gives the registry's English name. English
follows find's own rule: the written make is a part of the registry name, so "Suzuki" is
both Suzuki and Maruti Suzuki, as a search finds them. Hebrew has no registry English name
to compare with, so only the spellings below are known; any other make is unknown and the
watch is refused rather than guessed.
"""

from __future__ import annotations

import re

from listing.live_match import make_key
from listing.registry_makes import MAKE_EN

ENGLISH_NAMES: dict[str, str] = {make_key(name): name for name in MAKE_EN.values()}

ENGLISH_ALIASES: dict[str, str] = {
    "vw": "volkswagen",
    "mercedes": "mercedes_benz",
    "benz": "mercedes_benz",
    "chevy": "chevrolet",
}

# The first spelling of each make is the one its chips show.
HEBREW_NAMES: dict[str, tuple[str, ...]] = {
    "alfa_romeo": ("אלפא רומיאו",),
    "audi": ("אאודי", "אודי"),
    "bmw": ("ב.מ.וו", "במוו", "בי אם וו"),
    "chery": ("צ׳רי",),
    "chevrolet": ("שברולט",),
    "citroen": ("סיטרואן",),
    "cupra": ("קופרה",),
    "dacia": ("דאצ׳יה", "דאציה"),
    "daihatsu": ("דייהטסו",),
    "dodge": ("דודג׳",),
    "fiat": ("פיאט",),
    "ford": ("פורד",),
    "geely": ("ג׳ילי",),
    "honda": ("הונדה",),
    "hyundai": ("יונדאי",),
    "isuzu": ("איסוזו",),
    "jaguar": ("יגואר",),
    "jeep": ("ג׳יפ",),
    "kia": ("קיה",),
    "land_rover": ("לנד רובר",),
    "lexus": ("לקסוס",),
    "mazda": ("מאזדה", "מזדה"),
    "mercedes_benz": ("מרצדס", "מרצדס בנץ", "בנץ"),
    "mg": ("אם ג׳י",),
    "mini": ("מיני",),
    "mitsubishi": ("מיצובישי",),
    "nissan": ("ניסאן", "ניסן"),
    "opel": ("אופל",),
    "peugeot": ("פיג׳ו", "פיז׳ו", "פג׳ו"),
    "polestar": ("פולסטאר",),
    "porsche": ("פורשה",),
    "renault": ("רנו",),
    "seat": ("סיאט",),
    "skoda": ("סקודה",),
    "smart": ("סמארט",),
    "ssangyong": ("סאנגיונג",),
    "subaru": ("סובארו",),
    "suzuki": ("סוזוקי",),
    "tesla": ("טסלה",),
    "toyota": ("טויוטה",),
    "volkswagen": ("פולקסווגן", "פולקסוואגן"),
    "volvo": ("וולוו",),
}


def _spelling(written: str) -> str:
    """Case, spaces, dots, hyphens and both kinds of geresh are not part of a spelling."""
    return re.sub(r"[\W_]+", "", written.lower())


_HEBREW_SPELLINGS: dict[str, str] = {
    _spelling(name): key for key, names in HEBREW_NAMES.items() for name in names
}


def make_keys_of(written: str) -> list[str]:
    """Every make key the written make names, sorted; empty when the make is unknown."""
    spelling = _spelling(written)
    if not spelling:
        return []
    if not spelling.isascii():
        return [_HEBREW_SPELLINGS[spelling]] if spelling in _HEBREW_SPELLINGS else []
    keys = {key for key, name in ENGLISH_NAMES.items() if spelling in _spelling(name)}
    if spelling in ENGLISH_ALIASES:
        keys.add(ENGLISH_ALIASES[spelling])
    return sorted(keys)


def make_name(language: str, key: str) -> str:
    """The make as a chip shows it: its Hebrew spelling in Hebrew when there is one."""
    if language == "he" and key in HEBREW_NAMES:
        return HEBREW_NAMES[key][0]
    return ENGLISH_NAMES[key]
