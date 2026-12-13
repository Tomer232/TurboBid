"""Questions on a listing (spec 008a): a buyer asks, agent-service answers with quotes, and
what the sources cannot answer goes to the seller, whose reply is published (Q-1 to Q-9). A
partly answered question can instead be published as it is (spec 034, Q-23).
"""

from __future__ import annotations

import re
import uuid
from datetime import datetime
from typing import Any

from fastapi import APIRouter, Request, Response
from sqlalchemy import delete, func, select, true
from sqlalchemy.orm import Session
from tb_common.errors import ProblemError
from tb_common.openapi import errors
from tb_common.request_id import get_request_id

from listing.agent_client import AgentClient, AgentUnavailable
from listing.answer_context import answer_request, badge_reasons
from listing.auction_answers import auction_intent, snapshot
from listing.auction_rules import accepts_bids
from listing.auth import DB, CurrentUser
from listing.buyer_guard import BuyerGuard
from listing.clock import Clock
from listing.listings import PUBLIC_STATUSES, PageNo, PageSize, add_event, load_for_update
from listing.models import (
    AuctionRequest,
    Document,
    Listing,
    ListingStatus,
    Question,
    QuestionStatus,
    User,
)
from listing.publication import digest, mode
from listing.rate_limit import RATE_LIMIT_WINDOW, hourly_limit_wait, lock_requester, rate_limited
from listing.schemas import (
    AnswerRequest,
    AnswerResult,
    AuctionAnswer,
    AwaitingReplyList,
    AwaitingReplyOut,
    CitationOut,
    ContextBadge,
    LocalizedText,
    QuestionIn,
    QuestionOut,
    QuestionPage,
    ReplyIn,
    SentenceOut,
)
from listing.settings import Settings

router = APIRouter(tags=["questions"])

QUESTION_FORWARDED = "question.forwarded"
QUESTION_ANSWERED = "question.answered"

AI_RETRY_AFTER_SECONDS = 10

HEBREW_LETTER = re.compile("[א-ת]")

# QA-3, spec 031 PA-4, spec 034 PP-1: the only status changes a question can make.
NEXT_STATUSES: dict[str, set[str]] = {
    QuestionStatus.pending.value: {
        QuestionStatus.answered.value,
        QuestionStatus.partly_answered.value,
        QuestionStatus.not_provided.value,
        QuestionStatus.declined.value,
        QuestionStatus.failed.value,
    },
    QuestionStatus.partly_answered.value: {
        QuestionStatus.answered_by_seller.value,
        QuestionStatus.accepted_by_seller.value,
    },
    QuestionStatus.not_provided.value: {QuestionStatus.answered_by_seller.value},
}

OUTCOME_STATUSES = {
    "answered": QuestionStatus.answered.value,
    "partly_answered": QuestionStatus.partly_answered.value,
    "not_provided": QuestionStatus.not_provided.value,
    "declined": QuestionStatus.declined.value,
}

# QA-7, spec 031 PA-3, PA-5: the statuses that send the question to the seller and wait
# for the reply.
AWAITING_REPLY_STATUSES = (
    QuestionStatus.partly_answered.value,
    QuestionStatus.not_provided.value,
)

# QA-4, spec 031 PA-1: the statuses whose answer has sentences cited to the sources.
CITED_STATUSES = (QuestionStatus.answered.value, QuestionStatus.partly_answered.value)

# QA-9: pending, declined and failed questions are never listed.
PUBLIC_QUESTION_STATUSES = (
    QuestionStatus.answered.value,
    *AWAITING_REPLY_STATUSES,
    QuestionStatus.answered_by_seller.value,
    QuestionStatus.accepted_by_seller.value,
)


def can_move(current: str, target: str) -> bool:
    return target in NEXT_STATUSES.get(current, set())


def question_language(text: str) -> str:
    """QA-5: Hebrew if the text holds at least one Hebrew letter, else English."""
    return "he" if HEBREW_LETTER.search(text) else "en"


def badge_version(badges: list[ContextBadge]) -> str:
    return digest([badge.model_dump(mode="json") for badge in badges])


def cites_badge(sentence: dict[str, Any]) -> bool:
    return any(c["source_id"].startswith("badge:") for c in sentence["citations"])


