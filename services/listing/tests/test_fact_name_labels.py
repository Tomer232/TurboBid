"""Every fact name a listing's facts can carry has a label in both web catalogues, so the
page and a cited answer (spec 033 CL-1) word it instead of showing the raw name."""

import json
from pathlib import Path

import pytest
from listing.facts import (
    REGISTRY_FACT_FIELDS,
    REGISTRY_LIST_PRICE_FACT_FIELDS,
    REGISTRY_SPEC_FACT_FIELDS,
    registry_fact_values,
)

pytestmark = pytest.mark.nodb

UI_MESSAGES_DIR = Path(__file__).resolve().parents[3] / "web" / "messages" / "ui"

# Not shown to anyone: it records whether the registry lookup found the car.
UNLABELLED_FACT_NAMES = {"lookup_outcome"}


def _emitted_fact_names() -> set[str]:
    """The names registry_fact_values writes when the card has every field, plus the seller's."""
    card = {
        **{card_field: 1 for card_field in REGISTRY_FACT_FIELDS.values()},
        "specs": {
            **{spec_field: 1 for spec_field in REGISTRY_SPEC_FACT_FIELDS.values()},
            "drive_technology": "hybrid",
        },
        "list_price": {price_field: 1 for price_field in REGISTRY_LIST_PRICE_FACT_FIELDS.values()},
        "owners": [{"start_month": "2026-01"}],
    }
    names = set(registry_fact_values(card, plate="1234567", seats=5))
    return names | {"mileage"}


@pytest.mark.parametrize("locale", ["he", "en"])
def test_every_emitted_fact_name_has_a_label(locale: str) -> None:
    catalogue = json.loads((UI_MESSAGES_DIR / f"{locale}.json").read_text(encoding="utf-8"))
    labelled = set(catalogue["fact_names"])
    unlabelled = _emitted_fact_names() - UNLABELLED_FACT_NAMES - labelled
    assert not unlabelled, f"fact_names in {locale}.json has no label for {sorted(unlabelled)}"
