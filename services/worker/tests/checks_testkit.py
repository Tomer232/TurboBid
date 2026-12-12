"""Fakes for the document check tests (spec 006c, NF-34): the check routes of listing-service
(006a, 003, 001) and agent-service (006b, 004) as httpx MockTransports that share one
ordered call log. Each route answers from its default behaviour unless a test puts its own
responder in `overrides`."""

from __future__ import annotations

import json
import re
import threading
from collections.abc import Callable
from typing import Any

import httpx
from worker_testkit import LISTING_ID, MODEL_KEY, problem

PLATE = "12345678"
BUCKET = "turbobid-files"
# Strings that must never reach a log line (NF-30, AC-17).
FILE_NAME = "dana-cohen-licence-scan.pdf"
VIN = "WVWZZZ1JZXW000001"
OTHER_VIN = "WVWZZZ1JZXW999999"
QUOTE = "מספר שלדה WVWZZZ1JZXW000001"

Responder = Callable[[httpx.Request], httpx.Response]

_ROUTES: list[tuple[str, str, re.Pattern[str]]] = [
    ("GET", "live_listing_ids", re.compile(r"^/internal/v1/listings/live-ids$")),
    ("GET", "list_documents", re.compile(r"^/internal/v1/listings/([^/]+)/documents$")),
    ("POST", "evaluate", re.compile(r"^/internal/v1/listings/([^/]+)/evaluate$")),
    ("POST", "transition", re.compile(r"^/internal/v1/listings/([^/]+)/transitions$")),
    ("GET", "get_listing", re.compile(r"^/internal/v1/listings/([^/]+)$")),
    ("PUT", "store_reading", re.compile(r"^/internal/v1/documents/([^/]+)/reading$")),
    ("PUT", "check_status", re.compile(r"^/internal/v1/documents/([^/]+)/check-status$")),
    (
        "POST",
        "start_document_check",
        re.compile(r"^/internal/v1/listings/[^/]+/documents/([^/]+)/checks/\d+/start$"),
    ),
    (
        "PUT",
        "complete_document_check",
        re.compile(r"^/internal/v1/listings/[^/]+/documents/([^/]+)/checks/\d+/result$"),
    ),
    ("POST", "read_document", re.compile(r"^/internal/v1/documents/read$")),
    ("POST", "transcribe_document", re.compile(r"^/internal/v1/documents/transcribe$")),
    ("PUT", "store_card", re.compile(r"^/internal/v1/chunks/listing-cards/([^/]+)$")),
    ("DELETE", "delete_chunks", re.compile(r"^/internal/v1/chunks/documents/([^/]+)$")),
    ("POST", "refresh_model_stats", re.compile(r"^/internal/v1/chunks/model-stats/refresh$")),
]

WRITE_ROUTES = {
    "read_document",
    "store_reading",
    "check_status",
    "refresh_model_stats",
    "evaluate",
    "transition",
    "store_card",
    "delete_chunks",
    "transcribe_document",
}


def reading(document_id: str, outcome: str = "read") -> dict[str, Any]:
    """A reading in the shape of the 006 overview, section 3."""
    if outcome != "read":
        return {
            "document_id": document_id,
            "outcome": outcome,
            "document_type": None,
            "read_method": "image",
            "issue_date": None,
            "issuer": None,
            "summary": None,
            "unreadable_reason": "illegible" if outcome == "unreadable" else None,
            "fields": [],
        }
    return {
        "document_id": document_id,
        "outcome": "read",
        "document_type": "inspection_report",
        "read_method": "text",
        "issue_date": "2026-11-20",
        "issuer": "מכון רישוי",
        "summary": None,
        "unreadable_reason": None,
        "fields": [
            {"name": "plate", "value": PLATE, "quote": PLATE, "page": 1, "status": "verified"},
            {"name": "vin", "value": VIN, "quote": QUOTE, "page": 1, "status": "verified"},
        ],
    }


