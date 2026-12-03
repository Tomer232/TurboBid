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
class ModelTool:
    """The one tool the model must call; its input schema is the structured output."""

    name: str
    description: str
    input_schema: dict[str, Any]


@dataclass(frozen=True)
class ModelCall:
    model_id: str
    system: str
    content: list[dict[str, Any]]
    tool: ModelTool
    max_tokens: int


@dataclass(frozen=True)
class ToolReply:
    """The tool input the model sent, or None when it answered without calling the tool."""

    arguments: dict[str, Any] | None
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

    def call_tool(self, call: ModelCall, trace: Any | None, name: str) -> ToolReply:
        """One Converse call that must answer by calling `call.tool`, at temperature 0
        (BR-1). It is traced as one generation named `name` inside `trace` (NF-29)."""
        generation = self.tracer.start_generation(
            trace, name, model_id=call.model_id, prompt=_traceable_prompt(call)
        )
        try:
            response = self._with_retries(lambda: self._converse(call), ModelUnavailable)
        except ModelUnavailable:
            self.tracer.end(generation, error="ai_unavailable")
            raise
        reply = _tool_reply(response, call.tool.name)
        self.tracer.end(
            generation,
            input_tokens=reply.input_tokens,
            output_tokens=reply.output_tokens,
            output=reply.arguments,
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

    def _converse(self, call: ModelCall) -> dict[str, Any]:
        return self._runtime.converse(
            modelId=call.model_id,
            system=[{"text": call.system}],
            messages=[{"role": "user", "content": call.content}],
            inferenceConfig={"temperature": 0, "maxTokens": call.max_tokens},
            toolConfig={
                "tools": [
                    {
                        "toolSpec": {
                            "name": call.tool.name,
                            "description": call.tool.description,
                            "inputSchema": {"json": call.tool.input_schema},
                        }
                    }
                ],
                "toolChoice": {"tool": {"name": call.tool.name}},
            },
        )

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


def _tool_reply(response: Mapping[str, Any], tool_name: str) -> ToolReply:
    usage = response.get("usage", {})
    arguments = None
    for block in response.get("output", {}).get("message", {}).get("content", []):
        tool_use = block.get("toolUse")
        if tool_use and tool_use.get("name") == tool_name:
            arguments = tool_use.get("input")
            break
    return ToolReply(
        arguments=arguments if isinstance(arguments, dict) else None,
        input_tokens=usage.get("inputTokens", 0),
        output_tokens=usage.get("outputTokens", 0),
    )


def _traceable_prompt(call: ModelCall) -> dict[str, Any]:
    """The prompt as Langfuse shows it: file bytes are replaced by their format and size."""
    content: list[dict[str, Any]] = []
    for block in call.content:
        kind = next((k for k in ("document", "image") if k in block), None)
        if kind is None:
            content.append(block)
            continue
        size = len(block[kind]["source"]["bytes"])
        content.append({"text": f"[{kind}: {block[kind]['format']}, {size} bytes]"})
    return {"system": call.system, "content": content, "tool": call.tool.name}
