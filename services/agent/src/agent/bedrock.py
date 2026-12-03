"""The one way agent-service calls Bedrock (A-2): retries and tracing live here.

Bedrock is called with the environment's AWS credentials (NF-22). Throttling and 5xx answers
are retried 3 times with backoff; after that the caller gets EmbeddingUnavailable or
ModelUnavailable, which the app turns into `503 embedding_unavailable` or `503 ai_unavailable`
with Retry-After (NF-2, NF-3).
"""

from __future__ import annotations

import json
import logging
import time
from collections.abc import Callable, Mapping, Sequence
from dataclasses import dataclass
from typing import Any, TypeVar

import boto3
from botocore.config import Config
from botocore.exceptions import BotoCoreError, ClientError

from agent.tracing import Tracer

log = logging.getLogger("agent.bedrock")

RETRY_DELAYS_SECONDS = (0.5, 1.0, 2.0)
# The Messages API version Bedrock's InvokeModel takes for Claude.
ANTHROPIC_VERSION = "bedrock-2023-05-31"
RETRYABLE_ERROR_CODES = {
    "ThrottlingException",
    "TooManyRequestsException",
    "ServiceUnavailableException",
    "InternalServerException",
    "ModelNotReadyException",
}


T = TypeVar("T")


class BedrockUnavailable(RuntimeError):
    """Bedrock kept throttling or failing after every retry."""


class EmbeddingUnavailable(BedrockUnavailable):
    """An embedding call kept failing."""


class ModelUnavailable(BedrockUnavailable):
    """A call to the document model kept failing."""


@dataclass(frozen=True)
class EmbeddingModel:
    model_id: str
    dimension: int


@dataclass(frozen=True)
class Embedding:
    vector: list[float]
    input_tokens: int


@dataclass(frozen=True)
class ModelCall:
    model_id: str
    system: str
    content: list[dict[str, Any]]
    # The JSON schema the reply must follow (structured outputs).
    reply_schema: dict[str, Any]
    max_tokens: int
    effort: str


@dataclass(frozen=True)
class ModelReply:
    """The parsed JSON reply, or None when the model refused, ran out of tokens or sent
    something that is not a JSON object."""

    output: dict[str, Any] | None
    stop_reason: str | None
    input_tokens: int
    output_tokens: int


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
        self.tracer = tracer
        self.model = model
        self._retry_delays = tuple(retry_delays)
        self._sleep = sleep

    def embed(self, text: str, trace_metadata: Mapping[str, Any]) -> Embedding:
        """Embed one text with the configured model (R-3.a): normalised, `dimension` long.
        `trace_metadata` carries the listing or document id for the trace (NF-29)."""
        observation = self.tracer.start(
            "embedding", model_id=self.model.model_id, metadata=trace_metadata
        )
        try:
            embedding = self._with_retries(lambda: self._invoke(text), EmbeddingUnavailable)
        except EmbeddingUnavailable:
            self.tracer.end(observation, error="embedding_unavailable")
            raise
        self.tracer.end(observation, input_tokens=embedding.input_tokens)
        return embedding

    def ask_json(self, call: ModelCall, trace: Any | None, name: str) -> ModelReply:
        """One Messages call whose reply follows `call.reply_schema` (BR-1, BR-2). It is
        traced as one generation named `name` inside `trace` (NF-29)."""
        generation = self.tracer.start_generation(
            trace,
            name,
            model_id=call.model_id,
            prompt=_traceable_prompt(call),
            metadata={"effort": call.effort},
        )
        try:
            response = self._with_retries(lambda: self._invoke_messages(call), ModelUnavailable)
        except ModelUnavailable:
            self.tracer.end(generation, error="ai_unavailable")
            raise
        reply = _model_reply(response)
        self.tracer.end(
            generation,
            input_tokens=reply.input_tokens,
            output_tokens=reply.output_tokens,
            output=reply.output,
            metadata={"stop_reason": reply.stop_reason},
        )
        return reply

    def _with_retries(self, invoke: Callable[[], T], unavailable: type[BedrockUnavailable]) -> T:
        attempts = 1 + len(self._retry_delays)
        for attempt in range(1, attempts + 1):
            try:
                return invoke()
            except (BotoCoreError, ClientError) as error:
                if not _is_retryable(error):
                    raise
                log.warning(
                    "bedrock call failed",
                    extra={"attempt": attempt, "attempts": attempts, "error": type(error).__name__},
                )
                if attempt < attempts:
                    self._sleep(self._retry_delays[attempt - 1])
        raise unavailable(f"bedrock call failed {attempts} times")

    def _invoke_messages(self, call: ModelCall) -> dict[str, Any]:
        """The Anthropic Messages request on InvokeModel: unlike the Converse document
        block, it gives Claude a PDF's page images as well as its text (BR-1). What Claude
        Sonnet 5.5 refuses is left out (BR-2): no sampling parameters, no `thinking` field
        (adaptive is the default), no forced tool."""
        body = {
            "anthropic_version": ANTHROPIC_VERSION,
            "max_tokens": call.max_tokens,
            "system": call.system,
            "messages": [{"role": "user", "content": call.content}],
            "output_config": {
                "format": {"type": "json_schema", "schema": call.reply_schema},
                "effort": call.effort,
            },
        }
        response = self._runtime.invoke_model(
            modelId=call.model_id,
            contentType="application/json",
            accept="application/json",
            body=json.dumps(body),
        )
        return json.loads(response["body"].read())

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


# A refused or cut-off reply may not follow the schema (structured outputs, "Invalid outputs").
UNFINISHED_STOP_REASONS = {"refusal", "max_tokens"}


def _model_reply(response: Mapping[str, Any]) -> ModelReply:
    """The JSON is in the text block, read by type: a thinking block can come first."""
    usage = response.get("usage", {})
    stop_reason = response.get("stop_reason")
    output = None
    if stop_reason not in UNFINISHED_STOP_REASONS:
        text = next(
            (b.get("text") for b in response.get("content", []) if b.get("type") == "text"),
            None,
        )
        output = _json_object(text)
    return ModelReply(
        output=output,
        stop_reason=stop_reason,
        input_tokens=usage.get("input_tokens", 0),
        output_tokens=usage.get("output_tokens", 0),
    )


def _json_object(text: str | None) -> dict[str, Any] | None:
    try:
        value = json.loads(text) if text else None
    except ValueError:
        return None
    return value if isinstance(value, dict) else None


def _traceable_prompt(call: ModelCall) -> dict[str, Any]:
    """The prompt as Langfuse shows it: a file's base64 data is replaced by its type and
    size."""
    content: list[dict[str, Any]] = []
    for block in call.content:
        if block["type"] == "text":
            content.append(block)
            continue
        source = block["source"]
        summary = f"[{block['type']}: {source['media_type']}, {len(source['data'])} base64 chars]"
        content.append({"type": "text", "text": summary})
    return {"system": call.system, "content": content, "reply_schema": call.reply_schema}
