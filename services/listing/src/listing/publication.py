"""051d. One buyer-safe snapshot under the listing and vehicle locks."""

from __future__ import annotations

import hashlib
import json
from datetime import datetime
from typing import TYPE_CHECKING, Any

from pydantic import TypeAdapter
from sqlalchemy.orm import Session
from tb_common.request_id import get_request_id

from listing.badge_action_store import advance_revision
from listing.badge_rules import Evaluation, Evidence, RuleInputs
from listing.buyer_guard import VIN_FACT_NAMES
from listing.disclosure_evidence import distinct_visits, routine_visits
from listing.disclosure_rules import Finding
from listing.events import add_event
from listing.models import CAR_DOCUMENT_TYPES, Document, Listing, Publication
from listing.schemas import PublicReasonParams, ReasonOut, SellerBadgeOut
from listing.trust_rank import disclosure_rank
from listing.withdrawal import withdraw_citations

if TYPE_CHECKING:
    from listing.vehicle_history import HistoryEvaluation

HEADLINES = {
    "car.registry_only": "no_history",
    "car.partial_history": "partial_history",
    "car.history_covered": "clear_period",
    "car.claim_unresolved": "claim_extent_unknown",
    "car.missed_service_confirmed": "missed_service",
    "car.safety_damage_repaired": "safety_repair",
    "car.mileage_rollback": "mileage_reversal",
    "car.serious_structural_damage": "serious_damage",
}
DATE_KEYS = ("repair_date", "claim_date", "inspection_date", "incident_date", "since")
# Never copy arbitrary evidence fields, document types, conflicting values or quotations.
PARAMS = TypeAdapter(PublicReasonParams)


def mode(db: Session) -> str:
    return getattr(db.info.get("settings"), "disclosure_publication", "legacy")


def public_sources(inputs: RuleInputs) -> dict[str, str]:
    documents = {
        d.id: d.document_type for d in inputs.documents if d.document_type in CAR_DOCUMENT_TYPES
    }
    return {
        f.id: documents.get(f.document_id, f.source)
        for f in inputs.facts
        if f.status == "verified"
        and f.name not in VIN_FACT_NAMES
        and (f.document_id in documents or f.source in ("registry", "seller"))
        and f.name != "service_gap_response"
    }


def public_reason(item: Finding, sources: dict[str, str]) -> ReasonOut:
    retained = item.params.get("source") == "vehicle_history"
    ids = [] if retained else sorted(set(item.fact_ids).intersection(sources))
    categories = {sources[key] for key in ids}
    if retained:
        categories.add("vehicle_history")
    elif item.rule_id == "seller.mileage_contradicts_odometer":
        categories.update(("seller", "odometer_photo"))
    elif item.rule_id == "car.missed_service_confirmed":
        categories.add("seller")
    elif set(item.fact_ids).difference(ids):
        categories.add("verified_evidence")
    params = {
        k: item.params[k]
        for k in PublicReasonParams.__annotations__
        if item.params.get(k) is not None and k not in ("source", "higher", "lower")
    }
    for name in ("higher", "lower"):
        if reading := item.params.get(name):
            params[name] = {"date": reading["date"], "km": reading["km"]}
    day = next((params[k] for k in DATE_KEYS if k in params), None)
    if "lower" in params:
        day = params["lower"]["date"]
    if day and item.rule_id.startswith("car."):
        params["date"] = day
        params.setdefault("precision", "day")
    if retained:
        params["source"] = "vehicle_history"
    return ReasonOut(
        rule_id=item.rule_id,
        severity=item.severity,
        level="notice" if item.severity == "notice" else "colour",
        params=PARAMS.dump_python(PARAMS.validate_python(params), by_alias=True),
        fact_ids=ids,
        source_categories=sorted(categories),
    )


