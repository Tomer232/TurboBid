"""agent-service's internal routes the worker calls.

Spec 006b:
- `POST /internal/v1/documents/read` body `{document_id, listing_id, plate, s3_bucket, s3_key,
  content_type}`: `200` the document reading (006 overview, section 3); `503 ai_unavailable`
  when Bedrock kept failing.

Spec 004:
- `PUT /internal/v1/chunks/listing-cards/{listing_id}` body `{text}`: `200 {embedded}`.
- `DELETE /internal/v1/chunks/documents/{document_id}`: `204`, also when there were none.

Any other 4xx raises RejectedRequest (006c O-7).
"""

from __future__ import annotations

from typing import Any

from worker.listing_client import DocumentRef, ListingRef, UnexpectedResponse
from worker.service_client import ServiceClient, ServiceUnavailable, require_status

READ_PATH = "/internal/v1/documents/read"
LISTING_CARD_PATH = "/internal/v1/chunks/listing-cards/{listing_id}"
DOCUMENT_CHUNKS_PATH = "/internal/v1/chunks/documents/{document_id}"

# Reading one document makes two or three model calls; 006b allows 60 s at p95.
READ_TIMEOUT_SECONDS = 90.0


class AiUnavailable(RuntimeError):
    """agent-service answered `503 ai_unavailable` on every attempt (NF-2)."""


class AgentClient:
    def __init__(self, client: ServiceClient) -> None:
        self._client = client

    def read_document(self, listing: ListingRef, document: DocumentRef) -> dict[str, Any]:
        """The document's reading, passed on to listing-service as it is."""
        body = {
            "document_id": document.id,
            "listing_id": listing.id,
            "plate": listing.plate,
            "s3_bucket": document.s3_bucket,
            "s3_key": document.s3_key,
            "content_type": document.content_type,
        }
        try:
            response = self._client.request(
                "POST", READ_PATH, json=body, timeout=READ_TIMEOUT_SECONDS
            )
        except ServiceUnavailable as exc:
            if exc.status_code == 503 and exc.code == "ai_unavailable":
                raise AiUnavailable(str(exc)) from exc
            raise
        require_status(response, 200, f"POST {READ_PATH}")
        try:
            reading = response.json()
        except ValueError as exc:
            raise UnexpectedResponse("read response is not JSON") from exc
        if not isinstance(reading, dict):
            raise UnexpectedResponse("read response is not an object")
        return reading

    def store_listing_card(self, listing_id: str, text: str) -> None:
        response = self._client.request(
            "PUT", LISTING_CARD_PATH.format(listing_id=listing_id), json={"text": text}
        )
        require_status(response, 200, f"PUT {LISTING_CARD_PATH}")

    def delete_document_chunks(self, document_id: str) -> None:
        response = self._client.request(
            "DELETE", DOCUMENT_CHUNKS_PATH.format(document_id=document_id)
        )
        require_status(response, 204, f"DELETE {DOCUMENT_CHUNKS_PATH}")
