"""Spec 013 EV-12: latency and cost read from the services' Langfuse traces, and the scores
written onto them. Langfuse is a fake with the SDK's method names; nothing is sent."""

from __future__ import annotations

from datetime import UTC, datetime
from types import SimpleNamespace
from typing import Any

from eval.settings import EvalSettings
from eval.traces import ANSWER_TRACE, LangfuseTraces, NoTraces, traces_from_settings

SINCE = datetime(2026, 12, 6, tzinfo=UTC)


def observation(**fields: Any) -> SimpleNamespace:
    defaults = {"trace_id": None, "metadata": None, "latency": None, "total_cost": None}
    return SimpleNamespace(**{**defaults, **fields})


class FakeLangfuse:
    """Root spans arrive one read late, as traces do after a call."""

    def __init__(self) -> None:
        self.root_reads = 0
        self.calls: list[dict[str, Any]] = []
        self.scores: list[dict[str, Any]] = []

    def iter_observation_pages(self, **query: Any) -> list[SimpleNamespace]:
        self.calls.append(query)
        if query.get("name") == "answer":
            self.root_reads += 1
            roots = [
                observation(trace_id="t-1", metadata={"question_id": "q-1"}, latency=3.2),
                observation(trace_id="t-other", metadata={"question_id": "q-other"}, latency=9.0),
            ]
            if self.root_reads > 1:
                roots.append(
                    observation(trace_id="t-2", metadata={"question_id": "q-2"}, latency=4.0)
                )
            return [SimpleNamespace(data=roots)]
        return [
            SimpleNamespace(data=[observation(trace_id="t-1", total_cost=0.004)]),
            SimpleNamespace(
                data=[
                    observation(trace_id="t-1", total_cost=0.006),
                    observation(trace_id="t-2", total_cost=None),
                ]
            ),
        ]

    def create_score(self, **score: Any) -> None:
        self.scores.append(score)

    def start_observation(self, **span: Any) -> SimpleNamespace:
        return SimpleNamespace(trace_id="t-run", end=lambda: None)


def test_ev12_latency_and_summed_cost_per_subject_waiting_for_late_traces() -> None:
    langfuse = FakeLangfuse()
    pauses: list[float] = []
    traces = LangfuseTraces(langfuse, attempts=3, pause_seconds=1.5, sleep=pauses.append)

    stats = traces.stats(ANSWER_TRACE, {"q-1", "q-2"}, SINCE)

    assert set(stats) == {"q-1", "q-2"}
    assert stats["q-1"].trace_id == "t-1"
    assert stats["q-1"].latency_seconds == 3.2
    assert abs(stats["q-1"].cost_usd - 0.01) < 1e-9
    assert stats["q-2"].cost_usd is None
    assert pauses == [1.5]
    assert langfuse.calls[0]["is_root_observation"] is True
    assert langfuse.calls[0]["from_start_time"] == SINCE


def test_ev12_one_boolean_score_per_case_on_its_trace() -> None:
    langfuse = FakeLangfuse()
    traces = LangfuseTraces(langfuse)

    assert traces.run_trace("first") == "t-run"
    traces.score("t-1", "eval_answers", False, "a-1: no expected source is cited")

    assert langfuse.scores == [
        {
            "name": "eval_answers",
            "value": 0.0,
            "data_type": "BOOLEAN",
            "trace_id": "t-1",
            "comment": "a-1: no expected source is cited",
        }
    ]


def test_ev12_without_langfuse_keys_nothing_is_read_or_written() -> None:
    traces = traces_from_settings(EvalSettings(langfuse_public_key="pk"))
    assert isinstance(traces, NoTraces)
    assert traces.stats(ANSWER_TRACE, {"q-1"}, SINCE) == {}
    assert traces.run_trace("first") is None