def project(
    history: HistoryEvaluation, inputs: RuleInputs, legacy: Evaluation
) -> list[SellerBadgeOut]:
    result = history.disclosure
    sources = public_sources(inputs)
    c = result.seller.coverage
    coverage = dict(
        requested=c.requested.params() if c.requested else None,
        covered=[part.params() for part in c.covered],
        uncovered=[part.params() for part in c.uncovered],
        requested_days=c.requested_days,
        covered_days=c.covered_days,
        precision=c.ownership_precision,
    )
    badges = []
    for old in legacy.badges:
        seller = old.badge == "seller"
        verdict = result.seller if seller else result.car
        reasons = [public_reason(r, sources) for r in (*verdict.reasons, *verdict.notices)]
        badges.append(
            SellerBadgeOut(
                badge=old.badge,
                colour=verdict.colour,
                reasons=reasons,
                seller_level=result.seller.level if seller else None,
                headline_code=HEADLINES.get(verdict.headline_code, verdict.headline_code),
                history_coverage=coverage,
                nudges=[],
                coverage=dict(
                    present=old.coverage.present,
                    possible=old.coverage.possible,
                    missing=[
                        item
                        for item in old.coverage.missing
                        if item not in ("claims_report", "insurance_policy")
                    ],
                ),
                **({"completed_groups": list(result.seller.earned)} if seller else {}),
            )
        )
    return badges


def rank(history: HistoryEvaluation, inputs: RuleInputs) -> int:
    seller, car = history.disclosure.seller, history.disclosure.car
    visits = distinct_visits(routine_visits(Evidence(inputs)))
    previous = {
        event.on
        for event in history.earlier
        if event.kind == "service" and event.value == "routine" and event.on <= inputs.today
    }
    count = len(visits) + len(previous.difference(v.on for v in visits))
    return disclosure_rank(
        red="red" in (seller.colour, car.colour),
        seller_level=seller.level,
        visits=count,
        covered=seller.coverage.covered_days,
        requested=seller.coverage.requested_days,
    )


def digest(value: Any) -> str:
    return hashlib.sha256(json.dumps(value, sort_keys=True, default=str).encode()).hexdigest()


def semantic_key(badges: list[SellerBadgeOut]) -> str:
    """A rolling window and new citation IDs alone are silent."""
    return digest(
        [
            (
                b.colour,
                b.headline_code,
                b.seller_level,
                [
                    (
                        r.rule_id,
                        r.params.get("date"),
                        r.params.get("damage"),
                        r.params.get("latest_visit"),
                        r.params.get("flag"),
                    )
                    for r in b.reasons
                    if r.severity != "disclosure" or "service" in r.rule_id
                ],
            )
            for b in badges
        ]
    )


def publish(
    db: Session,
    listing: Listing,
    history: HistoryEvaluation,
    inputs: RuleInputs,
    documents: list[Document],
    legacy: Evaluation,
    now: datetime,
    *,
    migration: bool,
) -> tuple[list[SellerBadgeOut], int, bool, bool]:
    badges = project(history, inputs, legacy)
    data = [b.model_dump(mode="json", by_alias=True, exclude={"nudges"}) for b in badges]
    key = rank(history, inputs)
    versions = sorted((str(d.id), str(d.reading_revision), d.check_attempt) for d in documents)
    fingerprint = digest(
        [
            listing.check_attempt,
            versions,
            history.revision,
            data,
            key,
            listing.mileage,
            legacy.mileage_label,
            listing.current_price,
        ]
    )
    row = db.get(Publication, listing.id)
    if row and row.fingerprint == fingerprint:
        return badges, row.revision, False, False
    semantic = semantic_key(badges)
    notify = bool(row and row.semantic_key != semantic and not migration)
    if notify and mode(db) == "live":
        withdraw_citations(db, listing.id, both_badges=True)
    if not row:
        row = Publication(listing_id=listing.id)
        db.add(row)
    row.revision = advance_revision(db, listing.id)
    row.badges, row.rank_key = data, key
    row.fingerprint, row.semantic_key = fingerprint, semantic
    if mode(db) == "live" and not migration:
        add_event(
            db,
            "listing.evaluation_changed",
            {
                "listing_id": str(listing.id),
                "evaluation_revision": row.revision,
                "request_id": get_request_id(),
            },
            now,
        )
    return badges, row.revision, True, notify
