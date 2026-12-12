"""B1/B2, C-7, C-9, C-21 and D-13. The public projection contains dates and codes only."""

from datetime import date

import pytest
from disclosure_testkit import TODAY, document, inputs
from listing.badge_rules import Evidence
from listing.disclosure import evaluate_disclosure
from listing.history_events import Event
from listing.history_sources import document_events

pytestmark = pytest.mark.nodb
DAY = date(2024, 7, 1)


def events(kind: str, fields: dict) -> tuple[Event, ...]:
    doc = Evidence(inputs(document(kind, fields))).documents[0]
    return tuple(event for _, event in document_events(doc, TODAY))


def test_private_safety_annotation_and_check_only_claim() -> None:
    safety = events(
        "vehicle_licence",
        {
            "safety_repair.annotation": "private supporting passage",
            "safety_repair.date": DAY.isoformat(),
        },
    )
    fields = {
        "claim.1.date": DAY.isoformat(),
        "claim.1.damage_type": "theft",
        "claims_period.1.insurer": "private provider",
    }
    claims = events("claims_report", fields)
    assert claims == (Event(DAY, "claim", "theft"),)
    assert safety == (Event(DAY, "safety", "repaired_inspected"),)
    assert not events("claims_report", fields | {"claims_period.1.basis": "declaration"})
    result = evaluate_disclosure(inputs(), history=safety + claims)
    assert result.car.colour == "red"
    loss, repair = result.car.reasons[:2]
    assert loss.params["claim_date"] == repair.params["repair_date"] == DAY.isoformat()
    assert not loss.fact_ids and not repair.fact_ids
    assert "private" not in repr(result.car)


def test_only_explicit_incident_link_can_resolve_claim() -> None:
    history = (Event(DAY, "claim", "partial"),)
    fields = {
        "service_visit.1.repair_scope": "cosmetic_only",
        "service_visit.1.date": "2024-07-02",
        "service_visit.1.odometer": 22000,
    }
    unrelated = events("garage_invoice", fields)
    assert Event(date(2024, 7, 2), "mileage", 22000) in unrelated
    assert evaluate_disclosure(inputs(), history=history + unrelated).car.colour == "yellow"
    matched = events("garage_invoice", fields | {"service_visit.1.incident_date": DAY.isoformat()})
    result = evaluate_disclosure(inputs(), history=history + matched)
    assert result.car.colour == "grey"
    assert result.car.notices[0].params["incident_date"] == DAY.isoformat()
    assert result.car.notices[0].params["repair_date"] == "2024-07-02"
    serious = Event(date(2024, 7, 3), "repair", "serious_structural", incident=DAY)
    assert evaluate_disclosure(inputs(), history=history + matched + (serious,)).car.colour == "red"


def test_only_dated_readings_are_history() -> None:
    assert events("odometer_photo", {"odometer": 42000}) == (Event(TODAY, "mileage", 42000),)
    assert not events("garage_invoice", {"service_visit.1.odometer": 42000})
    assert not events(
        "garage_invoice", {"service_visit.1.odometer": 42000, "service_visit.1.date": "2027-01-01"}
    )
    inspection = events(
        "inspection_report", {"inspection.date": DAY.isoformat(), "inspection.odometer": 42000}
    )
    assert inspection == (Event(DAY, "mileage", 42000),)
    assert (
        evaluate_disclosure(inputs(registry={"last_test_km": None}), history=inspection).car.colour
        == "grey"
    )
