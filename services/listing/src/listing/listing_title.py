"""The listing's title (059E, ADR 013 §4): a registry default with optional per-language edits.

The automatic title is built here from the car snapshot alone: the clean English make, the
commercial model and the year ("Audi Q3 2024"). No model call, no seller input, no plate or
VIN. Trim stays a separate fact. When the snapshot names neither make nor model, the title is
a neutral phrase in the listing's language.

Each language carries a source. `legacy` rows were created before 059E (or by a client that
still sends its own title) and keep spec 026's buyer display. `automatic` languages show the
stored default. `manual` languages show what the seller saved with Edit title. The stored
`title_he` and `title_en` always hold the text that language currently has, so readers that
predate 059E keep working.
"""

from __future__ import annotations

from typing import Any

from listing.listing_card import ui_label
from listing.models import Listing, TitleSource
from listing.schemas import TITLE_MAX_LENGTH, TITLE_MIN_LENGTH, LocalizedTitleIn, TitleOverridesIn

LOCALES = ("he", "en")


def _clean(value: Any) -> str:
    return " ".join(str(value or "").split())


def _without_phrase(words: list[str], phrase: list[str]) -> list[str]:
    """`words` with every whole-word run equal to `phrase` (ignoring case) taken out."""
    if not phrase:
        return words
    folded = [word.casefold() for word in phrase]
    kept: list[str] = []
    index = 0
    while index < len(words):
        if [word.casefold() for word in words[index : index + len(phrase)]] == folded:
            index += len(phrase)
            continue
        kept.append(words[index])
        index += 1
    return kept


def _identity_parts(car: dict[str, Any]) -> tuple[str, str, str]:
    """The make, the model without a repeated make or year, and the year."""
    make = _clean(car.get("make_en"))
    year = car.get("year")
    year_text = str(year) if isinstance(year, int) else ""
    model_words = _without_phrase(_clean(car.get("commercial_name")).split(), make.split())
    if year_text:
        model_words = [word for word in model_words if word != year_text]
    return make, " ".join(model_words), year_text


def _neutral_title(car: dict[str, Any], locale: str) -> str:
    kind = "personal_import" if car.get("status") == "personal_import" else "vehicle"
    return ui_label(locale, f"listing.automatic_title.{kind}")


def _fitted(parts: list[str]) -> str:
    """Whole components only: the last ones are dropped until the title fits the column."""
    while parts and len(" ".join(parts)) > TITLE_MAX_LENGTH:
        parts = parts[:-1]
    return " ".join(parts)


def automatic_title(car: dict[str, Any], locale: str) -> str:
    """AT-1, AT-2: the default title for one language. The brand and model are Latin in both
    languages, as spec 026 shows them; only the neutral phrase is translated."""
    make, model, year = _identity_parts(car)
    if not make and not model:
        return _neutral_title(car, locale)
    title = _fitted([part for part in (make, model, year) if part])
    return title if len(title) >= TITLE_MIN_LENGTH else _neutral_title(car, locale)


def _set_language(listing: Listing, locale: str, text: str, source: TitleSource) -> None:
    setattr(listing, f"title_{locale}", text)
    setattr(listing, f"title_source_{locale}", source.value)


def _apply_override(listing: Listing, locale: str, override: str | None) -> None:
    """The seller's own text for one language, or its automatic title when there is none."""
    if override is None:
        automatic = automatic_title(listing.car, locale)
        _set_language(listing, locale, automatic, TitleSource.automatic)
    else:
        _set_language(listing, locale, override, TitleSource.manual)


def title_new_listing(
    listing: Listing, legacy: LocalizedTitleIn | None, overrides: TitleOverridesIn | None
) -> None:
    """AT-4 on create. A client that still sends its own title keeps 026's legacy display;
    otherwise each language is its override, or the automatic title when it has none."""
    if legacy is not None and not legacy.is_blank:
        for locale in LOCALES:
            _set_language(listing, locale, getattr(legacy, locale), TitleSource.legacy)
        return
    for locale in LOCALES:
        _apply_override(listing, locale, overrides.text_for(locale) if overrides else None)


def retitle_listing(
    listing: Listing, legacy: LocalizedTitleIn | None, overrides: TitleOverridesIn | None
) -> None:
    """AT-4 on PATCH. An override left out is unchanged; null restores the automatic title.
    A legacy title from an older client changes only the languages whose text it changes."""
    if legacy is not None and not legacy.is_blank:
        for locale in LOCALES:
            text = getattr(legacy, locale)
            if text != getattr(listing, f"title_{locale}"):
                _set_language(listing, locale, text, TitleSource.legacy)
    if overrides is None:
        return
    for locale in sorted(overrides.model_fields_set):
        _apply_override(listing, locale, overrides.text_for(locale))
