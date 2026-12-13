"""056 Demo A review: the model gate's waiting deadline is strict, and a slot is never lost.

The gate's clock and sleep are replaced, so a late wake (a sleep that returns after the
deadline, as a busy event loop allows) is reproduced exactly instead of by timing.
"""

from __future__ import annotations

import asyncio
from collections.abc import Callable, Iterator
from types import SimpleNamespace

import pytest
from listing import model_gate
from listing.model_gate import ModelBusy, ModelGate

pytestmark = pytest.mark.nodb

START = 1_000.0


class GateClock:
    """The gate's monotonic clock and sleep. A sleep that reaches `late_from` runs
    `on_late_wake` and returns `oversleep` seconds after the delay it was asked for."""

    def __init__(self) -> None:
        self.now = START
        self.sleeps: list[float] = []
        self.late_from = float("inf")
        self.oversleep = 0.0
        self.on_late_wake: Callable[[], None] = lambda: None

    def monotonic(self) -> float:
        return self.now

    async def sleep(self, delay: float) -> None:
        self.sleeps.append(delay)
        self.now += delay
        if self.now >= self.late_from:
            self.on_late_wake()
            self.now += self.oversleep
            self.late_from = float("inf")
        for _ in range(3):  # let a released holder run to its exit
            await asyncio.sleep(0)


@pytest.fixture
def gate_clock(monkeypatch: pytest.MonkeyPatch) -> Iterator[GateClock]:
    fake = GateClock()
    monkeypatch.setattr(model_gate, "time", SimpleNamespace(monotonic=fake.monotonic))
    monkeypatch.setattr(model_gate, "asyncio", SimpleNamespace(sleep=fake.sleep))
    yield fake


class Holder:
    """A request holding a slot until released."""

    def __init__(self, gate: ModelGate) -> None:
        self.release = asyncio.Event()
        self._held = asyncio.Event()
        self.task = asyncio.ensure_future(self._hold(gate))

    async def _hold(self, gate: ModelGate) -> None:
        async with gate.slot():
            self._held.set()
            await self.release.wait()

    async def started(self) -> Holder:
        await self._held.wait()
        return self


async def admitted(gate: ModelGate) -> bool:
    try:
        async with gate.slot():
            return True
    except ModelBusy:
        return False


def test_a3_a_slot_freed_during_the_final_sleep_is_not_taken_after_the_deadline(gate_clock):
    """The holder leaves while the waiter's last sleep runs past its deadline: the waiter
    is refused (the route's retryable 503) instead of starting model work late."""

    async def scenario() -> tuple[bool, tuple[int, int], bool]:
        gate = ModelGate(concurrency=1, queue_limit=1, wait_seconds=1.0)
        holder = await Holder(gate).started()
        gate_clock.late_from = START + 0.99
        gate_clock.oversleep = 0.5
        gate_clock.on_late_wake = holder.release.set
        late = await admitted(gate)
        load_after = gate.load()
        await holder.task
        return late, load_after, await admitted(gate)

    late, load_after, later_caller = asyncio.run(scenario())

    assert late is False
    assert load_after == (0, 0)  # the slot came free, nobody took it, the line is empty
    assert later_caller is True
    assert len(gate_clock.sleeps) > 1  # it polled before the final sleep


def test_a3_a_first_wake_past_the_deadline_is_refused(gate_clock):
    async def scenario() -> tuple[bool, tuple[int, int]]:
        gate = ModelGate(concurrency=1, queue_limit=1, wait_seconds=0.05)
        holder = await Holder(gate).started()
        gate_clock.late_from = START
        gate_clock.oversleep = 1.0
        gate_clock.on_late_wake = holder.release.set
        outcome = await admitted(gate)
        await holder.task
        return outcome, gate.load()

    outcome, load_after = asyncio.run(scenario())

    assert outcome is False and load_after == (0, 0)
    assert len(gate_clock.sleeps) == 1


