"""Spec 036 HD-9 and AC-10: drive technology meanings are source context."""

import uuid
from datetime import date

import pytest
from agent.answer_sources import Source, fact_source
from agent.schemas import CitationKind, FactIn, FactSource

pytestmark = pytest.mark.nodb


@pytest.mark.parametrize(
    ("value", "meaning"),
    [
        ("conventional", "This car is not a hybrid."),
        (
            "hybrid",
            "This car is a regular hybrid, not a plug-in, and is not charged from a socket.",
        ),
        ("plug_in_hybrid", "This car is a plug-in hybrid charged from a socket."),
    ],
)
def test_spec036_ac10_drive_technology_meaning_is_in_the_note(value: str, meaning: str) -> None:
    fact = FactIn(
        id=uuid.uuid4(),
        name="drive_technology",
        value=value,
        source=FactSource.registry,
        as_of=date(2026, 12, 1),
    )

    source = fact_source(fact)

    assert source.note == f"From the national vehicle registry. {meaning}"
    assert source.text == f"drive_technology: {value}\nas of 2026-12-01"


def test_spec036_ac10_other_registry_fact_is_unchanged() -> None:
    fact = FactIn(
        id=uuid.uuid4(),
        name="fuel",
        value="petrol",
        source=FactSource.registry,
        as_of=date(2026, 12, 1),
    )

    assert fact_source(fact) == Source(
        id=f"fact:{fact.id}",
        kind=CitationKind.fact,
        text="fuel: petrol\nas of 2026-12-01",
        note="From the national vehicle registry.",
    )