def visible_sentences(db: Session, question: Question) -> list[dict[str, Any]]:
    """Compare against the active reader, including after shadow cutover or rollback.
    Untagged historical answers were produced by the legacy reader only.
    """
    current = None
    visible = []
    for sentence in question.sentences:
        if cites_badge(sentence):
            version = sentence.get("badge_version")
            if version is None:
                if mode(db) == "live":
                    continue
            else:
                if current is None:
                    current = badge_version(
                        badge_reasons(db, question.listing_id, question.language)
                    )
                if version != current:
                    continue
        visible.append({"text": sentence["text"], "citations": sentence["citations"]})
    return visible


def question_view(
    db: Session,
    question: Question,
    asker_display_name: str,
    listing: Listing,
    *,
    for_seller: bool = False,
) -> QuestionOut:
    """The AI's sentences, quotes and note pass the listing's buyer guard; the seller's reply
    is shown as the seller wrote it (043 GD-4d). The document that would answer is guidance
    for the seller only, so every other reader gets null (059D BA-4)."""
    guard = BuyerGuard(listing)
    return QuestionOut(
        id=question.id,
        listing_id=question.listing_id,
        asker_id=question.asker_id,
        asker_display_name=asker_display_name,
        text=question.text,
        language=question.language,
        created_at=question.created_at,
        status=question.status,
        sentences=guard.sentences(visible_sentences(db, question)),
        suggested_document_type=question.suggested_document_type if for_seller else None,
        unanswered_note=guard.text(question.unanswered_note) if question.unanswered_note else None,
        seller_reply=question.seller_reply,
        seller_replied_at=question.seller_replied_at,
        seller_reply_edited_at=question.seller_reply_edited_at,
    )


def question_event(question: Question, seller_id: uuid.UUID) -> dict[str, Any]:
    return {
        "question_id": str(question.id),
        "listing_id": str(question.listing_id),
        "seller_id": str(seller_id),
        "asker_id": str(question.asker_id),
        "request_id": get_request_id(),
    }


def check_rate_limits(
    db: Session, listing_id: uuid.UUID, asker_id: uuid.UUID, now: datetime, settings: Settings
) -> None:
    """QA-2: one user's questions on this listing, and across all listings, in the last hour.
    Every question counts, whatever its status, and removed ones too (spec 033 QM-3), so
    removing does not buy more questions. Over both limits, the longer wait is the answer.
    The asker's lock keeps parallel questions on two listings from both passing the
    across-listings limit."""
    lock_requester(db, f"questions:user:{asker_id}")
    db.execute(
        delete(AuctionRequest).where(
            AuctionRequest.user_id == asker_id, AuctionRequest.created_at <= now - RATE_LIMIT_WINDOW
        )
    )
    requests = (
        select(Question.created_at, Question.listing_id)
        .where(Question.asker_id == asker_id)
        .union_all(
            select(AuctionRequest.created_at, AuctionRequest.listing_id).where(
                AuctionRequest.user_id == asker_id
            )
        )
        .subquery()
    )
    per_listing = settings.questions_per_listing_per_hour
    per_user = settings.questions_per_user_per_hour
    waits = [
        (
            hourly_limit_wait(
                db,
                requests.c.created_at,
                requests.c.listing_id == listing_id,
                now,
                per_listing,
            ),
            f"At most {per_listing} questions an hour on one listing.",
        ),
        (
            hourly_limit_wait(db, requests.c.created_at, true(), now, per_user),
            f"At most {per_user} questions an hour across all listings.",
        ),
    ]
    reached = [(wait, refusal) for wait, refusal in waits if wait is not None]
    if reached:
        wait, refusal = max(reached, key=lambda limit: limit[0])
        raise rate_limited(wait, refusal)