def test_a3_a_waiter_is_admitted_when_a_slot_frees_before_the_deadline(gate_clock):
    async def scenario() -> tuple[bool, tuple[int, int]]:
        gate = ModelGate(concurrency=1, queue_limit=1, wait_seconds=1.0)
        holder = await Holder(gate).started()
        gate_clock.late_from = START + 0.1
        gate_clock.on_late_wake = holder.release.set
        outcome = await admitted(gate)
        await holder.task
        return outcome, gate.load()

    outcome, load_after = asyncio.run(scenario())

    assert outcome is True and load_after == (0, 0)
    assert gate_clock.now < START + 1.0


def test_a3_no_sleep_runs_past_the_deadline(gate_clock):
    """The last sleep is shortened to the time left, so the waiter gives up on time."""

    async def scenario() -> bool:
        gate = ModelGate(concurrency=1, queue_limit=1, wait_seconds=0.05)
        holder = await Holder(gate).started()
        outcome = await admitted(gate)
        holder.release.set()
        await holder.task
        return outcome

    assert asyncio.run(scenario()) is False
    assert gate_clock.now == pytest.approx(START + 0.05)


def test_a3_a_cancelled_waiter_leaves_the_line_and_takes_no_slot(gate_clock):
    async def scenario() -> tuple[tuple[int, int], tuple[int, int], bool]:
        gate = ModelGate(concurrency=1, queue_limit=1, wait_seconds=60.0)
        holder = await Holder(gate).started()
        waiter = asyncio.ensure_future(admitted(gate))
        await asyncio.sleep(0)
        waiting = gate.load()
        waiter.cancel()
        with pytest.raises(asyncio.CancelledError):
            await waiter
        cancelled = gate.load()
        holder.release.set()
        await holder.task
        return waiting, cancelled, await admitted(gate)

    waiting, cancelled, recovered = asyncio.run(scenario())

    assert waiting == (1, 1)
    assert cancelled == (1, 0)
    assert recovered is True


def test_a3_a_cancelled_slot_holder_returns_its_slot(gate_clock):
    async def scenario() -> tuple[tuple[int, int], bool]:
        gate = ModelGate(concurrency=1, queue_limit=0, wait_seconds=1.0)
        holder = await Holder(gate).started()
        holder.task.cancel()
        with pytest.raises(asyncio.CancelledError):
            await holder.task
        return gate.load(), await admitted(gate)

    load_after, recovered = asyncio.run(scenario())

    assert load_after == (0, 0) and recovered is True


def test_a3_capacity_recovers_after_a_wait_times_out(gate_clock):
    async def scenario() -> tuple[bool, tuple[int, int], bool]:
        gate = ModelGate(concurrency=1, queue_limit=1, wait_seconds=0.1)
        holder = await Holder(gate).started()
        timed_out = await admitted(gate)
        after_timeout = gate.load()
        holder.release.set()
        await holder.task
        return timed_out, after_timeout, await admitted(gate)

    timed_out, after_timeout, recovered = asyncio.run(scenario())

    assert timed_out is False
    assert after_timeout == (1, 0)
    assert recovered is True


def test_a3_zero_waiting_slots_refuse_at_once_when_busy(gate_clock):
    async def scenario() -> tuple[bool, bool]:
        gate = ModelGate(concurrency=1, queue_limit=0, wait_seconds=5.0)
        free = await admitted(gate)
        holder = await Holder(gate).started()
        busy = await admitted(gate)
        holder.release.set()
        await holder.task
        return free, busy

    free, busy = asyncio.run(scenario())

    assert free is True and busy is False
    assert gate_clock.sleeps == []  # refused without waiting


def test_a3_a_full_line_refuses_at_once(gate_clock):
    async def scenario() -> tuple[bool, tuple[int, int]]:
        gate = ModelGate(concurrency=1, queue_limit=1, wait_seconds=60.0)
        holder = await Holder(gate).started()
        waiter = asyncio.ensure_future(admitted(gate))
        await asyncio.sleep(0)
        refused = await admitted(gate)
        line = gate.load()
        waiter.cancel()
        holder.release.set()
        await holder.task
        return refused, line

    refused, line = asyncio.run(scenario())

    assert refused is False and line == (1, 1)
