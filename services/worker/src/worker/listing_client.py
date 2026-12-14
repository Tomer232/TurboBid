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

Spec 009a, for notifications:
- `GET /internal/v1/users/{id}`: `200 {id, email, display_name}`; `404 user_not_found`.
- `POST /internal/v1/notifications`: `201` new or `200` existing, `{id, sent, subject, body}`.
- `PUT /internal/v1/notifications/{id}/sent`: `200`.

Spec 014 (G-11.b): `POST /internal/v1/registry/load`: `202` started, `409 load_in_progress`.

Spec 016a (C-15, NF-8):
- `PUT /internal/v1/documents/{id}/check-status` body `{status}`: `200`; `404 document_not_found`.
- `GET /internal/v1/listings/stuck-checking`: `200 {listing_ids}`, the `checking` listings whose
  last status change is older than listing-service's `CHECK_TIMEOUT_MINUTES`.
- `GET /internal/v1/listings/{id}` gains `model_key`: `{make_code, model_code, year}`, or null
  when the car's model is not known (C-19).

Spec 017 (CA-2, CA-3):
- `GET /internal/v1/listings/{id}` gains `check_attempt`, the listing's current submission.
- The reading, check-status, evaluate and transitions routes take an optional `check_attempt`
  query parameter. A check of an earlier submission, or of a listing no longer `checking`, is
  answered `409 stale_check` with the listing's current `check_attempt`, and nothing is written.

Spec 019 (ME-8): the `blocked` object gains `code`, `licence_mismatch` or
`mileage_evidence_missing` (with `fields` empty). A block without a code comes from a
listing-service released before it, and is a licence mismatch.

A transition answered `409 invalid_transition` raises InvalidTransition: the listing already
left the status the transition starts from (016 SK-3). A `409 stale_check` raises StaleCheck.

056 J2: `POST /internal/v1/listings/{id}/gallery-review` body `{revision}` runs one review
of the gallery and answers `200 {revision, ready, code, photo_ids}`; `409 gallery_changed`
when a newer revision replaced the one asked for. A listing-service from before J2 has no
such route and answers `404`, which means no gallery gate.

Any other 4xx from the 006a and 009a routes raises RejectedRequest (006c O-7).
"""

from __future__ import annotations

import enum
from dataclasses import dataclass
from datetime import datetime
from typing import Any

import httpx
from tb_common.colour_review import REVIEW_TIMEOUT_SECONDS

from worker.service_client import (
    RejectedRequest,
    ServiceClient,
    require_status,
    response_json,
)
from worker.timeutil import parse_utc

CLOSE_PATH = "/internal/v1/listings/{listing_id}/close"
DUE_PATH = "/internal/v1/listings/due"
LISTING_PATH = "/internal/v1/listings/{listing_id}"
BIDDERS_PATH = "/internal/v1/listings/{listing_id}/bidders"
DOCUMENTS_PATH = "/internal/v1/listings/{listing_id}/documents"
READING_PATH = "/internal/v1/documents/{document_id}/reading"
EVALUATE_PATH = "/internal/v1/listings/{listing_id}/evaluate"
TRANSITIONS_PATH = "/internal/v1/listings/{listing_id}/transitions"
LIVE_IDS_PATH = "/internal/v1/listings/live-ids"
USER_PATH = "/internal/v1/users/{user_id}"
NOTIFICATIONS_PATH = "/internal/v1/notifications"
NOTIFICATION_SENT_PATH = "/internal/v1/notifications/{notification_id}/sent"
REGISTRY_LOAD_PATH = "/internal/v1/registry/load"
CHECK_STATUS_PATH = "/internal/v1/documents/{document_id}/check-status"
DOCUMENT_CHECK_PATH = (
    "/internal/v1/listings/{listing_id}/documents/{document_id}/checks/{document_attempt}"
)
STUCK_CHECKING_PATH = "/internal/v1/listings/stuck-checking"
GALLERY_REVIEW_PATH = "/internal/v1/listings/{listing_id}/gallery-review"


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
class ModelKey:
    """The registry key of the car's model (G-13)."""

    make_code: str
    model_code: str
    year: int


