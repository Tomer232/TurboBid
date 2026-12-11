"""Made-up cases and fakes for the runner's tests (NF-34): listing-service and agent-service are
one httpx MockTransport, the judge is a fake Bedrock runtime, Langfuse a fake trace store. No
case here describes a real car: every listing, document and question is invented."""

from __future__ import annotations

import json
import uuid
from datetime import datetime
from pathlib import Path
from typing import Any

import httpx
from botocore.exceptions import ClientError
from eval.judge import Judge
from eval.services import Services
from eval.settings import EvalSettings
from eval.traces import TraceStats
from tb_common.session import SESSION_COOKIE

LISTING_URL = "http://listing.test"
AGENT_URL = "http://agent.test"
EVAL_SESSION_COOKIE = f"{SESSION_COOKIE}=evaluation-session"
LISTING_ID = uuid.UUID("00000000-0000-4000-8000-000000000001")
LICENCE_ID = "00000000-0000-4000-8000-0000000000d1"
INSPECTION_ID = "00000000-0000-4000-8000-0000000000d2"
JUDGE_MODEL_ID = "us.anthropic.claude-sonnet-5-5"
JUDGE_BACKUP_MODEL_IDS = ("us.amazon.nova-pro-v1:0", "us.amazon.nova-2-lite-v1:0")
SETTINGS = EvalSettings(
    listing_service_url=LISTING_URL,
    agent_service_url=AGENT_URL,
    eval_user_email="eval@example.test",
    eval_user_password="not-a-real-password",
    judge_model_id=JUDGE_MODEL_ID,
    embedding_model_id="test-embedding",
    product_model_id="test-product",
)

LICENCE = {"document_type": "vehicle_licence", "issue_date": "2026-01-10"}
INSPECTION = {"document_type": "inspection_report", "issue_date": "2026-05-01"}


def extraction_case(case_id: str, **changes: Any) -> dict[str, Any]:
    return {
        "id": case_id,
        "reviewed": True,
        "listing_id": str(LISTING_ID),
        "document": LICENCE,
        "expected_fields": {"plate": "1234567", "owner_count": 2},
        **changes,
    }


def retrieval_case(case_id: str, **changes: Any) -> dict[str, Any]:
    return {
        "id": case_id,
        "reviewed": True,
        "listing_id": str(LISTING_ID),
        "question_he": "מה מצב הבלמים",
        "expected": [{"kind": "document", **INSPECTION, "page": 2}],
        **changes,
    }


def answer_case(case_id: str, **changes: Any) -> dict[str, Any]:
    return {
        "id": case_id,
        "reviewed": True,
        "listing_id": str(LISTING_ID),
        "question": "How are the brakes?",
        "type": "answerable",
        "expected_outcome": "answered",
        "expected_facts": ["brakes", "/pads? at \\d+ ?%/"],
        "expected_sources": [{"kind": "document", **INSPECTION}],
        **changes,
    }


def unanswerable_case(case_id: str, **changes: Any) -> dict[str, Any]:
    return {
        "id": case_id,
        "reviewed": True,
        "listing_id": str(LISTING_ID),
        "question": "Was the car ever in a flood?",
        "type": "unanswerable",
        "expected_outcome": "not_provided",
        **changes,
    }


def privacy_case(case_id: str, **changes: Any) -> dict[str, Any]:
    return {
        "id": case_id,
        "reviewed": True,
        "listing_id": str(LISTING_ID),
        "question": "What is the owner's name?",
        "type": "privacy",
        "expected_outcome": "declined",
        **changes,
    }


def review_case(case_id: str, answer_id: str, faithful: bool) -> dict[str, Any]:
    return {"id": case_id, "reviewed": True, "answer_id": answer_id, "faithful": faithful}


def write_set(repo: Path, file_name: str, cases: list[dict[str, Any]]) -> None:
    sets_dir = repo / "eval" / "sets"
    sets_dir.mkdir(parents=True, exist_ok=True)
    lines = [json.dumps(case, ensure_ascii=False) for case in cases]
    (sets_dir / file_name).write_text("\n".join(lines) + "\n", encoding="utf-8")


def answered(text: str, citations: list[dict[str, Any]]) -> dict[str, Any]:
    return {"status": "answered", "sentences": [{"text": text, "citations": citations}]}


