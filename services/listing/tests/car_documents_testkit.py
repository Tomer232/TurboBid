"""A live listing holding one car document and three check-only documents (spec 047)."""

from __future__ import annotations

import uuid
from dataclasses import dataclass
from datetime import date

from listing.models import Badge, Document, Fact
from sqlalchemy.orm import Session

ISSUED = date(2026, 11, 30)


@dataclass(frozen=True)
class CheckOnlyEvidence:
    invoice: str
    invoice_fact: str
    hidden_ids: tuple[str, ...]
    """The ids of the policy, the claims report, the `other` document and their facts."""
    hidden_quotes: tuple[str, ...]


def _read_document(
    db: Session, listing_id: uuid.UUID, document_type: str, name: str, value: object, quote: str
) -> tuple[str, str]:
    document_id, fact_id = uuid.uuid4(), uuid.uuid4()
    db.add(
        Document(
            id=document_id,
            listing_id=listing_id,
            s3_key=f"key-{document_id}",
            original_filename=f"{document_type}.pdf",
            document_type=document_type,
            issue_date=ISSUED,
            issue_date_found=True,
            content_type="application/pdf",
            size_bytes=28,
            sha256=document_id.hex * 2,
            status="read",
        )
    )
    db.flush()
    db.add(
        Fact(
            id=fact_id,
            listing_id=listing_id,
            document_id=document_id,
            source="document",
            name=name,
            value=value,
            quote=quote,
            status="verified",
            page=1,
            as_of=ISSUED,
        )
    )
    return str(document_id), str(fact_id)


def add_car_and_check_only_documents(db: Session, listing_id: str) -> CheckOnlyEvidence:
    """A read garage invoice, insurance policy, claims report and `other` document, each with
    a verified fact, and Car badge reasons citing the claims report by fact and by document."""
    key = uuid.UUID(listing_id)
    invoice, invoice_fact = _read_document(
        db, key, "garage_invoice", "service_visit.1.odometer", 82000, "Odometer 82000"
    )
    policy, policy_fact = _read_document(
        db, key, "insurance_policy", "policy_period.to", "2027-01-01", "Policy valid to 01.01.2027"
    )
    claims, claims_fact = _read_document(
        db, key, "claims_report", "claims_period.1.claims_count", 0, "Claims in period: 0"
    )
    other, other_fact = _read_document(
        db, key, "other", "equipment.1", "Tow hook", "Equipment: tow hook"
    )
    seller = db.get(Badge, (key, "seller"))
    seller.reasons = [
        {
            "rule_id": "seller.mileage_unverified",
            "level": "colour",
            "params": {"mileage": 82000},
            "fact_ids": [invoice_fact],
        }
    ]
    car = db.get(Badge, (key, "car"))
    car.colour = "red"
    car.reasons = [
        {
            "rule_id": "car.claims_found",
            "level": "colour",
            "params": {
                "document_id": claims,
                "document_type": "claims_report",
                "issue_date": ISSUED.isoformat(),
            },
            "fact_ids": [claims_fact],
        },
        {
            "rule_id": "car.not_enough_shown",
            "level": "notice",
            "params": {"from": "2024-01-01", "to": "2026-11-30"},
            "fact_ids": [claims_fact, policy_fact],
        },
    ]
    db.commit()
    return CheckOnlyEvidence(
        invoice=invoice,
        invoice_fact=invoice_fact,
        hidden_ids=(policy, policy_fact, claims, claims_fact, other, other_fact),
        hidden_quotes=("Policy valid to 01.01.2027", "Claims in period: 0", "Equipment: tow hook"),
    )