@dataclass(frozen=True)
class ListingRef:
    id: str
    status: str
    plate: str
    model_key: ModelKey | None = None
    # Spec 017 CA-2: None only from a listing-service released before it.
    check_attempt: int | None = None
    # Spec 043: the registry VIN, which agent-service masks like a private term.
    vin: str | None = None
    # Spec 051c: None only from a listing-service released before it.
    evaluation_revision: int | None = None
    publication_revision: int | None = None


@dataclass(frozen=True)
class DocumentRef:
    """Where a document's file is and whether it still needs reading. The seller's file
    name is deliberately not kept: it must never reach a log line (NF-30)."""

    id: str
    status: str
    s3_bucket: str
    s3_key: str
    content_type: str
    check_attempt: int = 0
    # Spec 043 TX-2: what a transcript chunk's heading names.
    document_type: str | None = None
    issue_date: str | None = None
    issuer: str | None = None


@dataclass(frozen=True)
class LiveDocumentCheck:
    listing_id: str
    document_id: str
    document_attempt: int
    run: str


@dataclass(frozen=True)
class DocumentCheckResult:
    status: str
    revision: str | None


@dataclass(frozen=True)
class Block:
    """Why evaluate stopped a `checking` listing: the `check_failed` reason code, and the
    rest of the block as its details (006c O-5, spec 019 ME-8)."""

    code: str
    details: dict[str, Any]


@dataclass(frozen=True)
class Evaluation:
    """The result of "evaluate": `blocked` when the listing may not go live (C-2, spec 019
    ME-1); otherwise `card_text` holds the listing card."""

    blocked: Block | None
    card_text: str
    evaluation_revision: int | None = None


@dataclass(frozen=True)
class GalleryGate:
    """056 J2: whether the gallery may go public, and the submit code that blocks it.
    `superseded` when a newer gallery revision replaced the one reviewed."""

    ready: bool
    code: str | None = None
    photo_ids: tuple[str, ...] = ()
    superseded: bool = False


@dataclass(frozen=True)
class NotificationRecord:
    """A stored notification as listing-service rendered it (spec 009 I-9.b)."""

    id: str
    sent: bool
    subject: str  # localized; SNS takes it as the email subject
    body: str


class UnexpectedResponse(RuntimeError):
    """listing-service answered something the interface does not list. Raised so the
    message is redelivered and, if it keeps happening, ends in the dead-letter queue."""


class StaleDocumentCheck(RuntimeError):
    """The document is gone or this execution can no longer publish its result."""


class InvalidTransition(RejectedRequest):
    """`409 invalid_transition`: the listing is no longer in a status the transition starts
    from, for example a check that finished after the sweeper timed it out (016 SK-3)."""


class StaleCheck(RuntimeError):
    """`409 stale_check`: the call came from a check of an earlier submission, or the listing
    is no longer `checking`. Nothing was written (spec 017 CA-3)."""

    def __init__(self, route: str, check_attempt: int, current_attempt: int | None) -> None:
        super().__init__(f"{route}: check attempt {check_attempt} is stale")
        self.check_attempt = check_attempt
        self.current_attempt = current_attempt


def _attempt_params(check_attempt: int | None) -> dict[str, int]:
    return {} if check_attempt is None else {"check_attempt": check_attempt}


