"""Answering one buyer question on a listing (spec 008b): `POST /internal/v1/answers`.

Called by listing-service only, with the listing context a buyer may see. Nothing about the
question is stored here; the chunk store is only read (QB-1).
"""

from __future__ import annotations

import logging
from time import monotonic

from botocore.exceptions import BotoCoreError, ClientError
from fastapi import APIRouter, Request
from sqlalchemy.orm import Session
from tb_common.openapi import errors
from tb_common.vehicle_catalog import vehicle_catalog

from agent.assistant import Assistant, answer_of_run, declined, guarded_answer
from agent.bedrock import BedrockClient, ModelUnavailable
from agent.catalog_answers import direct_catalog_answer, needs_clarification
from agent.db import DB
from agent.document_text import ListingGuard, listing_private_terms
from agent.schemas import AnswerIn, AnswerOut, FactSource
from agent.tracing import GuardedTracer

log = logging.getLogger("agent.answers")

router = APIRouter(tags=["answers"])

# QA-11: leave a second of listing-service's 25 s timeout for the HTTP round trip.
ANSWER_BUDGET_SECONDS = 24.0

# 043 GD-7: the money the listing shows from its own sources, never masked in an answer.
LISTING_MONEY_FACTS = frozenset({"list_price_nis"})


@router.post(
    "/answers",
    response_model=AnswerOut,
    responses=errors(
        (409, "embedding_model_mismatch"), (422, "validation_error"), (503, "ai_unavailable")
    ),
)
def answer_question(body: AnswerIn, request: Request, db: DB) -> AnswerOut:
    """Run the assistant on one question and return its outcome, with only the sentences
    whose quotes were found in their sources (QB-5)."""
    started = monotonic()
    state = request.app.state
    guard = listing_guard(db, body)
    timings = {"guard_ms": round((monotonic() - started) * 1000)}
    direct = answer_without_model(db, body)
    if direct is not None:
        timings["total_ms"] = round((monotonic() - started) * 1000)
        tracer = GuardedTracer(state.bedrock.tracer, guard.text)
        return traced_answer_without_model(tracer, body, guarded_answer(direct, guard), timings)
    # 043 TR-2: nothing reaches Langfuse from this run without passing the guard.
    bedrock: BedrockClient = state.bedrock
    bedrock = bedrock.for_answer(
        GuardedTracer(bedrock.tracer, guard.text), started + ANSWER_BUDGET_SECONDS
    )
    # QB-12: one trace per question, read with the other questions on the same listing.
    with bedrock.tracer.session(str(body.listing.id)):
        trace = bedrock.tracer.start_trace(
            "answer",
            as_type="agent",
            metadata={"question_id": str(body.question_id), "listing_id": str(body.listing.id)},
            input_data=body.text,
        )
        assistant_started = monotonic()
        try:
            run = Assistant(body, db, bedrock, state.answer_model, trace, guard).run()
            checking_started = monotonic()
            timings["assistant_ms"] = round((checking_started - assistant_started) * 1000)
            answer = guarded_answer(answer_of_run(run, body.facts, body.text), guard)
        except Exception as exc:
            now = monotonic()
            timings.setdefault("assistant_ms", round((now - assistant_started) * 1000))
            timings["total_ms"] = round((now - started) * 1000)
            bedrock.tracer.end(trace, error=type(exc).__name__, metadata=timings)
            # QB-11: listing-service reads any status but 200 and 503 as a bug, so a Bedrock
            # error that is not retried (a refused request) is ai_unavailable too.
            if isinstance(exc, ClientError | BotoCoreError):
                raise ModelUnavailable(type(exc).__name__) from exc
            raise
        now = monotonic()
        timings["checking_ms"] = round((now - checking_started) * 1000)
        timings["total_ms"] = round((now - started) * 1000)
        bedrock.tracer.end(
            trace,
            output={
                "outcome": answer.outcome,
                "sentences": [sentence.text for sentence in answer.sentences],
            },
            metadata={**timings, "model_steps": run["model_steps"], "sources": len(run["sources"])},
        )
    log.info(
        "question answered",
        extra={
            "question_id": str(body.question_id),
            "listing_id": str(body.listing.id),
            "outcome": answer.outcome,
            "model_steps": run["model_steps"],
        },
    )
    return answer


def answer_without_model(db: Session, question: AnswerIn) -> AnswerOut | None:
    """Spec 063B: a question that only points is declined, and a simple catalog question is
    answered from its facts, both without a model call."""
    if needs_clarification(question.text):
        return declined()
    return direct_catalog_answer(db, question)


def traced_answer_without_model(
    tracer: GuardedTracer, question: AnswerIn, answer: AnswerOut, timings: dict[str, int]
) -> AnswerOut:
    """The same trace and log line as a model's answer, with no model step."""
    with tracer.session(str(question.listing.id)):
        trace = tracer.start_trace(
            "answer",
            as_type="agent",
            metadata={
                "question_id": str(question.question_id),
                "listing_id": str(question.listing.id),
            },
            input_data=question.text,
        )
        tracer.end(
            trace,
            output={
                "outcome": answer.outcome,
                "sentences": [sentence.text for sentence in answer.sentences],
            },
            metadata={
                **timings,
                "model_steps": 0,
                "answered_by": "catalog" if answer.sentences else "clarification",
                "catalog_revision": vehicle_catalog().revision,
                "sources": len({c.source_id for s in answer.sentences for c in s.citations}),
            },
        )
    log.info(
        "question answered",
        extra={
            "question_id": str(question.question_id),
            "listing_id": str(question.listing.id),
            "outcome": answer.outcome,
            "model_steps": 0,
        },
    )
    return answer


def listing_guard(db: Session, question: AnswerIn) -> ListingGuard:
    """The listing's stored private terms. Kept: the plate (GD-3) and the listing's own money
    from a source other than a document, the registry list price (GD-7)."""
    with db.begin():
        terms = listing_private_terms(db, question.listing.id)
    kept = [
        str(fact.value)
        for fact in question.facts
        if fact.name == "plate"
        or (fact.name in LISTING_MONEY_FACTS and fact.source != FactSource.document)
    ]
    return ListingGuard(terms, kept)
