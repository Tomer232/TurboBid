"""The rule ids of the two 051 verdicts, their severity and their display order."""

from __future__ import annotations

from dataclasses import dataclass
from typing import Any

RED = "red"
YELLOW = "yellow"
GREEN = "green"
GREY = "grey"
NOTICE = "notice"
# A Seller group's status: it explains the level and never sets a colour.
DISCLOSURE = "disclosure"

# In display order within a severity (051a A6: stable rule id order).
RULES: dict[str, str] = {
    "seller.mileage_contradicts_odometer": RED,
    "seller.licence_colour_mismatch": RED,
    "seller.licence_ownership_date_mismatch": RED,
    "seller.basics_missing": DISCLOSURE,
    "seller.basics_earned": DISCLOSURE,
    "seller.service_earned": DISCLOSURE,
    "seller.service_not_earned": DISCLOSURE,
    "seller.claims_earned": DISCLOSURE,
    "seller.claims_not_earned": DISCLOSURE,
    # Spec 064: a presentation demo listing's simulated level, never a checked document.
    "seller.simulated_disclosure": DISCLOSURE,
    "car.mileage_rollback": RED,
    "car.total_loss_or_theft": RED,
    "car.serious_structural_damage": RED,
    "car.safety_fault": RED,
    "car.safety_recall_open": RED,
    "car.significant_damage": YELLOW,
    "car.safety_damage_repaired": YELLOW,
    "car.claim_unresolved": YELLOW,
    "car.body_repair_unresolved": YELLOW,
    "car.minor_findings": YELLOW,
    "car.missed_service_confirmed": YELLOW,
    "car.history_covered": GREEN,
    "car.partial_history": GREY,
    "car.registry_only": GREY,
    "car.cosmetic_repair": NOTICE,
    "car.registry_modification": NOTICE,
    "car.personal_import": NOTICE,
    "car.commercial_origin": NOTICE,
    "car.service_recall_open": NOTICE,
    "car.inspection_expired": NOTICE,
    "car.station_not_licensed": NOTICE,
}
SEVERITY_ORDER = (RED, YELLOW, DISCLOSURE, GREEN, GREY, NOTICE)
_RULE_ORDER = {rule_id: index for index, rule_id in enumerate(RULES)}


@dataclass(frozen=True)
class Finding:
    """One reason. `params` are public and never name a file; `fact_ids` are the evidence
    references kept for every decision."""

    rule_id: str
    params: dict[str, Any]
    fact_ids: tuple[str, ...]

    @property
    def severity(self) -> str:
        return RULES[self.rule_id]


def finding(rule_id: str, fact_ids: tuple[str, ...] = (), **params: Any) -> Finding:
    if rule_id not in RULES:
        raise ValueError(f"unknown rule {rule_id}")
    return Finding(rule_id, params, fact_ids)


def strongest_first(findings: list[Finding]) -> tuple[Finding, ...]:
    """Every finding kept, by severity, then by rule id order, then as found."""
    return tuple(
        sorted(
            findings,
            key=lambda item: (SEVERITY_ORDER.index(item.severity), _RULE_ORDER[item.rule_id]),
        )
    )
