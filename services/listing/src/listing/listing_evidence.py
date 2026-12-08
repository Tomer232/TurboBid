"""What a listing shows of its evidence: badges, documents and facts (spec 006a V-1 to V-3).

Buyers see badges without nudges, each read document's verified facts with quote and
page (D-12), and the registry and seller facts without their values (C-12.a). The seller
also sees the nudges, every document with its status and the unverified facts (NF-24).
Nobody sees a file, its key or the rank key.
"""

from __future__ import annotations

import uuid
from collections import defaultdict
from collections.abc import Iterable
from datetime import datetime

from sqlalchemy import select
from sqlalchemy.orm import Session

from listing import badge_rules
from listing.badge_rules import BADGES
from listing.models import (
    Badge,
    Document,
    DocumentCheckStatus,
    DocumentStatus,
    Fact,
    FactSource,
    FactStatus,
    ReadMethod,
)
from listing.schemas import (
    BadgeColourOut,
    BadgeOut,
    DocumentFactOut,
    ListingDocumentOut,
    ListingFactOut,
    SellerBadgeOut,
    SellerDocumentFactOut,
    SellerListingDocumentOut,
)


def rule_fact(fact: Fact) -> badge_rules.Fact:
    return badge_rules.Fact(
        id=str(fact.id),
        source=fact.source,
        name=fact.name,
        value=fact.value,
        status=fact.status,
        as_of=fact.as_of,
        document_id=str(fact.document_id) if fact.document_id else None,
    )


def rule_document(document: Document) -> badge_rules.Document:
    return badge_rules.Document(
        id=str(document.id),
        document_type=document.document_type,
        issue_date=document.issue_date,
        issue_date_found=bool(document.issue_date_found),
        uploaded_at=document.created_at,
        read_method=document.read_method or ReadMethod.text.value,
    )


def read_documents(db: Session, listing_id: uuid.UUID) -> list[Document]:
    return list(
        db.scalars(
            select(Document).where(
                Document.listing_id == listing_id, Document.status == DocumentStatus.read.value
            )
        )
    )


def badges_of(db: Session, listing_ids: Iterable[uuid.UUID]) -> dict[uuid.UUID, list[Badge]]:
    rows = db.scalars(select(Badge).where(Badge.listing_id.in_(list(listing_ids))))
    by_listing: dict[uuid.UUID, list[Badge]] = defaultdict(list)
    for badge in sorted(rows, key=lambda b: BADGES.index(b.badge)):
        by_listing[badge.listing_id].append(badge)
    return by_listing


def badge_colours(
    db: Session, listing_ids: Iterable[uuid.UUID]
) -> dict[uuid.UUID, list[BadgeColourOut]]:
    """For lists: each listing's badge colours, in one query."""
    return {
        listing_id: [BadgeColourOut(badge=b.badge, colour=b.colour) for b in badges]
        for listing_id, badges in badges_of(db, listing_ids).items()
    }


def public_badges(db: Session, listing_id: uuid.UUID) -> list[BadgeOut]:
    return [
        BadgeOut(badge=b.badge, colour=b.colour, reasons=b.reasons, coverage=b.coverage)
        for b in badges_of(db, [listing_id])[listing_id]
    ]


def seller_badges(db: Session, listing_id: uuid.UUID) -> list[SellerBadgeOut]:
    return [
        SellerBadgeOut(
            badge=b.badge, colour=b.colour, reasons=b.reasons, coverage=b.coverage, nudges=b.nudges
        )
        for b in badges_of(db, [listing_id])[listing_id]
    ]


def documents_with_facts(db: Session, listing_id: uuid.UUID) -> list[tuple[Document, list[Fact]]]:
    rows = db.execute(
        select(Document, Fact)
        .outerjoin(Fact, Document.id == Fact.document_id)
        .where(Document.listing_id == listing_id)
        .order_by(Document.created_at, Document.id, Fact.name, Fact.id)
    )
    documents: dict[uuid.UUID, tuple[Document, list[Fact]]] = {}
    for document, fact in rows:
        _, facts = documents.setdefault(document.id, (document, []))
        if fact is not None:
            facts.append(fact)
    return list(documents.values())


def public_documents(db: Session, listing_id: uuid.UUID) -> list[ListingDocumentOut]:
    """Read documents only, with their verified facts (V-1)."""
    return [
        ListingDocumentOut(
            id=document.id,
            document_type=document.document_type,
            issue_date=document.issue_date,
            issue_date_found=document.issue_date_found,
            facts=[
                DocumentFactOut.model_validate(f, from_attributes=True)
                for f in facts
                if f.status == FactStatus.verified.value
            ],
        )
        for document, facts in documents_with_facts(db, listing_id)
        if document.status == DocumentStatus.read.value
    ]


def seller_document(
    document: Document, facts: list[Fact], now: datetime
) -> SellerListingDocumentOut:
    status = document.check_status
    failure = document.check_failure
    if status in (
        DocumentCheckStatus.pending,
        DocumentCheckStatus.reading,
    ) and not document.check_active(now):
        status = DocumentCheckStatus.failed
        failure = "service_failure"
    if status == DocumentCheckStatus.failed and document.status == DocumentStatus.uploaded:
        failure = failure or "service_failure"
    return SellerListingDocumentOut(
        id=document.id,
        original_filename=document.original_filename,
        status=document.status,
        document_type=document.document_type,
        issue_date=document.issue_date,
        issue_date_found=document.issue_date_found,
        unreadable_reason=document.unreadable_reason,
        facts=[SellerDocumentFactOut.model_validate(f, from_attributes=True) for f in facts],
        check_status=status,
        check_attempt=document.check_attempt,
        check_failure=failure,
        prior_result=document.status == DocumentStatus.read
        and (
            status in (DocumentCheckStatus.pending, DocumentCheckStatus.reading)
            or failure is not None
        ),
        summary=document.summary,
    )


def seller_documents(
    db: Session, listing_id: uuid.UUID, now: datetime
) -> list[SellerListingDocumentOut]:
    """Every document, whatever its status, with every fact (V-2)."""
    return [
        seller_document(document, facts, now)
        for document, facts in documents_with_facts(db, listing_id)
    ]


def public_facts(db: Session, listing_id: uuid.UUID) -> list[ListingFactOut]:
    """The registry and seller facts, so a reason can name its source (C-12.a)."""
    facts = db.scalars(
        select(Fact)
        .where(
            Fact.listing_id == listing_id,
            Fact.source.in_([FactSource.registry.value, FactSource.seller.value]),
        )
        .order_by(Fact.source, Fact.name)
    )
    return [ListingFactOut.model_validate(f, from_attributes=True) for f in facts]