def _raise_if_stale(response: httpx.Response, route: str, check_attempt: int | None) -> None:
    if check_attempt is None or response.status_code != 409:
        return
    body = response_json(response)
    if body.get("code") == "stale_check":
        current = body.get("check_attempt")
        raise StaleCheck(route, check_attempt, current if isinstance(current, int) else None)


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
        """The listing's status, plate and model key, or None when listing-service does not
        know it."""
        response = self._client.request("GET", LISTING_PATH.format(listing_id=listing_id))
        code = response_json(response).get("code")
        if response.status_code == 404 and code == "listing_not_found":
            return None
        require_status(response, 200, f"GET {LISTING_PATH}")
        body = response_json(response)
        status, plate = body.get("status"), body.get("plate")
        if not isinstance(status, str) or not isinstance(plate, str):
            raise UnexpectedResponse("listing response lacks status or plate")
        check_attempt = body.get("check_attempt")
        if check_attempt is not None and not isinstance(check_attempt, int):
            raise UnexpectedResponse("listing response has a check_attempt that is not a number")
        return ListingRef(
            id=listing_id,
            status=status,
            plate=plate,
            model_key=_model_key(body.get("model_key")),
            check_attempt=check_attempt,
            vin=body.get("vin") if isinstance(body.get("vin"), str) else None,
            evaluation_revision=_optional_int(body.get("evaluation_revision")),
            publication_revision=_optional_int(body.get("publication_revision")),
        )

    def list_documents(self, listing_id: str) -> list[DocumentRef]:
        response = self._client.request("GET", DOCUMENTS_PATH.format(listing_id=listing_id))
        require_status(response, 200, f"GET {DOCUMENTS_PATH}")
        items = response_json(response).get("items")
        if not isinstance(items, list):
            raise UnexpectedResponse('documents response is not {"items": [...]}')
        return [_document(item) for item in items]

    def store_reading(
        self, document_id: str, reading: dict[str, Any], check_attempt: int | None = None
    ) -> str:
        response = self._client.request(
            "PUT",
            READING_PATH.format(document_id=document_id),
            json=reading,
            params=_attempt_params(check_attempt),
        )
        _raise_if_stale(response, f"PUT {READING_PATH}", check_attempt)
        require_status(response, 200, f"PUT {READING_PATH}")
        status = response_json(response).get("status")
        if status not in ("read", "unreadable", "other_car"):
            raise UnexpectedResponse("stored reading response has an invalid status")
        return status

    def start_document_check(self, check: LiveDocumentCheck) -> DocumentCheckResult:
        return self._document_check("POST", "start", check, {})

    def complete_document_check(
        self,
        check: LiveDocumentCheck,
        *,
        reading: dict[str, Any] | None = None,
        revision: str | None = None,
        failure: str | None = None,
    ) -> DocumentCheckResult:
        return self._document_check(
            "PUT",
            "result",
            check,
            {"reading": reading, "revision": revision, "failure": failure},
        )

    def _document_check(
        self, method: str, action: str, check: LiveDocumentCheck, body: dict[str, Any]
    ) -> DocumentCheckResult:
        path = (
            DOCUMENT_CHECK_PATH.format(
                listing_id=check.listing_id,
                document_id=check.document_id,
                document_attempt=check.document_attempt,
            )
            + "/"
            + action
        )
        response = self._client.request(method, path, json={"run": check.run, **body})
        data = response_json(response)
        if (response.status_code, data.get("code")) in {
            (404, "document_not_found"),
            (409, "stale_document_check"),
        }:
            raise StaleDocumentCheck
        require_status(response, 200, f"{method} {DOCUMENT_CHECK_PATH}/{action}")
        status, revision = data.get("status"), data.get("revision")
        if status not in ("reading", "done", "failed") or (
            revision is not None and not isinstance(revision, str)
        ):
            raise UnexpectedResponse("live document check response is invalid")
        return DocumentCheckResult(status=status, revision=revision)

    def evaluate(
        self, listing_id: str, check_attempt: int | None = None, *, review_colour: bool = False
    ) -> Evaluation:
        params = dict(_attempt_params(check_attempt))
        options = {}
        if review_colour:
            params["review_colour"] = 1
            options["timeout"] = REVIEW_TIMEOUT_SECONDS + 10
        response = self._client.request(
            "POST", EVALUATE_PATH.format(listing_id=listing_id), params=params, **options
        )
        _raise_if_stale(response, f"POST {EVALUATE_PATH}", check_attempt)
        require_status(response, 200, f"POST {EVALUATE_PATH}")
        body = response_json(response)
        blocked = body.get("blocked")
        if blocked is not None:
            return Evaluation(blocked=_block(blocked), card_text="")
        card_text = body.get("card_text")
        if not isinstance(card_text, str):
            raise UnexpectedResponse("evaluate response is neither blocked nor a card text")
        return Evaluation(
            blocked=None,
            card_text=card_text,
            evaluation_revision=_optional_int(body.get("evaluation_revision")),
        )

    def review_gallery(
        self, listing_id: str, revision: str | None, check_attempt: int | None = None
    ) -> GalleryGate:
        """One review of the gallery `revision`, or of the current gallery when None."""
        route = f"POST {GALLERY_REVIEW_PATH}"
        response = self._client.request(
            "POST",
            GALLERY_REVIEW_PATH.format(listing_id=listing_id),
            json={"revision": revision},
            params=_attempt_params(check_attempt),
            timeout=REVIEW_TIMEOUT_SECONDS + 10,
        )
        _raise_if_stale(response, route, check_attempt)
        if response.status_code == 404:
            return GalleryGate(ready=True)
        code = response_json(response).get("code")
        if response.status_code == 409 and code in ("gallery_changed", "listing_not_editable"):
            return GalleryGate(ready=False, code=code, superseded=True)
        require_status(response, 200, route)
        body = response_json(response)
        ready, photo_ids = body.get("ready"), body.get("photo_ids")
        if not isinstance(ready, bool) or not isinstance(photo_ids, list):
            raise UnexpectedResponse("gallery review response is invalid")
        found = body.get("code")
        return GalleryGate(
            ready=ready,
            code=found if isinstance(found, str) else None,
            photo_ids=tuple(str(photo_id) for photo_id in photo_ids),
        )

    def transition(
        self, listing_id: str, to: str, reason: dict[str, Any], check_attempt: int | None = None
    ) -> None:
        response = self._client.request(
            "POST",
            TRANSITIONS_PATH.format(listing_id=listing_id),
            json={"to": to, "reason": reason},
            params=_attempt_params(check_attempt),
        )
        _raise_if_stale(response, f"POST {TRANSITIONS_PATH}", check_attempt)
        code = response_json(response).get("code")
        if response.status_code == 409 and code == "invalid_transition":
            raise InvalidTransition(f"POST {TRANSITIONS_PATH}", 409, code)
        require_status(response, 200, f"POST {TRANSITIONS_PATH}")

    def live_listing_ids(self) -> list[str]:
        response = self._client.request("GET", LIVE_IDS_PATH)
        require_status(response, 200, f"GET {LIVE_IDS_PATH}")
        return _ids(response_json(response))

    def stuck_checking_ids(self) -> list[str]:
        response = self._client.request("GET", STUCK_CHECKING_PATH)
        require_status(response, 200, f"GET {STUCK_CHECKING_PATH}")
        return _ids(response_json(response))

    def set_check_status(
        self, document_id: str, status: str, check_attempt: int | None = None
    ) -> None:
        """C-15: the document's progress in the current check. Repeating a value is a no-op."""
        response = self._client.request(
            "PUT",
            CHECK_STATUS_PATH.format(document_id=document_id),
            json={"status": status},
            params=_attempt_params(check_attempt),
        )
        _raise_if_stale(response, f"PUT {CHECK_STATUS_PATH}", check_attempt)
        require_status(response, 200, f"PUT {CHECK_STATUS_PATH}")

    def user_email(self, user_id: str) -> str | None:
        """The user's email, or None when listing-service does not know the user."""
        response = self._client.request("GET", USER_PATH.format(user_id=user_id))
        if response.status_code == 404 and response_json(response).get("code") == "user_not_found":
            return None
        require_status(response, 200, f"GET {USER_PATH}")
        email = response_json(response).get("email")
        if not isinstance(email, str) or not email:
            raise UnexpectedResponse("user response lacks an email")
        return email

    def listing_bidders(self, listing_id: str) -> list[str]:
        path = BIDDERS_PATH.format(listing_id=listing_id)
        response = self._client.request("GET", path)
        require_status(response, 200, f"GET {BIDDERS_PATH}")
        return _ids(response_json(response), field="user_ids")

    def create_notification(
        self, event_id: str, user_id: str, kind: str, listing_id: str, params: dict[str, Any]
    ) -> NotificationRecord:
        """Create the record, or get the existing one with whether it was sent (N-8.a)."""
        body = {
            "event_id": event_id,
            "user_id": user_id,
            "kind": kind,
            "listing_id": listing_id,
            "params": params,
        }
        response = self._client.request("POST", NOTIFICATIONS_PATH, json=body)
        if response.status_code not in (200, 201):
            raise RejectedRequest(
                f"POST {NOTIFICATIONS_PATH}",
                response.status_code,
                response_json(response).get("code"),
            )
        record = response_json(response)
        try:
            return NotificationRecord(
                id=str(record["id"]),
                sent=bool(record["sent"]),
                subject=str(record["subject"]),
                body=str(record["body"]),
            )
        except KeyError as exc:
            raise UnexpectedResponse("notification response lacks a field") from exc

    def mark_notification_sent(self, notification_id: str) -> None:
        path = NOTIFICATION_SENT_PATH.format(notification_id=notification_id)
        response = self._client.request("PUT", path)
        require_status(response, 200, f"PUT {NOTIFICATION_SENT_PATH}")

    def start_registry_load(self) -> None:
        """RS-1: `202` started and `409 load_in_progress` both mean a load is running."""
        response = self._client.request("POST", REGISTRY_LOAD_PATH)
        if response.status_code == 409 and response_json(response).get("code") == (
            "load_in_progress"
        ):
            return
        require_status(response, 202, f"POST {REGISTRY_LOAD_PATH}")


