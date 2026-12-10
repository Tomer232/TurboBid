"""Spec 036 HD-9 and AC-10: drive technology meanings are quotable."""

import uuid
from datetime import date

import pytest
from agent.answer_sources import Source, fact_source
from agent.schemas import CitationKind, FactIn, FactSource

pytestmark = pytest.mark.nodb


@pytest.mark.parametrize(
    ("value", "meaning"),
    [
        ("conventional", "not a hybrid"),
        ("hybrid", "a regular hybrid, not a plug-in, and not charged from a socket"),
        ("plug_in_hybrid", "a plug-in hybrid charged from a socket"),
    ],
)
def test_spec036_ac10_drive_technology_meaning_is_quotable(value: str, meaning: str) -> None:
    fact = FactIn(
        id=uuid.uuid4(),
        name="drive_technology",
        value=value,
        source=FactSource.registry,
        as_of=date(2026, 12, 1),
    )

    source = fact_source(fact)

    assert source.note == "From the national vehicle registry."
    assert source.text == f"drive_technology: {value} ({meaning})\nas of 2026-12-01"


@pytest.mark.parametrize(
    ("name", "value"),
    [("fuel", "petrol"), ("drive_technology", "unknown")],
)
def test_spec036_ac10_other_registry_fact_is_unchanged(name: str, value: str) -> None:
    fact = FactIn(
        id=uuid.uuid4(),
        name=name,
        value=value,
        source=FactSource.registry,
        as_of=date(2026, 12, 1),
    )

    assert fact_source(fact) == Source(
        id=f"fact:{fact.id}",
        kind=CitationKind.fact,
        text=f"{name}: {value}\nas of 2026-12-01",
        note="From the national vehicle registry.",
    )