def open_question(
    db: Session,
    listing_id: uuid.UUID,
    asker: User,
    body: QuestionIn,
    clock: Clock,
    settings: Settings,
) -> tuple[Question, AnswerRequest] | AuctionAnswer:
    """QA-1, QA-2, QA-5: check eligibility, then commit a private lookup or pending Q&A."""
    listing = load_for_update(db, listing_id)
    is_seller = listing.seller_id == asker.id
    if listing.status not in PUBLIC_STATUSES and not is_seller:
        raise ProblemError(404, "listing_not_found", "No such listing.")
    if is_seller:
        raise ProblemError(403, "own_listing", "The seller cannot ask on their own listing.")
    now = clock()
    text = body.text
    intent = auction_intent(text)
    if listing.status != ListingStatus.live.value or (intent and not accepts_bids(listing, now)):
        raise ProblemError(409, "listing_not_live", "Questions are taken on live listings only.")
    check_rate_limits(db, listing.id, asker.id, now, settings)
    if intent:
        if not body.accept_auction:
            raise ProblemError(409, "refresh_required", "Refresh to see private auction answers.")
        answer = snapshot(db, listing, now, mixed=intent == "mixed")
        db.add(
            AuctionRequest(id=uuid.uuid4(), user_id=asker.id, listing_id=listing.id, created_at=now)
        )
        db.commit()
        return answer
    question = Question(
        id=uuid.uuid4(),
        listing_id=listing.id,
        asker_id=asker.id,
        text=text,
        language=question_language(text),
        status=QuestionStatus.pending.value,
        sentences=[],
        created_at=now,
    )
    db.add(question)
    request = answer_request(db, listing, question, settings.registry_stale_days)
    db.commit()
    return question, request


def locked_question(db: Session, question_id: uuid.UUID) -> Question:
    """Spec 033 QM-2: a removed question is not found, whatever is asked of it."""
    question = db.scalar(
        select(Question)
        .where(Question.id == question_id, Question.removed_at.is_(None))
        .execution_options(populate_existing=True)
        .with_for_update()
    )
    if question is None:
        raise ProblemError(404, "question_not_found", "No such question.")
    return question


def sentences_with_document_types(
    db: Session, listing_id: uuid.UUID, result: AnswerResult
) -> list[dict[str, Any]]:
    """agent-service cites a document by id; the web app also needs its type."""
    types = dict(
        db.execute(
            select(Document.id, Document.document_type).where(Document.listing_id == listing_id)
        ).all()
    )
    sentences = [
        SentenceOut(
            text=sentence.text,
            citations=[
                CitationOut(**citation.model_dump(), document_type=types.get(citation.document_id))
                for citation in sentence.citations
            ],
        )
        for sentence in result.sentences
    ]
    return [sentence.model_dump(mode="json") for sentence in sentences]


def store_answer(
    db: Session,
    question_id: uuid.UUID,
    result: AnswerResult,
    now: datetime,
    *,
    version: str | None = None,
) -> Question:
    """QA-4, QA-7, spec 031 PA-3: in a new transaction. A question no longer pending is left
    as it is. A partly answered question keeps its cited sentences and is forwarded to the
    seller like a not provided one."""
    question = locked_question(db, question_id)
    status = OUTCOME_STATUSES[result.outcome]
    if not can_move(question.status, status):
        db.rollback()
        return question
    question.status = status
    question.answered_at = now
    if status in CITED_STATUSES:
        sentences = sentences_with_document_types(db, question.listing_id, result)
        for sentence in sentences:
            if cites_badge(sentence):
                sentence["badge_version"] = version
        question.sentences = sentences
    if status == QuestionStatus.partly_answered.value:
        question.unanswered_note = result.unanswered_note
    if status in AWAITING_REPLY_STATUSES:
        question.suggested_document_type = result.suggested_document_type
        seller_id = db.scalar(select(Listing.seller_id).where(Listing.id == question.listing_id))
        add_event(db, QUESTION_FORWARDED, question_event(question, seller_id), now)
    db.commit()
    return question


def store_failure(db: Session, question_id: uuid.UUID) -> None:
    """QA-11: the question stays stored, as failed; asking again makes a new one."""
    question = locked_question(db, question_id)
    if can_move(question.status, QuestionStatus.failed.value):
        question.status = QuestionStatus.failed.value
    db.commit()


# ---------- routes ----------


