"""The calls to agent-service (spec 008 and spec 015, section 4).

- `POST /internal/v1/answers`: answer one question with the listing context.
- `POST /internal/v1/find/filters`: turn a visitor's words into the F-1 filters.
- `POST /internal/v1/retrieval/listing-cards`: rank listing cards by a query (spec 004).
- `POST /internal/v1/listing-texts`: write a listing's title and description (spec 021).
- `POST /internal/v1/sell/fields` and `/sell/plate-photo`: the sell chat (spec 024).
- `POST /internal/v1/sell/inspect-file`: what one image a seller sends is (065C).
- `POST /internal/v1/translations`: translate a question or a reply (spec 040b).
- `DELETE /internal/v1/listings/{listing_id}`: forget a deleted listing's chunks and text.
- `POST /internal/v1/photos/review`: the colour review (spec 029) or, as version 2, one
  decision per gallery photo (056 J1).

No retries: a failed question is stored as such and the buyer can send it again (QA-11),
a failed find is the visitor's to retry (FB-8), a seller without generated text types
it (spec 021 WS-4), the sell chat's draft stays in the browser (spec 024 SL-8), and a
failed translation leaves the original text, with the button to press again (TR-2).
"""

from __future__ import annotations

import logging
import uuid

import httpx
from pydantic import BaseModel, ValidationError
from tb_common.colour_review import REVIEW_TIMEOUT_SECONDS, ColourReviewIn, ColourReviewOut
from tb_common.request_id import REQUEST_ID_HEADER, get_request_id, new_request_id

from listing.gallery_review_contract import GalleryReviewIn, GalleryReviewOut
from listing.schemas import (
    AnswerRequest,
    AnswerResult,
    CardRankRequest,
    CardRankResults,
    FileInspectionResult,
    FindFiltersRequest,
    FindFiltersResult,
    FindPurpose,
    ListingTextFacts,
    ListingTextOut,
    MyCar,
    PlatePhotoResult,
    SellCarDetails,
    SellField,
    SellFieldsRequest,
    SellFieldsResult,
    TranslationOut,
    TranslationRequest,
)

ANSWERS_PATH = "/internal/v1/answers"
FIND_FILTERS_PATH = "/internal/v1/find/filters"
LISTING_CARDS_PATH = "/internal/v1/retrieval/listing-cards"
LISTING_TEXTS_PATH = "/internal/v1/listing-texts"
SELL_FIELDS_PATH = "/internal/v1/sell/fields"
SELL_PLATE_PHOTO_PATH = "/internal/v1/sell/plate-photo"
SELL_INSPECT_FILE_PATH = "/internal/v1/sell/inspect-file"
TRANSLATIONS_PATH = "/internal/v1/translations"
LISTING_DATA_PATH = "/internal/v1/listings/{listing_id}"
PHOTO_REVIEW_PATH = "/internal/v1/photos/review"
# Spec 024 NFR: a turn answers within 4 s and a photo within 6 s at p95; past this, the
# seller is better served by "try again".
SELL_TIMEOUT_SECONDS = 15
# 065C C2: past this the seller says what the file is by hand.
INSPECTION_TIMEOUT_SECONDS = 12
# Spec 021 LS-4: the seller waits at most this long for the generated text.
LISTING_TEXT_TIMEOUT_SECONDS = 20
# Spec 040b: the web gives up after 15 s, so listing-service answers its 503 before that.
TRANSLATION_TIMEOUT_SECONDS = 12
# Spec 004 caps card ranking at 20 results a call.
CARD_RANK_MAX_RESULTS = 20

log = logging.getLogger("listing.agent_client")


class AgentUnavailable(RuntimeError):
    """agent-service gave no usable answer: `503`, a timeout, no connection, or a response
    that is not the agreed `200` body."""