def blocked_on_vin() -> httpx.Response:
    """A licence block as a listing-service released before spec 019 sends it: no `code`."""
    return httpx.Response(
        200, json={"blocked": {"fields": [{"name": "vin", "registry": VIN, "licence": OTHER_VIN}]}}
    )


MILEAGE_BLOCK = {"blocked": {"code": "mileage_evidence_missing", "fields": []}}


def blocked_on_mileage() -> httpx.Response:
    """Spec 019 ME-1, as a listing-service released before spec 022 sends it: a never-tested
    car with no odometer reading from any document."""
    return httpx.Response(200, json=MILEAGE_BLOCK)


def unverified_mileage(request: httpx.Request) -> httpx.Response:
    """037b: a car without verified mileage can go live with a yellow Seller badge."""
    listing_id = request.url.path.split("/")[-2]
    seller = {
        "badge": "seller",
        "colour": "yellow",
        "reasons": [
            {
                "rule_id": "seller.mileage_unverified",
                "level": "colour",
                "params": {"mileage": 31000},
                "fact_ids": [],
            }
        ],
        "coverage": {
            "present": 0,
            "possible": 5,
            "missing": [
                "vehicle_licence",
                "claims_report",
                "mileage",
                "service_records",
                "inspection_report",
            ],
        },
        "nudges": ["odometer_photo", "garage_invoice"],
    }
    body = {"blocked": None, "badges": [seller], "card_text": f"card of {listing_id}"}
    return httpx.Response(200, json={**body, "model": None})