@router.post(
    "/listings/{listing_id}/questions",
    status_code=201,
    response_model=QuestionOut | AuctionAnswer,
    responses=errors(
        (401, "not_authenticated"),
        (403, "own_listing"),
        (404, "listing_not_found"),
        (409, "listing_not_live"),
        (409, "refresh_required"),
        (422, "validation_error"),
        (429, "rate_limited"),
        (503, "ai_unavailable"),
    ),
)
def ask_question(
    listing_id: uuid.UUID,
    body: QuestionIn,
    user: CurrentUser,
    db: DB,
    request: Request,
    response: Response,
    clock: Clock,
) -> QuestionOut | AuctionAnswer:
    """QA-4: no database transaction is open while agent-service answers."""
    settings: Settings = request.app.state.settings
    opened = open_question(db, listing_id, user, body, clock, settings)
    if isinstance(opened, AuctionAnswer):
        response.headers["Cache-Control"] = "private, no-store"
        return opened
    question, context = opened
    agent: AgentClient = request.app.state.agent_client
    try:
        result = agent.answer(context)
    except AgentUnavailable as exc:
        store_failure(db, question.id)
        raise ProblemError(
            503,
            "ai_unavailable",
            "The assistant is unavailable. Send the question again later.",
            headers={"Retry-After": str(AI_RETRY_AFTER_SECONDS)},
        ) from exc
    answered = store_answer(db, question.id, result, clock(), version=badge_version(context.badges))
    # Activation may have changed readers while the model call was in flight.
    db.info["settings"] = request.app.state.settings
    return question_view(db, answered, user.display_name, db.get(Listing, listing_id))


@router.get(
    "/listings/{listing_id}/questions",
    response_model=QuestionPage,
    responses=errors((404, "listing_not_found"), (422, "validation_error")),
)
def list_questions(
    listing_id: uuid.UUID, db: DB, page: PageNo = 1, page_size: PageSize = 20
) -> QuestionPage:
    """QA-9: newest first, with display names and never an email. No sign-in needed."""
    listing = db.get(Listing, listing_id)
    if listing is None or listing.status not in PUBLIC_STATUSES:
        raise ProblemError(404, "listing_not_found", "No such listing.")
    listed = (
        select(Question, User.display_name)
        .join(User, User.id == Question.asker_id)
        .where(
            Question.listing_id == listing_id,
            Question.status.in_(PUBLIC_QUESTION_STATUSES),
            Question.removed_at.is_(None),
        )
    )
    total = db.scalar(select(func.count()).select_from(listed.subquery())) or 0
    rows = db.execute(
        listed.order_by(Question.created_at.desc(), Question.id)
        .offset((page - 1) * page_size)
        .limit(page_size)
    ).all()
    return QuestionPage(
        items=[question_view(db, question, name, listing) for question, name in rows],
        page=page,
        page_size=page_size,
        total=total,
    )


@router.post(
    "/questions/{question_id}/reply",
    response_model=QuestionOut,
    responses=errors(
        (401, "not_authenticated"),
        (403, "not_owner"),
        (404, "question_not_found"),
        (409, "question_not_awaiting_reply"),
        (422, "validation_error"),
    ),
)
def reply_to_question(
    question_id: uuid.UUID, body: ReplyIn, user: CurrentUser, db: DB, clock: Clock
) -> QuestionOut:
    """QA-8, spec 031 PA-4: the listing's seller answers a not_provided or partly_answered
    question, once. A partly answered question keeps its cited sentences."""
    question = locked_question(db, question_id)
    seller_id = db.scalar(select(Listing.seller_id).where(Listing.id == question.listing_id))
    if seller_id != user.id:
        raise ProblemError(403, "not_owner", "Only the listing's seller may reply.")
    if not can_move(question.status, QuestionStatus.answered_by_seller.value):
        raise ProblemError(
            409, "question_not_awaiting_reply", "This question is not waiting for a reply."
        )
    now = clock()
    question.status = QuestionStatus.answered_by_seller.value
    question.seller_reply = body.text
    question.seller_replied_at = now
    add_event(db, QUESTION_ANSWERED, question_event(question, seller_id), now)
    db.commit()
    asker = db.get(User, question.asker_id)
    listing = db.get(Listing, question.listing_id)
    return question_view(db, question, asker.display_name, listing, for_seller=True)


@router.post(
    "/questions/{question_id}/accept",
    response_model=QuestionOut,
    responses=errors(
        (401, "not_authenticated"),
        (403, "not_owner"),
        (404, "question_not_found"),
        (409, "question_not_partly_answered"),
    ),
)
def publish_as_is(question_id: uuid.UUID, user: CurrentUser, db: DB) -> QuestionOut:
    """Spec 034 PP-1 to PP-6: the listing's seller publishes a partly answered question as
    it is, without a reply. Its cited sentences and note stay. The listing's status is not
    checked, as for a reply. No event, so no notification, and no seller statement."""
    question = locked_question(db, question_id)
    seller_id = db.scalar(select(Listing.seller_id).where(Listing.id == question.listing_id))
    if seller_id != user.id:
        raise ProblemError(403, "not_owner", "Only the listing's seller may publish the answer.")
    if not can_move(question.status, QuestionStatus.accepted_by_seller.value):
        raise ProblemError(
            409,
            "question_not_partly_answered",
            "Only a partly answered question can be published as it is.",
        )
    question.status = QuestionStatus.accepted_by_seller.value
    db.commit()
    asker = db.get(User, question.asker_id)
    listing = db.get(Listing, question.listing_id)
    return question_view(db, question, asker.display_name, listing, for_seller=True)


