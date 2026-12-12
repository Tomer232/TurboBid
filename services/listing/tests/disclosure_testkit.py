"""Synthetic evidence for the 051a disclosure tests. No real plate, VIN or document."""

from __future__ import annotations

from datetime import UTC, date, datetime
from typing import Any

from listing import badge_rules as rules
from listing.disclosure import DisclosureEvaluation, evaluate_disclosure

TODAY = date(2026, 12, 12)
REGISTRY: dict[str, Any] = {
    "lookup_outcome": "ok",
    "last_owner_since": "2024-07",
    "plate": "1234567",
    "vin": "TESTVIN0000000001",
    "model": "Test Model",
    "test_valid_until": "2027-01-31",
    "last_test_date": "2025-01-01",
    "last_test_km": 25000,
}
LICENCE: dict[str, Any] = {
    "plate": "12-345-67",
    "vin": "testvin-0000000001",
    "model": "Test Model",
    "validity_date": "2027-01-31",
    "ownership_date": "2024-07-15",
}
Evidence = tuple[rules.Document, list[rules.Fact]]
# Every synthetic document id starts with this, so a test can tell a file reference apart.
FILE_ID = "file:"


def document(
    kind: str,
    values: dict[str, Any],
    *,
    key: str | None = None,
    method: str = "text",
    issued: date | None = TODAY,
    uploaded: date = TODAY,
) -> Evidence:
    doc = rules.Document(
        FILE_ID + (key or kind),
        kind,
        issued or uploaded,
        issued is not None,
        datetime(uploaded.year, uploaded.month, uploaded.day, 9, tzinfo=UTC),
        method,
        datetime(uploaded.year, uploaded.month, uploaded.day, 9, tzinfo=UTC)
        if kind == "odometer_photo"
        else None,
        datetime(uploaded.year, uploaded.month, uploaded.day, 9, tzinfo=UTC),
    )
    facts = [
        rules.Fact(f"{doc.id}:{name}", "document", name, value, "verified", doc.issue_date, doc.id)
        for name, value in values.items()
        if value is not None
    ]
    return doc, facts


def licence(**changes: Any) -> Evidence:
    return document("vehicle_licence", LICENCE | changes)


def odometer(km: int = 30000, *, key: str = "odometer_photo") -> Evidence:
    return document("odometer_photo", {"odometer": km}, key=key, issued=None)


BASICS = (licence(), odometer())


def claims_report(
    *periods: tuple[str, str],
    count: int = 0,
    basis: str = "official_report",
    method: str = "text",
    issued: date | None = TODAY,
    key: str = "claims_report",
) -> Evidence:
    values: dict[str, Any] = {}
    for index, (start, end) in enumerate(periods, 1):
        values |= {
            f"claims_period.{index}.from": start,
            f"claims_period.{index}.to": end,
            f"claims_period.{index}.claims_count": count,
            f"claims_period.{index}.basis": basis,
        }
    return document("claims_report", values, key=key, method=method, issued=issued)


FULL_CLAIMS = claims_report(("2023-01-01", "2026-12-01"))


def garage(*visits: dict[str, Any], key: str = "garage_invoice") -> Evidence:
    """Each visit is a dict of the visit's fields without the `service_visit.N.` prefix."""
    values = {
        f"service_visit.{index}.{name}": value
        for index, visit in enumerate(visits, 1)
        for name, value in visit.items()
    }
    return document("garage_invoice", values, key=key)


def routine(day: str, **extra: Any) -> dict[str, Any]:
    return {"date": day, "kind": "routine", **extra}


def claim(day: str | None, damage: str | None = "partial", *, key: str = "claim_list") -> Evidence:
    return document("claims_report", {"claim.1.date": day, "claim.1.damage_type": damage}, key=key)


def inputs(
    *documents: Evidence,
    registry: dict[str, Any] | None = None,
    seller: dict[str, Any] | None = None,
    history: tuple[rules.HistoryRow, ...] = (),
    today: date = TODAY,
    photo_colour_mismatch: bool = False,
) -> rules.RuleInputs:
    values = REGISTRY | (registry or {})
    facts = [
        rules.Fact(f"registry:{name}", "registry", name, value, "verified", today)
        for name, value in values.items()
        if value is not None
    ]
    facts += [
        rules.Fact(f"seller:{name}", "seller", name, value, "verified", today)
        for name, value in (seller or {}).items()
    ]
    facts += [fact for _, document_facts in documents for fact in document_facts]
    return rules.RuleInputs(
        tuple(facts),
        tuple(doc for doc, _ in documents),
        history,
        frozenset({"42"}),
        today,
        photo_colour_mismatch,
    )


def evaluate(*documents: Evidence, **options: Any) -> DisclosureEvaluation:
    return evaluate_disclosure(inputs(*documents, **options))


def rule_ids(findings: tuple) -> list[str]:
    return [item.rule_id for item in findings]
