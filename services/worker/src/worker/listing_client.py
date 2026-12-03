"""listing-service's internal routes the worker calls.

Spec 002:
- `POST /internal/v1/listings/{id}/close`: `200` listing with `outcome`; `404 listing_not_found`,
  `409 not_due` (body carries `ends_at`), `409 invalid_transition`.
- `GET /internal/v1/listings/due`: `200` `{"listing_ids": [...]}`, the `live` listings whose
  `ends_at` has passed (empty list when none are due).

Spec 006a (with 001 and 003), used by the document checks of spec 006c:
- `GET /internal/v1/listings/{id}`: `200 {id, status, plate}`; `404 listing_not_found`.
- `GET /internal/v1/listings/{id}/documents`: `200 {items: [...]}` with each document's status
  and S3 location.
- `PUT /internal/v1/documents/{id}/reading`: `200 {status}`.
- `POST /internal/v1/listings/{id}/evaluate`: `200` with `blocked` null and `card_text`, or
  `blocked: {fields: [{name, registry, licence}]}`.
- `POST /internal/v1/listings/{id}/transitions`: `200` listing.
- `GET /internal/v1/listings/live-ids`: `200 {listing_ids}`.

Any other 4xx from the 006a routes raises RejectedRequest (006c O-7).
"""

from __future__ import annotations

import enum
from dataclasses import dataclass
from datetime import datetime
from typing import Any

from worker.service_client import ServiceClient, require_status, response_json
from worker.timeutil import parse_utc

CLOSE_PATH = "/internal/v1/listings/{listing_id}/close"
DUE_PATH = "/internal/v1/listings/due"
LISTING_PATH = "/internal/v1/listings/{listing_id}"
DOCUMENTS_PATH = "/internal/v1/listings/{listing_id}/documents"
READING_PATH = "/internal/v1/documents/{document_id}/reading"
EVALUATE_PATH = "/internal/v1/listings/{listing_id}/evaluate"
TRANSITIONS_PATH = "/internal/v1/listings/{listing_id}/transitions"
LIVE_IDS_PATH = "/internal/v1/listings/live-ids"


class CloseOutcome(enum.StrEnum):
    CLOSED = "closed"
    NOT_DUE = "not_due"
    NOT_FOUND = "listing_not_found"
    INVALID_TRANSITION = "invalid_transition"


@dataclass(frozen=True)
class CloseResult:
    outcome: CloseOutcome
    ends_at: datetime | None = None  # set for NOT_DUE


@dataclass(frozen=True)
class ListingRef:
    id: str
    status: str
    plate: str


@dataclass(frozen=True)
class DocumentRef:
    """Where a document's file is and whether it still needs reading. The seller's file
    name is deliberately not kept: it must never reach a log line (NF-30)."""

    id: str
    status: str
    s3_bucket: str
    s3_key: str
    content_type: str


@dataclass(frozen=True)
class Evaluation:
    """The result of "evaluate". `blocked_fields` is set when the uploaded licence
    contradicts the registry (C-2); otherwise `card_text` holds the listing card."""

    blocked_fields: list[dict[str, Any]] | None
    card_text: str


class UnexpectedResponse(RuntimeError):
    """listing-service answered something the interface does not list. Raised so the
    message is redelivered and, if it keeps happening, ends in the dead-letter queue."""


