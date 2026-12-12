"""D-15. Drop sentences that depended on withdrawn evidence before it disappears."""

from uuid import UUID

from sqlalchemy import select
from sqlalchemy.orm import Session

from listing.models import Document, Fact, Question, QuestionStatus


def withdraw_citations(
    db: Session,
    listing_id: UUID,
    document: Document | None = None,
    *,
    both_badges: bool = False,
    mileage: bool = False,
) -> None:
    sources = {"badge:car"}
    if mileage:
        sources.update(
            f"fact:{fact_id}"
            for fact_id in db.scalars(
                select(Fact.id).where(
                    Fact.listing_id == listing_id,
                    Fact.name.in_(("mileage", "odometer", "last_test_km")),
                )
            )
        )
    if both_badges:
        sources.add("badge:seller")
    documents = set()
    if document is not None:
        documents.add(str(document.id))
        sources.add("badge:seller")
        sources.update(
            f"fact:{fact_id}"
            for fact_id in db.scalars(select(Fact.id).where(Fact.document_id == document.id))
        )
    questions = db.scalars(
        select(Question)
        .where(Question.listing_id == listing_id, Question.removed_at.is_(None))
        .order_by(Question.id)
        .with_for_update()
    )
    for question in questions:
        if question.status == QuestionStatus.pending:
            # A request already in flight can still return the withdrawn text.
            question.status = QuestionStatus.failed
            continue
        kept = [
            sentence
            for sentence in question.sentences
            if not any(
                citation.get("source_id") in sources or citation.get("document_id") in documents
                for citation in sentence["citations"]
            )
        ]
        if len(kept) == len(question.sentences):
            continue
        question.sentences = kept
        if not kept and question.status in (
            QuestionStatus.answered,
            QuestionStatus.partly_answered,
            QuestionStatus.accepted_by_seller,
        ):
            question.status = QuestionStatus.not_provided
            question.unanswered_note = None
