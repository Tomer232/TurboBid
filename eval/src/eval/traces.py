"""Langfuse for the runner (EV-12): latency and cost read back from the services' traces, and
one score per case written onto them.

agent-service opens one trace per answer (`answer`, with the question id) and per document
read (`document_read`, with the document id); both ids are in the root span's metadata.
Cases with no trace of their own (retrieval) are scored on one trace the runner opens for
the run. With no Langfuse keys nothing is read or written, and the report says so.
"""

from __future__ import annotations

import logging
import time
from collections.abc import Callable
from dataclasses import dataclass
from datetime import datetime
from typing import Any, Protocol

from langfuse import Langfuse

from eval.settings import EvalSettings

log = logging.getLogger("eval.traces")

# agent-service's root span names and the metadata key that names each one's subject.
ANSWER_TRACE = ("answer", "question_id")
DOCUMENT_TRACE = ("document_read", "document_id")
# Traces reach Langfuse a few seconds after the call: wait for the missing ones this long.
READ_ATTEMPTS = 6
READ_PAUSE_SECONDS = 10.0


@dataclass(frozen=True)
class TraceStats:
    trace_id: str
    latency_seconds: float | None
    cost_usd: float | None


class TraceStore(Protocol):
    configured: bool

    def stats(
        self, trace: tuple[str, str], subject_ids: set[str], since: datetime
    ) -> dict[str, TraceStats]: ...

    def run_trace(self, label: str) -> str | None: ...

    def score(self, trace_id: str | None, name: str, passed: bool, comment: str) -> None: ...

    def flush(self) -> None: ...


class NoTraces:
    """Langfuse is not configured."""

    configured = False

    def stats(
        self, trace: tuple[str, str], subject_ids: set[str], since: datetime
    ) -> dict[str, TraceStats]:
        return {}

    def run_trace(self, label: str) -> str | None:
        return None

    def score(self, trace_id: str | None, name: str, passed: bool, comment: str) -> None:
        return None

    def flush(self) -> None:
        return None


class LangfuseTraces:
    configured = True

    def __init__(
        self,
        langfuse: Any,
        *,
        attempts: int = READ_ATTEMPTS,
        pause_seconds: float = READ_PAUSE_SECONDS,
        sleep: Callable[[float], None] = time.sleep,
    ) -> None:
        self._langfuse = langfuse
        self._attempts = attempts
        self._pause_seconds = pause_seconds
        self._sleep = sleep

    def stats(
        self, trace: tuple[str, str], subject_ids: set[str], since: datetime
    ) -> dict[str, TraceStats]:
        """Latency of each subject's root span and the summed cost of its trace, keyed by
        subject id. Subjects whose trace never arrives are left out."""
        roots: dict[str, Any] = {}
        for attempt in range(self._attempts):
            roots = self._root_spans(trace, since)
            if subject_ids <= roots.keys():
                break
            if attempt < self._attempts - 1:
                self._sleep(self._pause_seconds)
        costs = self._costs_by_trace(since)
        return {
            subject_id: TraceStats(
                trace_id=root.trace_id,
                latency_seconds=root.latency,
                cost_usd=costs.get(root.trace_id),
            )
            for subject_id, root in roots.items()
            if subject_id in subject_ids
        }

    def _root_spans(self, trace: tuple[str, str], since: datetime) -> dict[str, Any]:
        name, subject_key = trace
        roots = {}
        for page in self._langfuse.iter_observation_pages(
            name=name,
            is_root_observation=True,
            from_start_time=since,
            fields="core,basic,metadata,metrics",
            limit=1000,
        ):
            for observation in page.data:
                subject_id = (observation.metadata or {}).get(subject_key)
                if subject_id:
                    roots[str(subject_id)] = observation
        return roots

    def _costs_by_trace(self, since: datetime) -> dict[str, float]:
        costs: dict[str, float] = {}
        for page in self._langfuse.iter_observation_pages(
            from_start_time=since, fields="core,usage", limit=1000
        ):
            for observation in page.data:
                if observation.total_cost is not None and observation.trace_id:
                    costs[observation.trace_id] = (
                        costs.get(observation.trace_id, 0.0) + observation.total_cost
                    )
        return costs

    def run_trace(self, label: str) -> str | None:
        span = self._langfuse.start_observation(
            name="evaluation_run", as_type="span", metadata={"label": label}
        )
        span.end()
        return span.trace_id

    def score(self, trace_id: str | None, name: str, passed: bool, comment: str) -> None:
        if trace_id is None:
            return
        self._langfuse.create_score(
            name=name,
            value=1.0 if passed else 0.0,
            data_type="BOOLEAN",
            trace_id=trace_id,
            comment=comment,
        )

    def flush(self) -> None:
        self._langfuse.flush()


def traces_from_settings(settings: EvalSettings) -> TraceStore:
    if not (settings.langfuse_public_key and settings.langfuse_secret_key):
        return NoTraces()
    return LangfuseTraces(
        Langfuse(
            public_key=settings.langfuse_public_key,
            secret_key=settings.langfuse_secret_key,
            host=settings.langfuse_host,
        )
    )