def check_listing_live(db: Session, listing_id: uuid.UUID) -> None:
    """Spec 033 QM-5, QM-9: the Q&A a sale was decided on stays as the record."""
    status = db.scalar(select(Listing.status).where(Listing.id == listing_id))
    if status != ListingStatus.live.value:
        raise ProblemError(
            409, "listing_closed", "The Q&A of a closed listing can no longer change."
        )


@router.delete(
    "/questions/{question_id}",
    status_code=204,
    responses=errors(
        (401, "not_authenticated"),
        (403, "not_owner"),
        (404, "question_not_found"),
        (409, "listing_closed"),
    ),
)
def remove_question(question_id: uuid.UUID, user: CurrentUser, db: DB, clock: Clock) -> None:
    """Spec 033 QM-1 to QM-5: the listing's seller removes any listed question on it, the
    asker their own. The row stays, marked; no event and no notification."""
    question = locked_question(db, question_id)
    if question.status not in PUBLIC_QUESTION_STATUSES:
        raise ProblemError(404, "question_not_found", "No such question.")
    seller_id = db.scalar(select(Listing.seller_id).where(Listing.id == question.listing_id))
    if user.id not in (seller_id, question.asker_id):
        raise ProblemError(
            403, "not_owner", "Only the listing's seller or the asker may remove a question."
        )
    check_listing_live(db, question.listing_id)
    question.removed_at = clock()
    question.removed_by = user.id
    db.commit()


@router.patch(
    "/questions/{question_id}/reply",
    response_model=QuestionOut,
    responses=errors(
        (401, "not_authenticated"),
        (403, "not_owner"),
        (404, "question_not_found"),
        (409, "listing_closed"),
        (409, "question_not_answered_by_seller"),
        (422, "validation_error"),
    ),
)
def edit_reply(
    question_id: uuid.UUID, body: ReplyIn, user: CurrentUser, db: DB, clock: Clock
) -> QuestionOut:
    """Spec 033 QM-6 to QM-9: the seller replaces the text of their published reply. The
    first reply time stays; the earlier text is not kept. No event and no notification."""
    question = locked_question(db, question_id)
    seller_id = db.scalar(select(Listing.seller_id).where(Listing.id == question.listing_id))
    if seller_id != user.id:
        raise ProblemError(403, "not_owner", "Only the listing's seller may edit the reply.")
    check_listing_live(db, question.listing_id)
    if question.status != QuestionStatus.answered_by_seller.value:
        raise ProblemError(
            409, "question_not_answered_by_seller", "This question has no reply to edit."
        )
    question.seller_reply = body.text
    question.seller_reply_edited_at = clock()
    db.commit()
    asker = db.get(User, question.asker_id)
    listing = db.get(Listing, question.listing_id)
    return question_view(db, question, asker.display_name, listing, for_seller=True)


@router.get(
    "/users/me/questions/awaiting-reply",
    response_model=AwaitingReplyList,
    tags=["users"],
    responses=errors((401, "not_authenticated")),
)
def awaiting_reply(user: CurrentUser, db: DB) -> AwaitingReplyList:
    """QA-10, spec 031 PA-5: the seller's questions waiting for a reply across their
    listings, oldest first."""
    rows = db.execute(
        select(Question, User.display_name, Listing)
        .join(Listing, Listing.id == Question.listing_id)
        .join(User, User.id == Question.asker_id)
        .where(
            Listing.seller_id == user.id,
            Question.status.in_(AWAITING_REPLY_STATUSES),
            Question.removed_at.is_(None),
        )
        .order_by(Question.created_at, Question.id)
    ).all()
    return AwaitingReplyList(
        items=[
            AwaitingReplyOut(
                **question_view(db, question, name, listing, for_seller=True).model_dump(),
                listing_title=LocalizedText(he=listing.title_he, en=listing.title_en),
            )
            for question, name, listing in rows
        ]
    )
