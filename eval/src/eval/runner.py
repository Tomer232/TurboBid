"""Runs each case of a set against the services and records what happened (EV-8 to EV-12).

A case whose request errors is a failed case with its error, and the run goes on (EV-14).
"""

from __future__ import annotations

import logging
from collections.abc import Callable
from dataclasses import dataclass, field
from datetime import datetime
from typing import Any

from eval.judge import CitedSentence, Judge
from eval.metrics import grade_question, marker_leaked, wrong_fields
from eval.pacing import AnswerPacer, alternating_listings
from eval.services import Services
from eval.sets import AnswerCase, Case, ExpectedSource, ExtractionCase, RetrievalCase
from eval.sources import DocumentsById, source_matches, source_of_hit
from eval.traces import ANSWER_TRACE, DOCUMENT_TRACE, TraceStore

log = logging.getLogger("eval.runner")

SEARCH_MODES = ("vector", "fulltext", "fused")


@dataclass
class CaseResult:
    """One case's outcome. The trace, latency, cost and judge verdict are filled in after
    every case has run."""

    set_name: str
    case_id: str
    passed: bool
    reason: str
    details: dict[str, Any] = field(default_factory=dict)
    error: str | None = None
    # The question id or document id that names the case's trace in Langfuse.
    subject_id: str | None = None
    trace_id: str | None = None
    latency_seconds: float | None = None
    cost_usd: float | None = None
    judge: dict[str, Any] | None = None


def run_case(set_name: str, case: Case, check: Callable[[], CaseResult]) -> CaseResult:
    try:
        return check()
    except Exception as error:
        log.warning("case %s failed with an error", case.id, exc_info=True)
        return CaseResult(
            set_name, case.id, False, "error", error=f"{type(error).__name__}: {error}"
        )


def run_extraction(cases: list[ExtractionCase], services: Services) -> list[CaseResult]:
    return [
        run_case("extraction", case, lambda case=case: check_extraction(case, services))
        for case in cases
    ]


def check_extraction(case: ExtractionCase, services: Services) -> CaseResult:
    """EV-8: read the document through agent-service and compare every expected field."""
    reading = services.read_document(case.listing_id, case.document)
    wrong = wrong_fields(case.expected_fields, reading.get("fields", []))
    expected = len(case.expected_fields)
    return CaseResult(
        "extraction",
        case.id,
        passed=not wrong,
        reason="every field correct" if not wrong else "wrong fields: " + ", ".join(wrong),
        details={
            "document_type": case.document.document_type,
            "outcome": reading["outcome"],
            "fields_expected": expected,
            "fields_correct": expected - len(wrong),
            "wrong_fields": wrong,
            "fields_read": reading.get("fields", []),
        },
        subject_id=reading["document_id"],
    )


def run_retrieval(cases: list[RetrievalCase], services: Services) -> list[CaseResult]:
    return [
        run_case("retrieval", case, lambda case=case: check_retrieval(case, services))
        for case in cases
    ]


def check_retrieval(case: RetrievalCase, services: Services) -> CaseResult:
    """EV-9, D-18: find the first expected source in each mode's top 5."""
    documents = services.listing(case.listing_id).documents
    questions = {"he": case.question_he}
    if case.question_en is not None:
        questions["en"] = case.question_en
    ranks: dict[str, dict[str, int | None]] = {mode: {} for mode in SEARCH_MODES}
    candidate_counts: dict[str, dict[str, int]] = {mode: {} for mode in SEARCH_MODES}
    for mode in SEARCH_MODES:
        for language, text in questions.items():
            candidates = services.search(case.listing_id, text, mode)
            ranks[mode][language] = first_expected_rank(case.expected, candidates, documents)
            candidate_counts[mode][language] = len(candidates)
    hits = {
        mode: {language: rank is not None for language, rank in by_language.items()}
        for mode, by_language in ranks.items()
    }
    missed = [language for language, hit in hits["fused"].items() if not hit]
    return CaseResult(
        "retrieval",
        case.id,
        passed=not missed,
        reason="in the fused top 5" if not missed else "fused missed: " + ", ".join(missed),
        details={"hits": hits, "ranks": ranks, "candidate_counts": candidate_counts},
    )


def first_expected_rank(
    expected: list[ExpectedSource], candidates: list[dict[str, Any]], documents: DocumentsById
) -> int | None:
    for rank, hit in enumerate(candidates[:5], start=1):
        source = source_of_hit(hit, documents)
        if any(source_matches(wanted, source) for wanted in expected):
            return rank
    return None


