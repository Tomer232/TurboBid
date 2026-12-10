"""Translate a question or its seller's reply into the site language (spec 040b TR-3).

The text comes from the database, never from the request, so the route cannot translate
arbitrary text. A user may translate only what they can already see. Nothing is stored.
"""

from __future__ import annotations

import uuid

from fastapi import APIRouter, Request
from sqlalchemy import select
from tb_common.errors import ProblemError
from tb_common.openapi import errors

from listing.agent_client import AgentClient, AgentUnavailable
from listing.auth import DB, CurrentUser
from listing.listings import PUBLIC_STATUSES
from listing.models import Listing, Question, User
from listing.questions import AI_RETRY_AFTER_SECONDS, PUBLIC_QUESTION_STATUSES
from listing.schemas import TranslationIn, TranslationOut

router = APIRouter(tags=["questions"])


def can_see(question: Question, listing: Listing, user: User) -> bool:
    """The question routes' visibility: listed on a public listing (QA-9), or on a listing
    the user sells, or the user's own question."""
    listed = listing.status in PUBLIC_STATUSES and question.status in PUBLIC_QUESTION_STATUSES
    return listed or user.id in (listing.seller_id, question.asker_id)


@router.post(
    "/questions/{question_id}/translation",
    response_model=TranslationOut,
    responses=errors(
        (401, "not_authenticated"),
        (404, "question_not_found"),
        (404, "reply_not_found"),
        (422, "validation_error"),
        (503, "model_unavailable"),
    ),
)
def translate_question(
    question_id: uuid.UUID, body: TranslationIn, user: CurrentUser, db: DB, request: Request
) -> TranslationOut:
    """TR-3: one agent-service call per press. A removed question is not found (spec 033)."""
    row = db.execute(
        select(Question, Listing)
        .join(Listing, Listing.id == Question.listing_id)
        .where(Question.id == question_id, Question.removed_at.is_(None))
    ).first()
    if row is None or not can_see(*row, user):
        raise ProblemError(404, "question_not_found", "No such question.")
    question = row.Question
    text = question.text if body.part == "question" else question.seller_reply
    if text is None:
        raise ProblemError(404, "reply_not_found", "This question has no reply.")
    # The text is read; no transaction stays open while agent-service answers.
    db.rollback()
    agent: AgentClient = request.app.state.agent_client
    try:
        return TranslationOut(text=agent.translate(text, body.target))
    except AgentUnavailable as exc:
        raise ProblemError(
            503,
            "model_unavailable",
            "Translation is unavailable. Try again later.",
            headers={"Retry-After": str(AI_RETRY_AFTER_SECONDS)},
        ) from exc
