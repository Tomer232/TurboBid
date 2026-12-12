"""The one way agent-service calls Bedrock (A-2): retries and tracing live here.

Bedrock is called with the environment's AWS credentials (NF-22). Throttling and 5xx answers
are retried up to 3 times with backoff; after that the caller gets EmbeddingUnavailable or
ModelUnavailable, which the app turns into `503 embedding_unavailable` or `503 ai_unavailable`
with Retry-After (NF-2, NF-3).
"""

from __future__ import annotations

import json
import logging
import time
from collections.abc import Callable, Mapping, Sequence
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass, field
from time import monotonic
from typing import Any, TypeVar

import boto3
from botocore.config import Config
from botocore.exceptions import (
    BotoCoreError,
    ClientError,
    ConnectionClosedError,
    ConnectTimeoutError,
    EndpointConnectionError,
    ReadTimeoutError,
    ResponseStreamingError,
)

from agent.tracing import Tracer

log = logging.getLogger("agent.bedrock")

RETRY_DELAYS_SECONDS = (0.5, 1.0, 2.0)
# A synchronous SDK read can outlast the caller. Bound the number of outstanding
# reads and keep all retries on the waiting side, never in a detached worker.
_ANSWER_CALLS = ThreadPoolExecutor(thread_name_prefix="answer-bedrock")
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
    """A call to a Claude model kept failing."""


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
    trace_content: bool = True
    trace_input: dict[str, Any] | None = None
    # False turns adaptive thinking off. Claude Haiku 5.5 accepts that at effort high or
    # below; Claude Sonnet 5.5 refuses it (BR-2), so calls to Sonnet keep the default.
    thinking: bool = True


@dataclass(frozen=True)
class ToolStep:
    """One turn of a conversation in which the model may call tools (spec 008b). Its final
    reply, when it gives one, follows `reply_schema` (structured outputs)."""

    model_id: str
    system: str
    messages: list[dict[str, Any]]
    tools: list[dict[str, Any]]
    # False for the forced final call. The tools stay declared, because earlier turns hold
    # tool calls, and `tool_choice` none keeps the model from calling one. A forced tool
    # (`any`, `tool`) is what Claude Sonnet 5.5 rejects (BR-2); `none` is not forced.
    may_use_tools: bool
    reply_schema: dict[str, Any]
    max_tokens: int
    effort: str


@dataclass(frozen=True)
class ModelReply:
    """The parsed JSON reply, or None when the model refused, ran out of tokens or sent
    something that is not a JSON object. `content` is the reply's blocks as sent, so a
    conversation can hand them back unchanged in its next turn."""

    output: dict[str, Any] | None
    stop_reason: str | None
    input_tokens: int
    output_tokens: int
    content: list[dict[str, Any]] = field(default_factory=list)


def bedrock_runtime_client(region: str) -> Any:
    # Retries are ours (RETRY_DELAYS_SECONDS), so botocore's own are turned off.
    return boto3.client(
        "bedrock-runtime",
        region_name=region,
        config=Config(retries={"total_max_attempts": 1, "mode": "standard"}),
    )