class ListingClient:
    def __init__(self, client: ServiceClient) -> None:
        self._client = client

    def close_listing(self, listing_id: str) -> CloseResult:
        response = self._client.request("POST", CLOSE_PATH.format(listing_id=listing_id))
        body = response_json(response)
        code = body.get("code")
        if response.status_code == 200:
            return CloseResult(CloseOutcome.CLOSED)
        # A 404 with any other code (e.g. `not_found`, unknown route) means the route is
        # missing, not the listing: that is raised below rather than treated as done.
        if response.status_code == 404 and code == "listing_not_found":
            return CloseResult(CloseOutcome.NOT_FOUND)
        if response.status_code == 409 and code == "not_due":
            raw = body.get("ends_at")
            if not isinstance(raw, str):
                raise UnexpectedResponse("409 not_due without ends_at")
            return CloseResult(CloseOutcome.NOT_DUE, ends_at=parse_utc(raw))
        if response.status_code == 409 and code == "invalid_transition":
            return CloseResult(CloseOutcome.INVALID_TRANSITION)
        raise UnexpectedResponse(f"close returned {response.status_code} {code}")

    def due_listing_ids(self) -> list[str]:
        response = self._client.request("GET", DUE_PATH)
        if response.status_code != 200:
            raise UnexpectedResponse(f"due returned {response.status_code}")
        return _ids(response.json())

    def get_listing(self, listing_id: str) -> ListingRef | None:
        """The listing's status and plate, or None when listing-service does not know it."""
        response = self._client.request("GET", LISTING_PATH.format(listing_id=listing_id))
        code = response_json(response).get("code")
        if response.status_code == 404 and code == "listing_not_found":
            return None
        require_status(response, 200, f"GET {LISTING_PATH}")
        body = response_json(response)
        status, plate = body.get("status"), body.get("plate")
        if not isinstance(status, str) or not isinstance(plate, str):
            raise UnexpectedResponse("listing response lacks status or plate")
        return ListingRef(id=listing_id, status=status, plate=plate)

    def list_documents(self, listing_id: str) -> list[DocumentRef]:
        response = self._client.request("GET", DOCUMENTS_PATH.format(listing_id=listing_id))
        require_status(response, 200, f"GET {DOCUMENTS_PATH}")
        items = response_json(response).get("items")
        if not isinstance(items, list):
            raise UnexpectedResponse('documents response is not {"items": [...]}')
        return [_document(item) for item in items]

    def store_reading(self, document_id: str, reading: dict[str, Any]) -> None:
        response = self._client.request(
            "PUT", READING_PATH.format(document_id=document_id), json=reading
        )
        require_status(response, 200, f"PUT {READING_PATH}")

    def evaluate(self, listing_id: str) -> Evaluation:
        response = self._client.request("POST", EVALUATE_PATH.format(listing_id=listing_id))
        require_status(response, 200, f"POST {EVALUATE_PATH}")
        body = response_json(response)
        blocked = body.get("blocked")
        if isinstance(blocked, dict) and isinstance(blocked.get("fields"), list):
            return Evaluation(blocked_fields=blocked["fields"], card_text="")
        card_text = body.get("card_text")
        if blocked is not None or not isinstance(card_text, str):
            raise UnexpectedResponse("evaluate response is neither blocked nor a card text")
        return Evaluation(blocked_fields=None, card_text=card_text)

    def transition(self, listing_id: str, to: str, reason: dict[str, Any]) -> None:
        response = self._client.request(
            "POST",
            TRANSITIONS_PATH.format(listing_id=listing_id),
            json={"to": to, "reason": reason},
        )
        require_status(response, 200, f"POST {TRANSITIONS_PATH}")

    def live_listing_ids(self) -> list[str]:
        response = self._client.request("GET", LIVE_IDS_PATH)
        require_status(response, 200, f"GET {LIVE_IDS_PATH}")
        return _ids(response_json(response))


def _ids(data: Any) -> list[str]:
    """`{"listing_ids": ["<uuid>", ...]}`, possibly empty (the due and live-ids routes).
    Anything else raises UnexpectedResponse."""
    ids = data.get("listing_ids") if isinstance(data, dict) else None
    if not isinstance(ids, list) or not all(isinstance(i, str) for i in ids):
        raise UnexpectedResponse('response is not {"listing_ids": [string, ...]}')
    return ids


def _document(item: Any) -> DocumentRef:
    try:
        return DocumentRef(
            id=str(item["id"]),
            status=str(item["status"]),
            s3_bucket=str(item["s3_bucket"]),
            s3_key=str(item["s3_key"]),
            content_type=str(item["content_type"]),
        )
    except (KeyError, TypeError) as exc:
        raise UnexpectedResponse("a document in the list lacks a required field") from exc
