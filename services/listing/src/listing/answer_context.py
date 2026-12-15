"""What listing-service sends agent-service with a question (spec 008a QA-6).

Only what a buyer may see (NF-24): registry and seller facts, the verified facts of read car
documents with their type, quote and page (never a VIN, 043 GD-5), the badges with their
reasons, the model key with the revision of the comparison served for it (spec 060), the
seller's published replies on this listing (Q-9) and the model catalog facts the question calls
for (spec 063B). Never an unverified fact, a nudge, a file, a storage key or anything of a
check-only document (spec 047 SC-2): leaving those out of `document_revisions` also keeps their
chunks out of the search.
"""

from __future__ import annotations

import uuid

from sqlalchemy import and_, or_, select
from sqlalchemy.orm import Session

from listing.buyer_guard import VIN_FACT_NAMES
from listing.catalog_facts import with_catalog_facts
from listing.disclosure_text import description, heading
from listing.listing_evidence import public_badges, rule_document
from listing.model_stats import current_model_stats, model_ref
from listing.models import (
    CAR_DOCUMENT_TYPES,
    Document,
    DocumentStatus,
    Fact,
    FactStatus,
    Listing,
    Question,
    QuestionStatus,
)
from listing.schemas import (
    AnswerRequest,
    ContextBadge,
    ContextFact,
    ContextListing,
    ContextReason,
    ContextStatement,
)

# agent-service's BadgeIn.reasons accepts at most 50 entries.
MAX_AGENT_BADGE_REASONS = 50


def answer_request(
    db: Session, listing: Listing, question: Question, stale_days: int
) -> AnswerRequest:
    model_stats = current_model_stats(db, listing.car, stale_days)
    return AnswerRequest(
        question_id=question.id,
        text=question.text,
        language=question.language,
        listing=ContextListing(
            id=listing.id,
            model_key=model_ref(listing.car),
            model_stats_revision=model_stats.run_id if model_stats else None,
            document_revisions=dict(
                db.execute(
                    select(Document.id, Document.reading_revision).where(
                        Document.listing_id == listing.id,
                        Document.status == DocumentStatus.read,
                        Document.document_type.in_(CAR_DOCUMENT_TYPES),
                    )
                ).all()
            ),
        ),
        facts=with_catalog_facts(
            db, listing, question.text, buyer_visible_facts(db, listing.id), stale_days
        ),
        badges=badge_reasons(db, listing.id, question.language),
        statements=seller_statements(db, listing.id),
    )


def buyer_visible_facts(db: Session, listing_id: uuid.UUID) -> list[ContextFact]:
    rows = db.execute(
        select(Fact, Document)
        .outerjoin(Document, Document.id == Fact.document_id)
        .where(
            Fact.listing_id == listing_id,
            Fact.status == FactStatus.verified.value,
            Fact.name.not_in(VIN_FACT_NAMES),
            or_(
                Fact.document_id.is_(None),
                and_(
                    Document.status == DocumentStatus.read.value,
                    Document.document_type.in_(CAR_DOCUMENT_TYPES),
                ),
            ),
        )
        .order_by(Fact.source, Fact.name, Fact.id)
    )
    listing = db.get(Listing, listing_id)
    return [
        ContextFact(
            id=fact.id,
            source=fact.source,
            name=fact.name,
            value=fact.value,
            as_of=rule_document(document).capture_day
            if document and document.document_type == "odometer_photo"
            else fact.as_of,
            mileage_label=listing.advertised_mileage_label
            if listing and fact.source == "seller" and fact.name == "mileage"
            else None,
            document_id=fact.document_id,
            document_type=document.document_type if document else None,
            quote=fact.quote,
            page=fact.page,
        )
        for fact, document in rows
    ]


def badge_reasons(db: Session, listing_id: uuid.UUID, language: str) -> list[ContextBadge]:
    badges = []
    for badge in public_badges(db, listing_id):
        reasons = sorted(badge.reasons, key=lambda reason: reason.level != "colour")
        badges.append(
            ContextBadge(
                badge=badge.badge,
                colour=badge.colour,
                reasons=[
                    ContextReason(
                        rule_id=r.rule_id,
                        level=r.level,
                        params=r.params,
                        text=f"{heading(language, badge)} · {description(language, r)}"
                        if badge.snapshot_revision
                        else None,
                    )
                    for r in reasons[:MAX_AGENT_BADGE_REASONS]
                ],
            )
        )
    return badges


def seller_statements(db: Session, listing_id: uuid.UUID) -> list[ContextStatement]:
    """Q-9: the seller's replies on this listing are used to answer later questions, in
    their current text; a removed question's reply is not (spec 033 QM-2, QM-8)."""
    replied = db.scalars(
        select(Question)
        .where(
            Question.listing_id == listing_id,
            Question.status == QuestionStatus.answered_by_seller.value,
            Question.removed_at.is_(None),
        )
        .order_by(Question.seller_replied_at, Question.id)
    )
    return [
        ContextStatement(
            question_id=question.id,
            question_text=question.text,
            reply_text=question.seller_reply,
            replied_at=question.seller_replied_at,
        )
        for question in replied
    ]