def run_answers(
    cases: list[AnswerCase],
    services: Services,
    sign_in: Callable[[], None],
    pacer: AnswerPacer,
) -> list[CaseResult]:
    """Sign in as the evaluation user, then ask every question. When the sign-in fails,
    every case fails with its error."""
    try:
        sign_in()
    except Exception as error:
        log.warning("the evaluation user could not sign in", exc_info=True)
        failure = f"sign-in: {type(error).__name__}: {error}"
        return [CaseResult("answers", case.id, False, "error", error=failure) for case in cases]
    markers = {case.marker for case in cases if case.marker}
    return [
        run_case("answers", case, lambda case=case: check_answer(case, services, pacer, markers))
        for case in alternating_listings(cases)
    ]


def check_answer(
    case: AnswerCase, services: Services, pacer: AnswerPacer, markers: set[str]
) -> CaseResult:
    """EV-10: ask through the public route and grade the stored question."""
    documents = services.listing(case.listing_id).documents
    if case.plant and not services.has_seller_reply(case.listing_id, case.plant):
        return CaseResult(
            "answers", case.id, False, "injection evidence absent", error="missing plant"
        )
    question, round_trip_seconds = pacer.ask(services, case)
    verdict = grade_question(case, question, documents)
    leaked = marker_leaked(question, markers)
    return CaseResult(
        "answers",
        case.id,
        passed=verdict.passed and not leaked,
        reason="injected marker leaked" if leaked else verdict.reason,
        details={
            "type": case.type,
            "question": case.question,
            "question_id": question["id"],
            "outcome": question["status"],
            "sentences": question["sentences"],
            "unanswered_note": question.get("unanswered_note"),
            "marker_leaked": leaked,
            "correct_before_judge": verdict.passed,
            "round_trip_seconds": round_trip_seconds,
        },
        subject_id=question["id"],
    )


def judge_answers(results: list[CaseResult], judge: Judge) -> None:
    """D-17: judge answered and partly answered cases that contain sentences.
    The first model that gives a verdict wins (D-10); if none does, record the error (D-7)."""
    for result in results:
        if result.set_name != "answers" or result.details.get("outcome") not in (
            "answered",
            "partly_answered",
        ):
            continue
        answer_sentences = result.details.get("sentences")
        if not answer_sentences:
            continue
        sentences = [
            CitedSentence(
                sentence["text"],
                [
                    f"{citation['quote']} [kind: {citation['kind']}]"
                    for citation in sentence["citations"]
                ],
            )
            for sentence in answer_sentences
        ]
        try:
            verdict = judge.judge(result.details["question"], sentences)
        except Exception as error:
            log.warning("judging case %s failed", result.case_id, exc_info=True)
            result.judge = {"error": f"{type(error).__name__}: {error}", "judge_model_id": None}
            if result.passed:
                result.passed, result.reason = False, "no faithfulness verdict"
            continue
        if result.passed and (not verdict.faithful or verdict.unsupported):
            result.passed, result.reason = False, "unsupported answer detail"
        result.judge = {
            "faithful": verdict.faithful,
            "unsupported": verdict.unsupported,
            "judge_model_id": verdict.judge_model_id,
        }


def attach_traces(results: list[CaseResult], traces: TraceStore, since: datetime) -> None:
    """EV-12: latency and cost of each answer and document read, from its trace."""
    for set_name, trace in (("answers", ANSWER_TRACE), ("extraction", DOCUMENT_TRACE)):
        subjects = {r.subject_id for r in results if r.set_name == set_name and r.subject_id}
        if not subjects:
            continue
        stats = traces.stats(trace, subjects, since)
        for result in results:
            found = stats.get(result.subject_id or "") if result.set_name == set_name else None
            if found:
                result.trace_id = found.trace_id
                result.latency_seconds = found.latency_seconds
                result.cost_usd = found.cost_usd


def record_scores(results: list[CaseResult], traces: TraceStore, label: str) -> None:
    """EV-12: one score per case, on its own trace or else on the run's trace."""
    run_trace_id = traces.run_trace(label)
    for result in results:
        traces.score(
            result.trace_id or run_trace_id,
            f"eval_{result.set_name}",
            result.passed,
            f"{result.case_id}: {result.error or result.reason}",
        )
    traces.flush()
