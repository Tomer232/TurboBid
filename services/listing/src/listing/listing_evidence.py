"""What a listing shows of its evidence: badges, documents and facts (spec 006a V-1 to V-3).

Buyers see badges without nudges, each read car document's verified facts with quote and
page (D-12), and the registry and seller facts without their values (C-12.a). A check-only
document (spec 047 SC-1) is shown to no buyer, and no badge reason cites it for them. The
seller also sees the nudges, every document with its status and the unverified facts (NF-24).
Nobody sees a file, its key or the rank key.
"""

from __future__ import annotations

import uuid
from collections import defaultdict
from collections.abc import Iterable
from dataclasses import replace
from datetime import datetime
from typing import Any

from sqlalchemy import select
from sqlalchemy.orm import Session

from listing import badge_rules, publication
from listing.badge_rules import BADGES
from listing.buyer_guard import VIN_FACT_NAMES, BuyerGuard
from listing.models import (
    CAR_DOCUMENT_TYPES,
    Badge,
    Document,
    DocumentCheckStatus,
    DocumentStatus,
    Fact,
    FactSource,
    FactStatus,
    History,
    LicensedGarage,
    Listing,
    Publication,
)
from listing.schemas import (
    BadgeColourOut,
    BadgeOut,
    DocumentFactOut,
    LicenceIssueOut,
    ListingDocumentOut,
    ListingFactOut,
    ReasonOut,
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
        captured_at=document.captured_at,
        submitted_at=document.submitted_at,
        read_method=document.read_method,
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
    ids = list(listing_ids)
    pairs = published_pairs(db, ids)
    rows = db.scalars(select(Badge).where(Badge.listing_id.in_(set(ids).difference(pairs))))
    by_listing: dict[uuid.UUID, list[Badge]] = defaultdict(list)
    # Find explanations and email consume the same safe reasons as detail.
    for key, pair in pairs.items():
        by_listing[key] = [
            Badge(
                listing_id=key,
                **b.model_dump(
                    mode="json", by_alias=True, include={"badge", "colour", "coverage", "reasons"}
                ),
                nudges=[],
            )
            for b in pair
        ]
    for badge in sorted(rows, key=lambda b: BADGES.index(b.badge)):
        by_listing[badge.listing_id].append(badge)
    return by_listing


def published_pairs(db: Session, ids: list[uuid.UUID]) -> dict[uuid.UUID, list[BadgeOut]]:
    if publication.mode(db) != "live":
        return {}
    rows = db.scalars(select(Publication).where(Publication.listing_id.in_(ids)))
    return {
        row.listing_id: [BadgeOut(**data, snapshot_revision=row.revision) for data in row.badges]
        for row in rows
    }


def badge_colours(
    db: Session, listing_ids: Iterable[uuid.UUID]
) -> dict[uuid.UUID, list[BadgeColourOut]]:
    """For lists: each listing's badge colours, in one query."""
    ids = list(listing_ids)
    pairs = published_pairs(db, ids)
    summaries = {
        key: [
            BadgeColourOut(
                badge=b.badge,
                colour=b.colour,
                seller_level=b.seller_level,
                headline_code=b.headline_code,
                completed_groups=b.completed_groups,
                snapshot_revision=b.snapshot_revision,
                has_notice=any(r.level == "notice" for r in b.reasons),
            )
            for b in badges
        ]
        for key, badges in pairs.items()
    }
    if len(pairs) == len(ids):
        return summaries
    return summaries | {
        listing_id: [
            BadgeColourOut(
                badge=b.badge,
                colour=b.colour,
                has_notice=any(reason["level"] == "notice" for reason in b.reasons),
            )
            for b in badges
        ]
        for listing_id, badges in badges_of(db, set(ids).difference(pairs)).items()
    }


def public_badges(db: Session, listing_id: uuid.UUID) -> list[BadgeOut]:
    if pair := published_pairs(db, [listing_id]).get(listing_id):
        return pair
    badges = [
        BadgeOut(badge=b.badge, colour=b.colour, reasons=b.reasons, coverage=b.coverage)
        for b in badges_of(db, [listing_id])[listing_id]
    ]
    return without_check_only_sources(badges, check_only_ids(db, listing_id))


def check_only_ids(db: Session, listing_id: uuid.UUID) -> set[str]:
    """The ids of the listing's check-only documents and of their facts."""
    ids = set()
    for document, facts in documents_with_facts(db, listing_id):
        if document.document_type not in CAR_DOCUMENT_TYPES:
            ids.add(str(document.id))
            ids.update(str(fact.id) for fact in facts)
    return ids


def without_check_only_sources(badges: list[BadgeOut], hidden_ids: set[str]) -> list[BadgeOut]:
    """Spec 047 SC-4: every reason stays, with its colour and text, but no longer names a
    check-only document or one of its facts as its source."""
    return [
        badge.model_copy(
            update={
                "reasons": [
                    reason.model_copy(
                        update={
                            "params": _without_documents(reason.params, hidden_ids),
                            "fact_ids": [f for f in reason.fact_ids if str(f) not in hidden_ids],
                        }
                    )
                    for reason in badge.reasons
                ]
            }
        )
        for badge in badges
    ]


def _without_documents(params: Any, hidden_ids: set[str]) -> Any:
    """Reason params with each `document_id` that names a hidden document removed, at any depth
    (a mileage reading nests its document)."""
    if isinstance(params, dict):
        return {
            key: _without_documents(value, hidden_ids)
            for key, value in params.items()
            if not (key == "document_id" and str(value) in hidden_ids)
        }
    if isinstance(params, list):
        return [_without_documents(item, hidden_ids) for item in params]
    return params


def seller_badges(db: Session, listing_id: uuid.UUID) -> list[SellerBadgeOut]:
    if pair := published_pairs(db, [listing_id]).get(listing_id):
        return [
            SellerBadgeOut(
                **b.model_dump(by_alias=True), nudges=[], snapshot_revision=b.snapshot_revision
            )
            for b in pair
        ]
    return [
        SellerBadgeOut(
            badge=b.badge, colour=b.colour, reasons=b.reasons, coverage=b.coverage, nudges=b.nudges
        )
        for b in badges_of(db, [listing_id])[listing_id]
    ]


def badge_out(badge: badge_rules.BadgeResult) -> SellerBadgeOut:
    return SellerBadgeOut(
        badge=badge.badge,
        colour=badge.colour,
        reasons=[
            ReasonOut(
                rule_id=reason.rule_id,
                level=reason.level,
                params=reason.params,
                fact_ids=list(reason.fact_ids),
            )
            for reason in badge.reasons
        ],
        coverage={
            "present": badge.coverage.present,
            "possible": badge.coverage.possible,
            "missing": list(badge.coverage.missing),
        },
        nudges=list(badge.nudges),
    )


def _registered_garages(db: Session, values: Iterable[object]) -> dict[str, str | None]:
    numbers = {badge_rules.station_number(value) for value in values}
    # The registry stores licence numbers as signed PostgreSQL bigint values.
    keys = [int(number) for number in numbers if number is not None and int(number) <= 2**63 - 1]
    if not keys:
        return {}
    rows = db.execute(
        select(LicensedGarage.licence_number, LicensedGarage.name).where(
            LicensedGarage.licence_number.in_(keys)
        )
    )
    return {str(number): name for number, name in rows}


def with_registry_history(
    db: Session, plate: str, inputs: badge_rules.RuleInputs
) -> badge_rules.RuleInputs:
    rows = db.scalars(
        select(History).where(
            History.plate == plate, History.field.in_(["last_test_km", "last_test_date"])
        )
    )
    history = tuple(
        badge_rules.HistoryRow(row.field, row.old_value, row.seen_until) for row in rows
    )
    stations = _registered_garages(
        db,
        (
            fact.value
            for fact in inputs.facts
            if fact.status == "verified" and fact.name == "inspection.station_licence_number"
        ),
    )
    return replace(inputs, history=history, licensed_stations=frozenset(stations))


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


def _garage_licence(fact: Fact) -> bool:
    return fact.status == FactStatus.verified and badge_rules.is_garage_licence_field(fact.name)


def _garage_names(
    db: Session, documents: list[tuple[Document, list[Fact]]]
) -> dict[str, str | None]:
    return _registered_garages(
        db, (fact.value for _, facts in documents for fact in facts if _garage_licence(fact))
    )


def _document_fact[DocumentFactModel: DocumentFactOut](
    model: type[DocumentFactModel], fact: Fact, garages: dict[str, str | None]
) -> DocumentFactModel:
    result = model.model_validate(fact, from_attributes=True)
    if _garage_licence(fact) and (number := badge_rules.station_number(fact.value)) in garages:
        result.garage_registered = True
        result.registered_garage_name = garages[number]
    return result


def public_documents(db: Session, listing_id: uuid.UUID) -> list[ListingDocumentOut]:
    """Read car documents only, with their verified facts (V-1, spec 047 SC-3). Every value
    and quote passes the buyer guard, and VIN facts are left out (043 GD-4d, GD-5)."""
    documents = documents_with_facts(db, listing_id)
    garages = _garage_names(db, documents)
    guard = BuyerGuard(db.get(Listing, listing_id))
    return [
        ListingDocumentOut(
            id=document.id,
            document_type=document.document_type,
            issue_date=document.issue_date,
            issue_date_found=document.issue_date_found,
            facts=[
                _guarded_fact(_document_fact(DocumentFactOut, f, garages), guard)
                for f in facts
                if f.status == FactStatus.verified.value and f.name not in VIN_FACT_NAMES
            ],
        )
        for document, facts in documents
        if document.status == DocumentStatus.read.value
        and document.document_type in CAR_DOCUMENT_TYPES
    ]


def _guarded_fact(fact: DocumentFactOut, guard: BuyerGuard) -> DocumentFactOut:
    quote = guard.text(fact.quote) if fact.quote is not None else None
    return fact.model_copy(update={"value": guard.value(fact.value), "quote": quote})


def seller_document(
    document: Document,
    facts: list[Fact],
    now: datetime,
    garages: dict[str, str | None] | None = None,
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
        licence_issue=(
            LicenceIssueOut.model_validate(document.licence_block)
            if document.licence_block
            else None
        ),
        facts=[_document_fact(SellerDocumentFactOut, fact, garages or {}) for fact in facts],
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
    documents = documents_with_facts(db, listing_id)
    garages = _garage_names(db, documents)
    return [seller_document(document, facts, now, garages) for document, facts in documents]


def public_facts(
    db: Session, listing_id: uuid.UUID, *, for_seller: bool = False
) -> list[ListingFactOut]:
    """The registry and seller facts, so a reason can name its source (C-12.a). Only the
    seller sees the VIN facts (043 GD-5)."""
    query = select(Fact).where(
        Fact.listing_id == listing_id,
        Fact.source.in_([FactSource.registry.value, FactSource.seller.value]),
    )
    if not for_seller:
        query = query.where(Fact.name.not_in(VIN_FACT_NAMES))
    facts = db.scalars(query.order_by(Fact.source, Fact.name))
    return [ListingFactOut.model_validate(f, from_attributes=True) for f in facts]
