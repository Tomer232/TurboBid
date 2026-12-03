"""The one way agent-service calls Bedrock (A-2): retries and tracing live here.

Bedrock is called with the environment's AWS credentials (NF-22). Throttling and 5xx answers
are retried 3 times with backoff; after that the caller gets EmbeddingUnavailable, which the
app turns into `503 embedding_unavailable` with Retry-After (NF-2, NF-3).
"""

from __future__ import annotations

import json
import logging
import time
from collections.abc import Callable, Mapping, Sequence
from dataclasses import dataclass
from typing import Any

import boto3
from botocore.config import Config
from botocore.exceptions import BotoCoreError, ClientError

from agent.tracing import Tracer

log = logging.getLogger("agent.bedrock")

RETRY_DELAYS_SECONDS = (0.5, 1.0, 2.0)
RETRYABLE_ERROR_CODES = {
    "ThrottlingException",
    "TooManyRequestsException",
    "ServiceUnavailableException",
    "InternalServerException",
    "ModelNotReadyException",
}


class EmbeddingUnavailable(RuntimeError):
    """Bedrock kept throttling or failing after every retry."""


@dataclass(frozen=True)
class EmbeddingModel:
    model_id: str
    dimension: int


@dataclass(frozen=True)
class Embedding:
    vector: list[float]
    input_tokens: int


def bedrock_runtime_client(region: str) -> Any:
    # Retries are ours (RETRY_DELAYS_SECONDS), so botocore's own are turned off.
    return boto3.client(
        "bedrock-runtime",
        region_name=region,
        config=Config(retries={"max_attempts": 1, "mode": "standard"}),
    )


def _is_retryable(error: Exception) -> bool:
    if isinstance(error, BotoCoreError):  # connection errors and timeouts
        return True
    if isinstance(error, ClientError):
        code = error.response.get("Error", {}).get("Code")
        status = error.response.get("ResponseMetadata", {}).get("HTTPStatusCode", 0)
        return code in RETRYABLE_ERROR_CODES or status >= 500
    return False


class BedrockClient:
    def __init__(
        self,
        runtime: Any,
        tracer: Tracer,
        model: EmbeddingModel,
        *,
        retry_delays: Sequence[float] = RETRY_DELAYS_SECONDS,
        sleep: Callable[[float], None] = time.sleep,
    ) -> None:
        self._runtime = runtime
        self._tracer = tracer
        self.model = model
        self._retry_delays = tuple(retry_delays)
        self._sleep = sleep

    def embed(self, text: str, trace_metadata: Mapping[str, Any]) -> Embedding:
        """Embed one text with the configured model (R-3.a): normalised, `dimension` long.
        `trace_metadata` carries the listing or document id for the trace (NF-29)."""
        observation = self._tracer.start(
            "embedding", model_id=self.model.model_id, metadata=trace_metadata
        )
        try:
            embedding = self._invoke_with_retries(text)
        except EmbeddingUnavailable:
            self._tracer.end(observation, error="embedding_unavailable")
            raise
        self._tracer.end(observation, input_tokens=embedding.input_tokens)
        return embedding

    def _invoke_with_retries(self, text: str) -> Embedding:
        attempts = 1 + len(self._retry_delays)
        for attempt in range(1, attempts + 1):
            try:
                return self._invoke(text)
            except (BotoCoreError, ClientError) as error:
                if not _is_retryable(error):
                    raise
                log.warning(
                    "bedrock call failed",
                    extra={"attempt": attempt, "attempts": attempts, "error": type(error).__name__},
                )
                if attempt < attempts:
                    self._sleep(self._retry_delays[attempt - 1])
        raise EmbeddingUnavailable(f"embedding failed {attempts} times")

    def _invoke(self, text: str) -> Embedding:
        response = self._runtime.invoke_model(
            modelId=self.model.model_id,
            contentType="application/json",
            accept="application/json",
            body=json.dumps(
                {"inputText": text, "dimensions": self.model.dimension, "normalize": True}
            ),
        )
        body = json.loads(response["body"].read())
        return Embedding(vector=body["embedding"], input_tokens=body["inputTextTokenCount"])