def _ids(data: Any, *, field: str = "listing_ids") -> list[str]:
    """Read a list of IDs from an internal route, allowing an empty list."""
    ids = data.get(field) if isinstance(data, dict) else None
    if not isinstance(ids, list) or not all(isinstance(i, str) for i in ids):
        raise UnexpectedResponse(f'response is not {{"{field}": [string, ...]}}')
    return ids


def _block(blocked: Any) -> Block:
    """`{code, fields}`; a block without a code is a licence mismatch (ME-8). Anything else
    raises UnexpectedResponse."""
    if not isinstance(blocked, dict) or not isinstance(blocked.get("fields"), list):
        raise UnexpectedResponse("evaluate returned a block without a fields list")
    code = blocked.get("code", "licence_mismatch")
    if not isinstance(code, str):
        raise UnexpectedResponse("evaluate returned a block whose code is not a string")
    return Block(code=code, details={k: v for k, v in blocked.items() if k != "code"})


def _model_key(data: Any) -> ModelKey | None:
    """`{make_code, model_code, year}` or null. Anything else raises UnexpectedResponse."""
    if data is None:
        return None
    try:
        key = ModelKey(
            make_code=data["make_code"], model_code=data["model_code"], year=data["year"]
        )
    except (KeyError, TypeError) as exc:
        raise UnexpectedResponse("model_key lacks a field") from exc
    if not (
        isinstance(key.make_code, str)
        and isinstance(key.model_code, str)
        and isinstance(key.year, int)
    ):
        raise UnexpectedResponse("model_key has a field of the wrong type")
    return key


def _document(item: Any) -> DocumentRef:
    try:
        return DocumentRef(
            id=str(item["id"]),
            status=str(item["status"]),
            s3_bucket=str(item["s3_bucket"]),
            s3_key=str(item["s3_key"]),
            content_type=str(item["content_type"]),
            check_attempt=int(item.get("check_attempt", 0)),
            document_type=item.get("document_type"),
            issue_date=item.get("issue_date"),
            issuer=item.get("issuer"),
        )
    except (KeyError, TypeError) as exc:
        raise UnexpectedResponse("a document in the list lacks a required field") from exc


def _optional_int(value: object) -> int | None:
    return value if isinstance(value, int) and not isinstance(value, bool) else None
