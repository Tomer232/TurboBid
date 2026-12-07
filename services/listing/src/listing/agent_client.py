"""The calls to agent-service (spec 008 and spec 015, section 4).

- `POST /internal/v1/answers`: answer one question with the listing context.
- `POST /internal/v1/find/filters`: turn a visitor's words into the F-1 filters.
- `POST /internal/v1/retrieval/listing-cards`: rank listing cards by a query (spec 004).
- `POST /internal/v1/listing-texts`: write a listing's title and description (spec 021).

No retries: a failed question is stored as such and the buyer can send it again (QA-11),
a failed find is the visitor's to retry (FB-8), and a seller without generated text types
it (spec 021 WS-4).
"""

from __future__ import annotations

import logging
import uuid

import httpx
from pydantic import BaseModel, ValidationError
from tb_common.request_id import REQUEST_ID_HEADER, get_request_id, new_request_id

from listing.schemas import (
    AnswerRequest,
    AnswerResult,
    CardRankRequest,
    CardRankResults,
    FindFiltersRequest,
    FindFiltersResult,
    ListingTextFacts,
    ListingTextOut,
)

ANSWERS_PATH = "/internal/v1/answers"
FIND_FILTERS_PATH = "/internal/v1/find/filters"
LISTING_CARDS_PATH = "/internal/v1/retrieval/listing-cards"
LISTING_TEXTS_PATH = "/internal/v1/listing-texts"
# Spec 021 LS-4: the seller waits at most this long for the generated text.
LISTING_TEXT_TIMEOUT_SECONDS = 20
# Spec 004 caps card ranking at 20 results a call.
CARD_RANK_MAX_RESULTS = 20

log = logging.getLogger("listing.agent_client")


class AgentUnavailable(RuntimeError):
    """agent-service gave no usable answer: `503`, a timeout, no connection, or a response
    that is not the agreed `200` body."""


class AgentClient:
    def __init__(
        self,
        base_url: str,
        timeout_seconds: float,
        transport: httpx.BaseTransport | None = None,
    ) -> None:
        self._client = httpx.Client(base_url=base_url, transport=transport)
        self._timeout_seconds = timeout_seconds

    def close(self) -> None:
        self._client.close()

    def answer(self, request: AnswerRequest) -> AnswerResult:
        return self._post(ANSWERS_PATH, request, AnswerResult)

    def find_filters(self, text: str) -> FindFiltersResult:
        """FB-8: `503 find_unavailable` and `502 find_model_invalid` both raise
        AgentUnavailable; the visitor can only retry either way."""
        return self._post(FIND_FILTERS_PATH, FindFiltersRequest(text=text), FindFiltersResult)

    def rank_listing_cards(self, query: str, listing_ids: list[uuid.UUID]) -> list[uuid.UUID]:
        """The listings whose cards match `query` best, best first, at most
        CARD_RANK_MAX_RESULTS of them."""
        request = CardRankRequest(
            query=query,
            listing_ids=listing_ids,
            top_k=min(len(listing_ids), CARD_RANK_MAX_RESULTS),
        )
        ranked = self._post(LISTING_CARDS_PATH, request, CardRankResults)
        return [hit.listing_id for hit in ranked.results]

    def listing_text(self, facts: ListingTextFacts) -> ListingTextOut:
        """LS-4: `502 listing_text_invalid`, `503 model_unavailable` and a timeout all raise
        AgentUnavailable; the seller then types the text."""
        return self._post(
            LISTING_TEXTS_PATH, facts, ListingTextOut, timeout_seconds=LISTING_TEXT_TIMEOUT_SECONDS
        )

    def _post[Result: BaseModel](
        self,
        path: str,
        body: BaseModel,
        result_type: type[Result],
        timeout_seconds: float | None = None,
    ) -> Result:
        headers = {
            REQUEST_ID_HEADER: get_request_id() or new_request_id(),
            "Content-Type": "application/json",
        }
        try:
            response = self._client.post(
                path,
                content=body.model_dump_json(),
                headers=headers,
                timeout=timeout_seconds or self._timeout_seconds,
            )
        except httpx.HTTPError as exc:
            log.warning(
                "agent-service call failed", extra={"path": path, "error": type(exc).__name__}
            )
            raise AgentUnavailable(type(exc).__name__) from exc
        if response.status_code != 200:
            # 503 is expected when Bedrock is down and 502 when the model's answer fails
            # agent-service's checks; anything else is a bug.
            level = logging.WARNING if response.status_code in (502, 503) else logging.ERROR
            log.log(
                level, "agent-service refused", extra={"path": path, "status": response.status_code}
            )
            raise AgentUnavailable(f"HTTP {response.status_code}")
        try:
            return result_type.model_validate_json(response.content)
        except ValidationError as exc:
            log.error("agent-service answer does not match the contract", extra={"path": path})
            raise AgentUnavailable("invalid answer") from exc
