"""Langfuse tracing of model calls (NF-29, NF-20).

Tracing is best effort: when Langfuse is not configured nothing is sent, and when it fails
the failure is logged and the request goes on. The Langfuse client takes the environment of
every trace from LANGFUSE_TRACING_ENVIRONMENT itself.
"""

from __future__ import annotations

import logging
from collections.abc import Callable, Iterator, Mapping
from contextlib import ExitStack, contextmanager
from typing import Any

from langfuse import Langfuse, propagate_attributes

from agent.settings import Settings

log = logging.getLogger("agent.tracing")


class Tracer:
    def __init__(self, langfuse: Any | None) -> None:
        self._langfuse = langfuse

    @property
    def langfuse(self) -> Any | None:
        return self._langfuse

    def start(
        self,
        name: str,
        *,
        model_id: str,
        metadata: Mapping[str, Any],
        parent: Any | None = None,
    ) -> Any | None:
        """Open one embedding observation: inside `parent` when one is given, else as its
        own trace. Returns None when tracing is off or failed."""
        if self._langfuse is None:
            return None
        opener = parent if parent is not None else self._langfuse
        try:
            return opener.start_observation(
                name=name, as_type="embedding", model=model_id, metadata=dict(metadata)
            )
        except Exception:
            log.warning("tracing failed", exc_info=True)
            return None

    @contextmanager
    def session(self, session_id: str) -> Iterator[None]:
        """Put every observation opened inside this block into the session `session_id`."""
        with ExitStack() as stack:
            if self._langfuse is not None:
                try:
                    stack.enter_context(propagate_attributes(session_id=session_id))
                except Exception:
                    log.warning("tracing failed", exc_info=True)
            yield

    def start_trace(
        self,
        name: str,
        *,
        as_type: str = "span",
        metadata: Mapping[str, Any] | None = None,
        input_data: Any | None = None,
    ) -> Any | None:
        """Open the root observation that groups several model calls into one trace."""
        if self._langfuse is None:
            return None
        try:
            return self._langfuse.start_observation(
                name=name, as_type=as_type, metadata=dict(metadata or {}), input=input_data
            )
        except Exception:
            log.warning("tracing failed", exc_info=True)
            return None

    def start_generation(
        self,
        trace: Any | None,
        name: str,
        *,
        model_id: str,
        prompt: Any,
        metadata: Mapping[str, Any],
    ) -> Any | None:
        """Open one model call inside `trace`. None when the trace is None."""
        if trace is None:
            return None
        try:
            return trace.start_observation(
                name=name,
                as_type="generation",
                model=model_id,
                input=prompt,
                metadata=dict(metadata),
            )
        except Exception:
            log.warning("tracing failed", exc_info=True)
            return None

    def start_tool_call(
        self, trace: Any | None, name: str, *, as_type: str, input_data: Any
    ) -> Any | None:
        """Open one tool call inside `trace`, as a `tool` or a `retriever` observation."""
        if trace is None:
            return None
        try:
            return trace.start_observation(name=name, as_type=as_type, input=input_data)
        except Exception:
            log.warning("tracing failed", exc_info=True)
            return None

    def end(
        self,
        observation: Any | None,
        *,
        input_tokens: int | None = None,
        output_tokens: int | None = None,
        output: Any | None = None,
        metadata: Mapping[str, Any] | None = None,
        error: str | None = None,
    ) -> None:
        if observation is None:
            return
        try:
            usage = {"input": input_tokens, "output": output_tokens}
            usage = {kind: count for kind, count in usage.items() if count is not None}
            if usage:
                observation.update(usage_details=usage)
            if output is not None:
                observation.update(output=output)
            if metadata:
                observation.update(metadata=dict(metadata))
            if error:
                observation.update(level="ERROR", status_message=error)
            observation.end()
        except Exception:
            log.warning("tracing failed", exc_info=True)

    def flush(self) -> None:
        if self._langfuse is None:
            return
        try:
            self._langfuse.flush()
        except Exception:
            log.warning("tracing flush failed", exc_info=True)


class GuardedTracer(Tracer):
    """Spec 043 TR-2: every text this tracer sends to Langfuse passes through `guard` first:
    inputs, prompts and outputs, at any depth of their JSON."""

    def __init__(self, tracer: Tracer, guard: Callable[[str], str]) -> None:
        super().__init__(tracer.langfuse)
        self._guard = guard

    def start_trace(
        self,
        name: str,
        *,
        as_type: str = "span",
        metadata: Mapping[str, Any] | None = None,
        input_data: Any | None = None,
    ) -> Any | None:
        return super().start_trace(
            name, as_type=as_type, metadata=metadata, input_data=self.guarded(input_data)
        )

    def start_generation(
        self,
        trace: Any | None,
        name: str,
        *,
        model_id: str,
        prompt: Any,
        metadata: Mapping[str, Any],
    ) -> Any | None:
        return super().start_generation(
            trace, name, model_id=model_id, prompt=self.guarded(prompt), metadata=metadata
        )

    def start_tool_call(
        self, trace: Any | None, name: str, *, as_type: str, input_data: Any
    ) -> Any | None:
        return super().start_tool_call(
            trace, name, as_type=as_type, input_data=self.guarded(input_data)
        )

    def end(
        self,
        observation: Any | None,
        *,
        input_tokens: int | None = None,
        output_tokens: int | None = None,
        output: Any | None = None,
        metadata: Mapping[str, Any] | None = None,
        error: str | None = None,
    ) -> None:
        super().end(
            observation,
            input_tokens=input_tokens,
            output_tokens=output_tokens,
            output=self.guarded(output),
            metadata=metadata,
            error=error,
        )

    def guarded(self, value: Any) -> Any:
        if isinstance(value, str):
            return self._guard(value)
        if isinstance(value, Mapping):
            return {key: self.guarded(item) for key, item in value.items()}
        if isinstance(value, list | tuple):
            return [self.guarded(item) for item in value]
        return value


def tracer_from_settings(settings: Settings) -> Tracer:
    if not (settings.langfuse_public_key and settings.langfuse_secret_key):
        return Tracer(None)
    return Tracer(
        Langfuse(
            public_key=settings.langfuse_public_key,
            secret_key=settings.langfuse_secret_key,
            host=settings.langfuse_host,
        )
    )
