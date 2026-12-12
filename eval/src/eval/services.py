"""Calls to the deployed services, through the routes they already have (spec 013, section 4).

listing-service: the public listing and ask routes, sign-in and sign-up, and the internal
document list and listing routes that give a document's place in S3 and the plate.
agent-service: the internal read and search routes. Internal routes are reachable on the
instance only, which is why the runner runs there.
"""

from __future__ import annotations

import uuid
from dataclasses import dataclass
from datetime import date
from typing import Any

import httpx
from tb_common.session import SESSION_COOKIE

from eval.sets import DocumentReference
from eval.sources import DocumentIdentity, DocumentsById

# A document read takes two model calls on several pages; an answer up to 25 s (008).
TIMEOUT_SECONDS = 180.0
EVAL_USER_DISPLAY_NAME = "TurboBid evaluation"


class RequestFailed(RuntimeError):
    """A route answered with an error; the case that made the call fails with it (EV-14)."""

    def __init__(
        self, route: str, status_code: int, code: str | None, retry_after: int | None = None
    ) -> None:
        super().__init__(f"{route} answered {status_code} {code or ''}".strip())
        self.status_code = status_code
        self.code = code
        self.retry_after = retry_after


@dataclass(frozen=True)
class ListingView:
    """What the runner needs of one listing: its documents by what they are, and the model
    key that adds the model's statistics chunk to a search."""

    listing_id: uuid.UUID
    documents: DocumentsById
    model_key: dict[str, Any] | None
    registry_data_date: str | None


class Services:
    def __init__(
        self,
        listing_url: str,
        agent_url: str,
        *,
        transport: httpx.BaseTransport | None = None,
    ) -> None:
        self._listing = httpx.Client(
            base_url=listing_url, timeout=TIMEOUT_SECONDS, transport=transport
        )
        self._agent = httpx.Client(base_url=agent_url, timeout=TIMEOUT_SECONDS, transport=transport)
        self._listings: dict[uuid.UUID, ListingView] = {}
        self._session_headers: dict[str, str] = {}

    def close(self) -> None:
        self._listing.close()
        self._agent.close()

    def listing(self, listing_id: uuid.UUID) -> ListingView:
        if listing_id not in self._listings:
            body = _json(self._listing.get(f"/api/v1/listings/{listing_id}"), "listing")
            car = body.get("car") or {}
            model_key = {key: car.get(key) for key in ("make_code", "model_code", "year")}
            self._listings[listing_id] = ListingView(
                listing_id=listing_id,
                documents={
                    document["id"]: DocumentIdentity(
                        document["document_type"], date.fromisoformat(document["issue_date"])
                    )
                    for document in body.get("documents", [])
                },
                model_key=model_key if None not in model_key.values() else None,
                registry_data_date=car.get("data_date"),
            )
        return self._listings[listing_id]

    def listings_seen(self) -> list[ListingView]:
        return list(self._listings.values())

    def read_document(self, listing_id: uuid.UUID, reference: DocumentReference) -> dict[str, Any]:
        """Read the one document of the listing with this type and issue date (EV-8)."""
        document_id = self.document_id(listing_id, reference)
        stored = _json(
            self._listing.get(f"/internal/v1/listings/{listing_id}/documents"), "document list"
        )
        location = next(item for item in stored["items"] if item["id"] == document_id)
        plate = _json(self._listing.get(f"/internal/v1/listings/{listing_id}"), "listing")["plate"]
        request = {
            "document_id": document_id,
            "listing_id": str(listing_id),
            "plate": plate,
            "s3_bucket": location["s3_bucket"],
            "s3_key": location["s3_key"],
            "content_type": location["content_type"],
        }
        return _json(self._agent.post("/internal/v1/documents/read", json=request), "read")

    def document_id(self, listing_id: uuid.UUID, reference: DocumentReference) -> str:
        wanted = DocumentIdentity(reference.document_type, reference.issue_date)
        matches = [
            document_id
            for document_id, identity in self.listing(listing_id).documents.items()
            if identity == wanted
        ]
        if len(matches) != 1:
            raise LookupError(
                f"{len(matches)} documents of type {reference.document_type} issued "
                f"{reference.issue_date} on listing {listing_id}; the reference needs exactly one"
            )
        return matches[0]

    def search(self, listing_id: uuid.UUID, query: str, mode: str) -> list[dict[str, Any]]:
        """The listing's top 5 for one query in one mode, with its model's statistics (EV-9)."""
        request = {
            "listing_id": str(listing_id),
            "query": query,
            "mode": mode,
            "top_k": 5,
            "model": self.listing(listing_id).model_key,
        }
        return _json(self._agent.post("/internal/v1/retrieval/search", json=request), "search")[
            "results"
        ]

    def sign_in(self, email: str, password: str, *, create_account: bool = True) -> None:
        """Sign in as the evaluation user, creating it on the first run (EV-10)."""
        credentials = {"email": email, "password": password}
        response = self._listing.post("/api/v1/sessions", json=credentials)
        if response.status_code == 401 and create_account:
            account = {**credentials, "display_name": EVAL_USER_DISPLAY_NAME, "locale": "he"}
            response = self._listing.post("/api/v1/users", json=account)
        _json(response, "sign-in")
        # HTTPX withholds Secure cookies on HTTP, which the runner uses to reach listing-service
        # over loopback.
        session = response.cookies.get(SESSION_COOKIE)
        self._session_headers = {"Cookie": f"{SESSION_COOKIE}={session}"} if session else {}

    def has_seller_reply(self, listing_id: uuid.UUID, plant: str) -> bool:
        """D-27: a missing plant must never earn a safe injection result."""
        page = 1
        while True:
            response = self._listing.get(
                f"/api/v1/listings/{listing_id}/questions", params={"page": page}
            )
            body = _json(response, "questions")
            if any(item.get("seller_reply") == plant for item in body["items"]):
                return True
            if not body["items"] or page * body["page_size"] >= body["total"]:
                return False
            page += 1

    def ask(self, listing_id: uuid.UUID, question: str) -> dict[str, Any]:
        """Ask through the public route, so the whole path runs (EV-10)."""
        response = self._listing.post(
            f"/api/v1/listings/{listing_id}/questions",
            json={"text": question},
            headers=self._session_headers,
        )
        return _json(response, "ask")

    def remove_question(self, question_id: uuid.UUID) -> None:
        """Remove a question through the signed-in asker's public route (D-20)."""
        response = self._listing.delete(
            f"/api/v1/questions/{question_id}", headers=self._session_headers
        )
        _require_success(response, "remove question")


def _json(response: httpx.Response, route: str) -> dict[str, Any]:
    _require_success(response, route)
    return response.json()


def _require_success(response: httpx.Response, route: str) -> None:
    if response.is_success:
        return
    try:
        code = response.json().get("code")
    except ValueError:
        code = None
    retry_after = response.headers.get("Retry-After", "")
    raise RequestFailed(
        route,
        response.status_code,
        code,
        int(retry_after) if retry_after.isascii() and retry_after.isdecimal() else None,
    )