def _is_retryable(error: Exception) -> bool:
    if isinstance(
        error,
        (
            EndpointConnectionError,
            ConnectTimeoutError,
            ConnectionClosedError,
            ReadTimeoutError,
            ResponseStreamingError,
        ),
    ):
        return True
    if isinstance(error, ClientError):
        code = error.response.get("Error", {}).get("Code")
        status = error.response.get("ResponseMetadata", {}).get("HTTPStatusCode", 0)
        return code in RETRYABLE_ERROR_CODES or status in (408, 429) or status >= 500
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
        deadline: float | None = None,
    ) -> None:
        self._runtime = runtime
        self.tracer = tracer
        self.model = model
        self._retry_delays = tuple(retry_delays)
        self._sleep = sleep
        self._deadline = deadline
        self._query_embeddings: dict[str, Embedding] = {}

    def for_answer(self, tracer: Tracer, deadline: float) -> BedrockClient:
        """Share the transport, but keep the guard, deadline and query vectors per question."""
        return BedrockClient(
            self._runtime,
            tracer,
            self.model,
            retry_delays=self._retry_delays,
            sleep=self._sleep,
            deadline=deadline,
        )

    def embed(
        self, text: str, trace_metadata: Mapping[str, Any], trace_parent: Any | None = None
    ) -> Embedding:
        """Embed one text with the configured model (R-3.a): normalised, `dimension` long.
        `trace_metadata` carries the listing or document id for the trace (NF-29). With a
        `trace_parent` the call is traced inside it instead of as its own trace."""
        observation = self.tracer.start(
            "embedding", model_id=self.model.model_id, metadata=trace_metadata, parent=trace_parent
        )
        if text in self._query_embeddings:
            self.tracer.end(observation, input_tokens=0, metadata={"cache_hit": True})
            return self._query_embeddings[text]
        try:
            embedding = self._with_retries(lambda: self._invoke(text), EmbeddingUnavailable)
        except (EmbeddingUnavailable, BotoCoreError, ClientError):
            self.tracer.end(observation, error="embedding_unavailable")
            raise
        self.tracer.end(observation, input_tokens=embedding.input_tokens)
        if self._deadline is not None:
            self._query_embeddings[text] = embedding
        return embedding

    def ask_json(self, call: ModelCall, trace: Any | None, name: str) -> ModelReply:
        """One Messages call whose reply follows `call.reply_schema` (BR-1, BR-2). It is
        traced as one generation named `name` inside `trace` (NF-29)."""
        body: dict[str, Any] = {
            "max_tokens": call.max_tokens,
            "system": call.system,
            "messages": [{"role": "user", "content": call.content}],
            "output_config": _output_config(call.reply_schema, call.effort),
        }
        if not call.thinking:
            body["thinking"] = {"type": "disabled"}
        return self._ask(
            call.model_id,
            body,
            _traceable_prompt(call) if call.trace_content else call.trace_input,
            {"effort": call.effort},
            trace,
            name,
            trace_content=call.trace_content,
            # The only JSON call in an answer is optional query translation. Its
            # thread must not retry after the two-second fallback (QB-3a).
            retry=self._deadline is None,
        )

    def ask_with_tools(self, step: ToolStep, trace: Any | None, name: str) -> ModelReply:
        """One turn of a tool-using conversation (spec 008b QB-2): the model either calls
        tools (`stop_reason` `tool_use`) or gives its final reply, which follows
        `step.reply_schema`. Traced as one generation named `name` inside `trace`."""
        body: dict[str, Any] = {
            "max_tokens": step.max_tokens,
            "system": step.system,
            "messages": step.messages,
            "tools": step.tools,
            "output_config": _output_config(step.reply_schema, step.effort),
        }
        if not step.may_use_tools:
            body["tool_choice"] = {"type": "none"}
        prompt = {"system": step.system, "messages": step.messages}
        metadata = {"effort": step.effort, "may_use_tools": step.may_use_tools}
        return self._ask(step.model_id, body, prompt, metadata, trace, name)

    def _ask(
        self,
        model_id: str,
        body: dict[str, Any],
        prompt: Any,
        metadata: Mapping[str, Any],
        trace: Any | None,
        name: str,
        *,
        trace_content: bool = True,
        retry: bool = True,
    ) -> ModelReply:
        generation = self.tracer.start_generation(
            trace, name, model_id=model_id, prompt=prompt, metadata=metadata
        )
        try:
            response = self._with_retries(
                lambda: self._invoke_messages(model_id, body),
                ModelUnavailable,
                retry=retry,
            )
        except (ModelUnavailable, BotoCoreError, ClientError):
            self.tracer.end(generation, error="ai_unavailable")
            raise
        reply = _model_reply(response)
        self.tracer.end(
            generation,
            input_tokens=reply.input_tokens,
            output_tokens=reply.output_tokens,
            output=(reply.output if reply.output is not None else reply.content)
            if trace_content
            else None,
            metadata={"stop_reason": reply.stop_reason},
        )
        return reply

    def _invoke_before_deadline(self, invoke: Callable[[], T]) -> T:
        deadline = self._deadline
        if deadline is None:
            return invoke()

        def start_if_current() -> T:
            if monotonic() >= deadline:
                raise TimeoutError
            return invoke()

        future = _ANSWER_CALLS.submit(start_if_current)
        try:
            result = future.result(timeout=deadline - monotonic())
        except TimeoutError:
            future.cancel()
            raise
        if monotonic() >= deadline:
            raise TimeoutError
        return result

    def _with_retries(
        self, invoke: Callable[[], T], unavailable: type[BedrockUnavailable], *, retry: bool = True
    ) -> T:
        attempts = 1 + len(self._retry_delays) if retry else 1
        for attempt in range(1, attempts + 1):
            try:
                return self._invoke_before_deadline(invoke)
            except TimeoutError as error:
                raise unavailable("bedrock call timed out") from error
            except (BotoCoreError, ClientError) as error:
                if not _is_retryable(error):
                    if isinstance(error, BotoCoreError):
                        raise unavailable(type(error).__name__) from error
                    raise
                log.warning(
                    "bedrock call failed",
                    extra={"attempt": attempt, "attempts": attempts, "error": type(error).__name__},
                )
                if attempt < attempts:
                    delay = self._retry_delays[attempt - 1]
                    if self._deadline is not None and monotonic() + delay >= self._deadline:
                        raise unavailable("no time left to retry") from error
                    self._sleep(delay)
        raise unavailable(f"bedrock call failed {attempts} times")

    def _invoke_messages(self, model_id: str, body: dict[str, Any]) -> dict[str, Any]:
        """The Anthropic Messages request on InvokeModel: unlike the Converse document
        block, it gives Claude a PDF's page images as well as its text (BR-1). What Claude
        Sonnet 5.5 refuses is left out of every body (BR-2): no sampling parameters, no
        `thinking` field (adaptive is the default) unless a call to another model turns
        thinking off, no forced tool."""
        response = self._runtime.invoke_model(
            modelId=model_id,
            contentType="application/json",
            accept="application/json",
            body=json.dumps({"anthropic_version": ANTHROPIC_VERSION, **body}),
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


def _output_config(reply_schema: dict[str, Any], effort: str) -> dict[str, Any]:
    return {"format": {"type": "json_schema", "schema": reply_schema}, "effort": effort}


def _model_reply(response: Mapping[str, Any]) -> ModelReply:
    """The JSON is in the text block, read by type: a thinking block can come first."""
    usage = response.get("usage", {})
    stop_reason = response.get("stop_reason")
    content = response.get("content", [])
    output = None
    if stop_reason not in UNFINISHED_STOP_REASONS:
        text = next((b.get("text") for b in content if b.get("type") == "text"), None)
        output = _json_object(text)
    return ModelReply(
        output=output,
        stop_reason=stop_reason,
        input_tokens=usage.get("input_tokens", 0),
        output_tokens=usage.get("output_tokens", 0),
        content=content,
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