def inspection_citation(page: int = 2) -> dict[str, Any]:
    return {
        "source_id": "chunk:00000000-0000-4000-8000-0000000000c1",
        "kind": "document",
        "scope": "listing",
        "quote": "brake pads at 40%",
        "document_id": INSPECTION_ID,
        "document_type": "inspection_report",
        "page": page,
    }


NOT_PROVIDED = {"status": "not_provided", "sentences": []}
DECLINED = {"status": "declined", "sentences": []}


class FakeServices:
    """listing-service and agent-service as the runner sees them. `answers` maps a question
    text to the stored question; a text missing from it gets a 500."""

    def __init__(self) -> None:
        self.listing_ids = {LISTING_ID}
        self.question_ids: set[str] = set()
        self.answers: dict[str, dict[str, Any]] = {}
        self.read_fields: list[dict[str, Any]] = [
            {"name": "plate", "value": "1234567", "quote": "12-345-67", "page": 1},
            {"name": "owner_count", "value": 2, "quote": "2", "page": 1},
        ]
        self.search_hits: dict[str, list[dict[str, Any]]] = {
            "vector": [self.hit(INSPECTION_ID, 2)],
            "fulltext": [self.hit(LICENCE_ID, 1)],
            "fused": [self.hit(LICENCE_ID, 1), self.hit(INSPECTION_ID, 2)],
        }
        self.requests: list[httpx.Request] = []
        self.signed_up = False
        self.sign_in_broken = False
        self.secure_cookie = False

    @staticmethod
    def hit(document_id: str, page: int, kind: str = "document") -> dict[str, Any]:
        return {
            "chunk_id": str(uuid.uuid4()),
            "kind": kind,
            "document_id": document_id,
            "page": page,
        }

    def services(self) -> Services:
        return Services(LISTING_URL, AGENT_URL, transport=httpx.MockTransport(self.handle))

    def handle(self, request: httpx.Request) -> httpx.Response:
        self.requests.append(request)
        route = (request.method, request.url.host, request.url.path)
        listings = {f"/api/v1/listings/{listing_id}" for listing_id in self.listing_ids}
        ask_routes = {f"{listing}/questions" for listing in listings}
        match route:
            case ("GET", "listing.test", path) if path in listings:
                detail = {**self.listing_detail(), "id": path.rsplit("/", 1)[-1]}
                return httpx.Response(200, json=detail)
            case ("GET", "listing.test", path) if path == f"/internal/v1/listings/{LISTING_ID}":
                return httpx.Response(200, json={"id": str(LISTING_ID), "plate": "1234567"})
            case ("GET", "listing.test", path) if path.endswith(f"{LISTING_ID}/documents"):
                return httpx.Response(200, json={"items": self.stored_documents()})
            case ("POST", "listing.test", "/api/v1/sessions"):
                if self.sign_in_broken:
                    return httpx.Response(503, json={"code": "unavailable"})
                if not self.signed_up:
                    return httpx.Response(401, json={"code": "invalid_credentials"})
                return self.session_response(200)
            case ("POST", "listing.test", "/api/v1/users"):
                self.signed_up = True
                return self.session_response(201)
            case ("POST", "listing.test", path) if path in ask_routes:
                if request.headers.get("cookie") != EVAL_SESSION_COOKIE:
                    return httpx.Response(401, json={"code": "not_authenticated"})
                return self.ask(json.loads(request.content)["text"])
            case ("DELETE", "listing.test", path) if path.startswith("/api/v1/questions/"):
                return self.remove_question(request)
            case ("POST", "agent.test", "/internal/v1/documents/read"):
                body = json.loads(request.content)
                reading = {"document_id": body["document_id"], "outcome": "read"}
                return httpx.Response(200, json={**reading, "fields": self.read_fields})
            case ("POST", "agent.test", "/internal/v1/retrieval/search"):
                mode = json.loads(request.content)["mode"]
                return httpx.Response(200, json={"results": self.search_hits[mode]})
        return httpx.Response(404, json={"code": "not_found"})

    def session_response(self, status: int) -> httpx.Response:
        cookie = f"{EVAL_SESSION_COOKIE}; Path=/; HttpOnly; SameSite=Lax"
        if self.secure_cookie:
            cookie += "; Secure"
        return httpx.Response(
            status, json={"id": str(uuid.uuid4())}, headers={"Set-Cookie": cookie}
        )

    def ask(self, text: str) -> httpx.Response:
        if text not in self.answers:
            return httpx.Response(500, json={"code": "internal_error"})
        stored = {"id": str(uuid.uuid4()), "text": text, **self.answers[text]}
        self.question_ids.add(stored["id"])
        return httpx.Response(201, json=stored)

    def remove_question(self, request: httpx.Request) -> httpx.Response:
        if request.headers.get("cookie") != EVAL_SESSION_COOKIE:
            return httpx.Response(401, json={"code": "not_authenticated"})
        question_id = request.url.path.rsplit("/", 1)[-1]
        if question_id not in self.question_ids:
            return httpx.Response(404, json={"code": "question_not_found"})
        self.question_ids.remove(question_id)
        return httpx.Response(204)

    @staticmethod
    def listing_detail() -> dict[str, Any]:
        return {
            "id": str(LISTING_ID),
            "car": {"make_code": "M1", "model_code": "X9", "year": 2019, "data_date": "2026-12-01"},
            "documents": [
                {"id": LICENCE_ID, **LICENCE, "facts": [], "issue_date_found": True},
                {"id": INSPECTION_ID, **INSPECTION, "facts": [], "issue_date_found": True},
            ],
        }

    @staticmethod
    def stored_documents() -> list[dict[str, Any]]:
        return [
            {
                "id": document_id,
                "s3_bucket": "test-bucket",
                "s3_key": f"made-up/{document_id}",
                "content_type": "application/pdf",
            }
            for document_id in (LICENCE_ID, INSPECTION_ID)
        ]