class UnreadableImage(RuntimeError):
    """agent-service answered `422 unreadable_image`: the bytes are not a readable image."""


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

    def find_filters(self, text: str, purpose: FindPurpose = "search") -> FindFiltersResult:
        """FB-8: `503 find_unavailable` and `502 find_model_invalid` both raise
        AgentUnavailable; the visitor can only retry either way."""
        request = FindFiltersRequest(text=text, purpose=purpose)
        return self._post(FIND_FILTERS_PATH, request, FindFiltersResult)

    def rank_listing_cards(
        self,
        query: str,
        listing_ids: list[uuid.UUID],
        *,
        revisions: dict[uuid.UUID, int] | None = None,
    ) -> list[uuid.UUID]:
        """The listings whose cards match `query` best, best first, at most
        CARD_RANK_MAX_RESULTS of them."""
        request = CardRankRequest(
            revisions=revisions,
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

    def translate(self, text: str, target: str) -> str:
        """TR-4: `503 model_unavailable` and a timeout both raise AgentUnavailable."""
        request = TranslationRequest(text=text, target=target)
        result = self._post(
            TRANSLATIONS_PATH, request, TranslationOut, timeout_seconds=TRANSLATION_TIMEOUT_SECONDS
        )
        return result.text

    def sell_fields(
        self,
        text: str,
        asked: list[SellField],
        my_cars: list[MyCar],
        current_car: SellCarDetails | None = None,
    ) -> SellFieldsResult:
        """SL-8: `502 sell_model_invalid`, `503 sell_unavailable` and a timeout all raise
        AgentUnavailable."""
        request = SellFieldsRequest(
            text=text, asked=asked, my_cars=my_cars, current_car=current_car
        )
        return self._post(
            SELL_FIELDS_PATH, request, SellFieldsResult, timeout_seconds=SELL_TIMEOUT_SECONDS
        )

    def read_plate_photo(self, image: bytes, content_type: str) -> PlatePhotoResult:
        """SL-9: the image is passed on as the request body, byte for byte."""
        response = self._send(SELL_PLATE_PHOTO_PATH, image, content_type, SELL_TIMEOUT_SECONDS)
        if response.status_code == 422:
            raise UnreadableImage
        return self._parse(SELL_PLATE_PHOTO_PATH, response, PlatePhotoResult)

    def inspect_file(self, image: bytes, content_type: str) -> FileInspectionResult:
        """065C: the image is passed on as the request body, byte for byte."""
        response = self._send(
            SELL_INSPECT_FILE_PATH, image, content_type, INSPECTION_TIMEOUT_SECONDS
        )
        if response.status_code == 422:
            raise UnreadableImage
        return self._parse(SELL_INSPECT_FILE_PATH, response, FileInspectionResult)

    def review_colour(self, evidence: ColourReviewIn) -> ColourReviewOut:
        return self._post(PHOTO_REVIEW_PATH, evidence, ColourReviewOut, REVIEW_TIMEOUT_SECONDS)

    def review_gallery(self, gallery: GalleryReviewIn) -> GalleryReviewOut:
        """056 J1 version 2: one decision per photo ID from one generation. `503`, `502`, a
        timeout and a reply outside the contract all raise AgentUnavailable."""
        return self._post(PHOTO_REVIEW_PATH, gallery, GalleryReviewOut, REVIEW_TIMEOUT_SECONDS)

    def delete_listing_data(self, listing_id: uuid.UUID) -> None:
        """Remove every chunk and document text agent-service holds for a deleted listing."""
        path = LISTING_DATA_PATH.format(listing_id=listing_id)
        headers = {REQUEST_ID_HEADER: get_request_id() or new_request_id()}
        try:
            response = self._client.delete(path, headers=headers, timeout=self._timeout_seconds)
        except httpx.HTTPError as exc:
            raise AgentUnavailable(type(exc).__name__) from exc
        if response.status_code != 204:
            raise AgentUnavailable(f"HTTP {response.status_code}")

    def _post[Result: BaseModel](
        self,
        path: str,
        body: BaseModel,
        result_type: type[Result],
        timeout_seconds: float | None = None,
    ) -> Result:
        response = self._send(path, body.model_dump_json(), "application/json", timeout_seconds)
        return self._parse(path, response, result_type)

    def _send(
        self,
        path: str,
        content: str | bytes,
        content_type: str,
        timeout_seconds: float | None,
    ) -> httpx.Response:
        headers = {
            REQUEST_ID_HEADER: get_request_id() or new_request_id(),
            "Content-Type": content_type,
        }
        try:
            return self._client.post(
                path,
                content=content,
                headers=headers,
                timeout=timeout_seconds or self._timeout_seconds,
            )
        except httpx.HTTPError as exc:
            log.warning(
                "agent-service call failed", extra={"path": path, "error": type(exc).__name__}
            )
            raise AgentUnavailable(type(exc).__name__) from exc

    def _parse[Result: BaseModel](
        self, path: str, response: httpx.Response, result_type: type[Result]
    ) -> Result:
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