class CheckServices:
    """Both services' check routes, for one listing (and any listing id on evaluate and the
    card store, for the nightly re-evaluation)."""

    def __init__(
        self,
        *,
        status: str = "checking",
        documents: dict[str, str] | None = None,
        live_ids: list[str] | None = None,
        check_attempt: int | None = None,
    ) -> None:
        self.status = status
        self.check_attempt = check_attempt  # None: a listing-service from before spec 017
        self.publication_revision: int | None = None
        self.evaluation_revision: int | None = None  # None: from before spec 051c
        self.documents = dict(documents or {})  # document id -> status, oldest first
        self.document_attempts: dict[str, int] = {}
        self.live_ids = list(live_ids or [])
        self.overrides: dict[str, Responder] = {}
        self.calls: list[str] = []
        self.requests: list[httpx.Request] = []
        self.transitions: list[dict[str, Any]] = []
        self.stored_readings: dict[str, dict[str, Any]] = {}
        self.cards: dict[str, str] = {}
        self._lock = threading.Lock()

    # ---------- transports ----------

    def handle(self, request: httpx.Request) -> httpx.Response:
        for method, name, pattern in _ROUTES:
            match = pattern.match(request.url.path)
            if request.method == method and match:
                target = match.group(1) if match.groups() else ""
                if name in ("read_document", "transcribe_document"):
                    target = json.loads(request.content)["document_id"]
                if name == "check_status":
                    target = f"{target} {json.loads(request.content)['status']}"
                with self._lock:
                    self.calls.append(f"{name} {target}".strip())
                    self.requests.append(request)
                if name in self.overrides:
                    return self.overrides[name](request)
                return getattr(self, name)(request, target)
        return problem(404, "not_found")

    def client_transport(self) -> httpx.MockTransport:
        return httpx.MockTransport(self.handle)

    # ---------- what happened ----------

    def calls_to(self, name: str) -> list[str]:
        return [c for c in self.calls if c.split(" ")[0] == name]

    def writes(self) -> list[str]:
        return [c for c in self.calls if c.split(" ")[0] in WRITE_ROUTES]

    def index(self, call: str) -> int:
        return self.calls.index(call)

    def went_live(self) -> bool:
        return any(t["to"] == "live" for t in self.transitions)

    # ---------- default behaviour of each route ----------

    def get_listing(self, _request: httpx.Request, listing_id: str) -> httpx.Response:
        body = {
            "id": listing_id,
            "status": self.status,
            "plate": PLATE,
            "model_key": MODEL_KEY,
            "vin": VIN,
        }
        if self.check_attempt is not None:
            body["check_attempt"] = self.check_attempt
        if self.publication_revision is not None:
            body["publication_revision"] = self.publication_revision
        if self.evaluation_revision is not None:
            body["evaluation_revision"] = self.evaluation_revision
        return httpx.Response(200, json=body)

    def list_documents(self, _request: httpx.Request, listing_id: str) -> httpx.Response:
        items = [
            {
                "id": document_id,
                "original_filename": FILE_NAME,
                "content_type": "application/pdf",
                "size_bytes": 1024,
                "page_count": 1,
                "status": status,
                "check_attempt": self.document_attempts.get(document_id, 0),
                "document_type": "insurance_policy" if status == "read" else None,
                "issue_date": "2026-08-01" if status == "read" else None,
                "issuer": "Harel Insurance" if status == "read" else None,
                "created_at": "2026-12-03T10:00:00+00:00",
                "sha256": "0" * 64,
                "s3_bucket": BUCKET,
                "s3_key": f"listings/{listing_id}/documents/{document_id}.pdf",
            }
            for document_id, status in self.documents.items()
        ]
        return httpx.Response(200, json={"items": items})

    def read_document(self, request: httpx.Request, _target: str = "") -> httpx.Response:
        return httpx.Response(200, json=reading(json.loads(request.content)["document_id"]))

    def transcribe_document(self, request: httpx.Request, document_id: str) -> httpx.Response:
        return httpx.Response(
            200,
            json={
                "document_id": document_id,
                "pages": 2,
                "chunks": 3,
                "missing_pages": [],
                "incomplete_pages": [],
                "truncated_pages": [],
                "input_tokens": 14000,
                "output_tokens": 3000,
            },
        )

    def store_reading(self, request: httpx.Request, document_id: str) -> httpx.Response:
        body = json.loads(request.content)
        with self._lock:
            self.stored_readings[document_id] = body
            self.documents[document_id] = body["outcome"]
        return httpx.Response(200, json={"status": body["outcome"]})

    def evaluate(self, _request: httpx.Request, listing_id: str) -> httpx.Response:
        return httpx.Response(
            200,
            json={
                "blocked": None,
                "badges": [{"badge": "seller", "colour": "green", "reasons": []}],
                "card_text": f"card of {listing_id}",
                "model": None,
            },
        )

    def transition(self, request: httpx.Request, _listing_id: str) -> httpx.Response:
        body = json.loads(request.content)
        if body["to"] != self.status:
            if self.status != "checking":
                return problem(409, "invalid_transition")
            self.status = body["to"]
            self.transitions.append(body)
        return httpx.Response(200, json={"id": LISTING_ID, "status": self.status})

    def live_listing_ids(self, _request: httpx.Request, _target: str) -> httpx.Response:
        return httpx.Response(200, json={"listing_ids": self.live_ids})

    def store_card(self, request: httpx.Request, listing_id: str) -> httpx.Response:
        self.cards[listing_id] = json.loads(request.content)["text"]
        return httpx.Response(200, json={"embedded": True})

    def delete_chunks(self, _request: httpx.Request, _document_id: str) -> httpx.Response:
        return httpx.Response(204)

    def check_status(self, _request: httpx.Request, _target: str) -> httpx.Response:
        return httpx.Response(200, json={})

    def refresh_model_stats(self, _request: httpx.Request, _target: str) -> httpx.Response:
        return httpx.Response(200, json={"refreshed": 1, "removed": 0})

    def check_statuses(self, document_id: str) -> list[str]:
        """The statuses the worker set on one document, in order (016 CP-2)."""
        return [c.split(" ")[2] for c in self.calls_to("check_status") if document_id in c]