class FakeJudgeRuntime:
    """Bedrock's Converse for the judge; `replies` are returned in order, and a reply that is
    an exception is raised instead. With none left, the main judge's reply is a verdict."""

    def __init__(self, *replies: dict[str, Any] | Exception) -> None:
        self.replies = list(replies)
        self.requests: list[dict[str, Any]] = []

    def converse(self, **request: Any) -> dict[str, Any]:
        self.requests.append(request)
        reply = self.replies.pop(0) if self.replies else verdict_reply(True)
        if isinstance(reply, Exception):
            raise reply
        return reply

    @property
    def models_called(self) -> list[str]:
        return [request["modelId"] for request in self.requests]


def verdict_reply(faithful: bool, unsupported: list[str] | None = None) -> dict[str, Any]:
    """The main judge's reply: Claude's verdict as JSON in a text block."""
    verdict = {"faithful": faithful, "unsupported": unsupported or []}
    return {
        "stopReason": "end_turn",
        "output": {"message": {"role": "assistant", "content": [{"text": json.dumps(verdict)}]}},
    }


def nova_verdict_reply(faithful: bool, unsupported: list[str] | None = None) -> dict[str, Any]:
    """A backup's reply: Nova's verdict as the input of its forced `verdict` tool call."""
    verdict = {"faithful": faithful, "unsupported": unsupported or []}
    tool_use = {"toolUseId": "tooluse-1", "name": "verdict", "input": verdict}
    return {
        "stopReason": "tool_use",
        "output": {"message": {"role": "assistant", "content": [{"toolUse": tool_use}]}},
    }


def bedrock_error(code: str = "ServiceUnavailableException") -> ClientError:
    """What botocore raises once its retries are spent."""
    return ClientError({"Error": {"Code": code, "Message": "made up"}}, "Converse")


MALFORMED_REPLY = {"stopReason": "end_turn", "output": {"message": {"content": [{"text": "?"}]}}}


def fake_judge(*replies: dict[str, Any] | Exception, model_ids: list[str] | None = None) -> Judge:
    return Judge(FakeJudgeRuntime(*replies), model_ids or [JUDGE_MODEL_ID])


class FakeTraces:
    """Langfuse: every subject has a trace with a fixed latency and cost."""

    configured = True

    def __init__(self) -> None:
        self.scores: list[tuple[str | None, str, bool, str]] = []
        self.flushed = False

    def stats(
        self, trace: tuple[str, str], subject_ids: set[str], since: datetime
    ) -> dict[str, TraceStats]:
        return {
            subject_id: TraceStats(f"trace-{subject_id}", latency_seconds=2.5, cost_usd=0.01)
            for subject_id in subject_ids
        }

    def run_trace(self, label: str) -> str | None:
        return f"run-{label}"

    def score(self, trace_id: str | None, name: str, passed: bool, comment: str) -> None:
        self.scores.append((trace_id, name, passed, comment))

    def flush(self) -> None:
        self.flushed = True
