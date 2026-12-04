"""The call to agent-service that answers one question (spec 008, section 4).

`POST /internal/v1/answers` with the listing context; `200` the outcome. No retries: a
failed question is stored as such and the buyer can send it again (QA-11).
"""

from __future__ import annotations

import logging

import httpx
from pydantic import ValidationError
from tb_common.request_id import REQUEST_ID_HEADER, get_request_id, new_request_id

from listing.schemas import AnswerRequest, AnswerResult

ANSWERS_PATH = "/internal/v1/answers"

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
        self._client = httpx.Client(base_url=base_url, timeout=timeout_seconds, transport=transport)

    def close(self) -> None:
        self._client.close()

    def answer(self, request: AnswerRequest) -> AnswerResult:
        headers = {
            REQUEST_ID_HEADER: get_request_id() or new_request_id(),
            "Content-Type": "application/json",
        }
        try:
            response = self._client.post(
                ANSWERS_PATH, content=request.model_dump_json(), headers=headers
            )
        except httpx.HTTPError as exc:
            log.warning("agent-service call failed", extra={"error": type(exc).__name__})
            raise AgentUnavailable(type(exc).__name__) from exc
        if response.status_code != 200:
            # 503 ai_unavailable is expected when Bedrock is down; anything else is a bug.
            level = logging.WARNING if response.status_code == 503 else logging.ERROR
            log.log(level, "agent-service refused", extra={"status": response.status_code})
            raise AgentUnavailable(f"HTTP {response.status_code}")
        try:
            return AnswerResult.model_validate_json(response.content)
        except ValidationError as exc:
            log.error("agent-service answer does not match the contract")
            raise AgentUnavailable("invalid answer") from exc
