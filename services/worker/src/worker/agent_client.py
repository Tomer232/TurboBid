"""agent-service's internal routes the worker calls.

Spec 006b:
- `POST /internal/v1/documents/read` body `{document_id, listing_id, plate, s3_bucket, s3_key,
  content_type}`: `200` the document reading (006 overview, section 3); `503 ai_unavailable`
  when Bedrock kept failing.

Spec 004:
- `PUT /internal/v1/chunks/listing-cards/{listing_id}` body `{text}`: `200 {embedded}`.
- `DELETE /internal/v1/chunks/documents/{document_id}`: `204`, also when there were none.
- `PUT /internal/v1/chunks/model-stats` body `{make_code, model_code, year}`: `200 {stored,
  embedded}` (G-13.b, spec 016 MS-3).
- `POST /internal/v1/chunks/model-stats/refresh` body `{live_keys}`: `200 {refreshed, removed}`
  (G-13.d, spec 016 MS-3, spec 060); `409 embedding_model_mismatch`, `503 registry_unavailable`.

Spec 043:
- `POST /internal/v1/documents/transcribe` body `{document_id, listing_id, s3_bucket, s3_key,
  content_type, document_type, issue_date, issuer, plate, vin}`: `200` page and chunk counts.
- `DELETE /internal/v1/listings/{listing_id}/document-text`: `204`, also when there was none.

`503 ai_unavailable` or `503 embedding_unavailable` after the retries, from the read or the
card store, raises AiUnavailable (006c O-4). Any other 4xx raises RejectedRequest (O-7).
"""

from __future__ import annotations

from collections.abc import Sequence
from dataclasses import asdict
from typing import Any

import httpx

from worker.listing_client import DocumentRef, ListingRef, ModelKey, UnexpectedResponse
from worker.service_client import (
    ServiceClient,
    ServiceUnavailable,
    require_status,
    response_json,
)

READ_PATH = "/internal/v1/documents/read"
LISTING_CARD_PATH = "/internal/v1/chunks/listing-cards/{listing_id}"
DOCUMENT_CHUNKS_PATH = "/internal/v1/chunks/documents/{document_id}"
MODEL_STATS_PATH = "/internal/v1/chunks/model-stats"
MODEL_STATS_REFRESH_PATH = "/internal/v1/chunks/model-stats/refresh"
TRANSCRIBE_PATH = "/internal/v1/documents/transcribe"
LISTING_TEXT_PATH = "/internal/v1/listings/{listing_id}/document-text"

# Reading one document makes two or three model calls; 006b allows 60 s at p95.
READ_TIMEOUT_SECONDS = 90.0
# 043 latency: a 5-page document within 120 s at p95; twenty pages take five batches.
TRANSCRIBE_TIMEOUT_SECONDS = 300.0


# Both mean Bedrock kept failing: the model (006b) or the embeddings (004).
BEDROCK_DOWN_CODES = {"ai_unavailable", "embedding_unavailable"}


class AiUnavailable(RuntimeError):
    """agent-service answered `503 ai_unavailable` or `503 embedding_unavailable` on every
    attempt (NF-2, 006c O-4)."""


class AgentClient:
    def __init__(self, client: ServiceClient) -> None:
        self._client = client

    def _request(self, method: str, path: str, **kwargs: Any) -> httpx.Response:
        """ServiceClient.request, with Bedrock being down raised as AiUnavailable."""
        try:
            return self._client.request(method, path, **kwargs)
        except ServiceUnavailable as exc:
            if exc.status_code == 503 and exc.code in BEDROCK_DOWN_CODES:
                raise AiUnavailable(str(exc)) from exc
            raise

    def read_document(
        self,
        listing: ListingRef,
        document: DocumentRef,
        document_attempt: int | None = None,
    ) -> dict[str, Any]:
        """The document's reading, passed on to listing-service as it is."""
        body: dict[str, Any] = {
            "document_id": document.id,
            "listing_id": listing.id,
            "plate": listing.plate,
            "s3_bucket": document.s3_bucket,
            "s3_key": document.s3_key,
            "content_type": document.content_type,
        }
        if document_attempt is not None:
            body["document_check_attempt"] = document_attempt
        response = self._request("POST", READ_PATH, json=body, timeout=READ_TIMEOUT_SECONDS)
        require_status(response, 200, f"POST {READ_PATH}")
        try:
            reading = response.json()
        except ValueError as exc:
            raise UnexpectedResponse("read response is not JSON") from exc
        if not isinstance(reading, dict):
            raise UnexpectedResponse("read response is not an object")
        if document_attempt is None:
            reading.pop("revision", None)
        return reading

    def transcribe_document(self, listing: ListingRef, document: DocumentRef) -> dict[str, Any]:
        """043 TX-1: transcribe one read document; the counts come back, never text."""
        body = {
            "document_id": document.id,
            "listing_id": listing.id,
            "s3_bucket": document.s3_bucket,
            "s3_key": document.s3_key,
            "content_type": document.content_type,
            "document_type": document.document_type,
            "issue_date": document.issue_date,
            "issuer": document.issuer,
            "plate": listing.plate,
            "vin": listing.vin,
        }
        response = self._request(
            "POST", TRANSCRIBE_PATH, json=body, timeout=TRANSCRIBE_TIMEOUT_SECONDS
        )
        require_status(response, 200, f"POST {TRANSCRIBE_PATH}")
        return response_json(response)

    def delete_listing_text(self, listing_id: str) -> None:
        """043 RT-2: a closed listing's document text and transcript chunks."""
        response = self._request("DELETE", LISTING_TEXT_PATH.format(listing_id=listing_id))
        require_status(response, 204, f"DELETE {LISTING_TEXT_PATH}")

    def store_listing_card(
        self, listing_id: str, text: str, *, evaluation_revision: int | None = None
    ) -> None:
        payload = {"text": text}
        if evaluation_revision is not None:
            payload["evaluation_revision"] = evaluation_revision
        response = self._request(
            "PUT", LISTING_CARD_PATH.format(listing_id=listing_id), json=payload
        )
        require_status(response, 200, f"PUT {LISTING_CARD_PATH}")

    def delete_document_chunks(
        self,
        document_id: str,
        document_attempt: int | None = None,
        revision: str | None = None,
    ) -> None:
        params = (
            {}
            if document_attempt is None
            else {
                "document_check_attempt": document_attempt,
                "revision": revision,
            }
        )
        response = self._client.request(
            "DELETE",
            DOCUMENT_CHUNKS_PATH.format(document_id=document_id),
            params=params,
        )
        require_status(response, 204, f"DELETE {DOCUMENT_CHUNKS_PATH}")

    def store_model_stats(self, key: ModelKey) -> None:
        """G-13.b: store the model's statistics chunk, or remove it when there are none."""
        response = self._request("PUT", MODEL_STATS_PATH, json=asdict(key))
        require_status(response, 200, f"PUT {MODEL_STATS_PATH}")

    def refresh_model_stats(self, live_keys: Sequence[ModelKey]) -> None:
        """G-13.d: re-render every stored model statistics chunk from the latest registry,
        and (spec 060) restore the chunk of each live listing's model that qualifies again."""
        body = {"live_keys": [asdict(key) for key in live_keys]}
        response = self._request("POST", MODEL_STATS_REFRESH_PATH, json=body)
        require_status(response, 200, f"POST {MODEL_STATS_REFRESH_PATH}")
