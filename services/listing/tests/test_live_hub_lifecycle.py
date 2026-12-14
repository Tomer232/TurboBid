"""056 Demo F, F2 shutdown during pruning: `LiveHub.stop()` returns as soon as the work
already in flight finishes, whatever the prune interval, and starts nothing after it.

The hub's database steps are replaced by recorded fakes, so a prune or poll can be held
at a barrier and released at an exact moment. Every scenario runs with production's
five-minute interval as well as short ones: a stop that waited for the interval would
time out here instead of passing slowly.
"""

from __future__ import annotations

import asyncio
from collections.abc import Awaitable, Callable
from contextlib import suppress
from datetime import UTC, datetime

import pytest
from listing.live_feed import PRUNE_INTERVAL_SECONDS, LiveHub
from sqlalchemy.orm import sessionmaker

pytestmark = pytest.mark.nodb

POLL_SECONDS = 0.01
STOP_SECONDS = 1.0
REPEATS = 20
INTERVALS = [0.2, 0.8, 1.5, PRUNE_INTERVAL_SECONDS]


class Step:
    """A fake hub step that counts its calls and can be held at a barrier."""

    def __init__(self, *, fails: bool = False) -> None:
        self.calls = 0
        self.fails = fails
        self.entered = asyncio.Event()
        self.release = asyncio.Event()
        self.release.set()

    def hold(self) -> None:
        self.release.clear()

    async def __call__(self) -> None:
        self.calls += 1
        self.entered.set()
        await self.release.wait()
        if self.fails:
            raise RuntimeError("simulated database failure")


class FakeSteps:
    def __init__(self, hub: LiveHub, *, prune_fails: bool = False) -> None:
        self.prune = Step(fails=prune_fails)
        self.resync = Step()
        self.poll = Step()
        hub._prune = self.prune  # type: ignore[method-assign]
        hub._resync = self.resync  # type: ignore[method-assign]
        hub._poll = self.poll  # type: ignore[method-assign]


def run(
    scenario: Callable[[LiveHub, FakeSteps], Awaitable[None]], interval: float, **steps: bool
) -> None:
    async def main() -> None:
        hub = LiveHub(
            sessionmaker(),
            lambda: datetime.now(UTC),
            poll_seconds=POLL_SECONDS,
            prune_interval_seconds=interval,
        )
        fakes = FakeSteps(hub, **steps)
        hub.start()
        await scenario(hub, fakes)
        # Leak-free: the hub's task is finished and nothing else is left scheduled.
        assert hub._task is not None and hub._task.done()
        assert asyncio.all_tasks() == {asyncio.current_task()}

    asyncio.run(main())


def deadline(hub: LiveHub) -> float:
    """Far above a prompt stop, and below the interval a stop must never wait out."""
    return min(STOP_SECONDS, hub._prune_interval_seconds / 2)


async def stop_promptly(hub: LiveHub) -> None:
    await asyncio.wait_for(hub.stop(), deadline(hub))


async def settle() -> None:
    """Let the hub run past any wake it was given."""
    await asyncio.sleep(POLL_SECONDS * 5)


@pytest.mark.parametrize("interval", INTERVALS)
@pytest.mark.parametrize("prune_fails", [False, True], ids=["prune-succeeds", "prune-fails"])
def test_stop_during_a_held_prune_finishes_it_then_stops_at_once(
    interval: float, prune_fails: bool
) -> None:
    async def scenario(hub: LiveHub, fakes: FakeSteps) -> None:
        fakes.prune.hold()
        await fakes.prune.entered.wait()
        stopping = asyncio.create_task(hub.stop())
        await settle()
        assert not stopping.done(), "stop must wait for the database work in flight"

        fakes.prune.release.set()
        await asyncio.wait_for(stopping, deadline(hub))
        assert (fakes.prune.calls, fakes.resync.calls, fakes.poll.calls) == (1, 0, 0)

    for _ in range(REPEATS):
        run(scenario, interval, prune_fails=prune_fails)


@pytest.mark.parametrize("interval", INTERVALS)
def test_a_stream_opened_during_the_held_prune_starts_no_read_after_stop(interval: float) -> None:
    async def scenario(hub: LiveHub, fakes: FakeSteps) -> None:
        fakes.prune.hold()
        await fakes.prune.entered.wait()
        hub.open_stream()
        stopping = asyncio.create_task(hub.stop())
        fakes.prune.release.set()
        await asyncio.wait_for(stopping, deadline(hub))
        await settle()
        assert (fakes.prune.calls, fakes.resync.calls, fakes.poll.calls) == (1, 0, 0)
        hub.close_stream()

    for _ in range(REPEATS):
        run(scenario, interval)


@pytest.mark.parametrize("interval", INTERVALS)
def test_ordinary_idle_stop_is_prompt(interval: float) -> None:
    async def scenario(hub: LiveHub, fakes: FakeSteps) -> None:
        await fakes.prune.entered.wait()
        await settle()  # now waiting idle
        await stop_promptly(hub)
        assert (fakes.prune.calls, fakes.resync.calls, fakes.poll.calls) == (1, 0, 0)

    for _ in range(REPEATS):
        run(scenario, interval)


@pytest.mark.parametrize("interval", INTERVALS)
def test_stop_during_a_held_poll_starts_no_further_poll(interval: float) -> None:
    async def scenario(hub: LiveHub, fakes: FakeSteps) -> None:
        hub.open_stream()
        await fakes.poll.entered.wait()
        fakes.poll.hold()
        polls = fakes.poll.calls
        fakes.poll.entered.clear()
        await fakes.poll.entered.wait()  # the next poll is now held
        stopping = asyncio.create_task(hub.stop())
        fakes.poll.release.set()
        await asyncio.wait_for(stopping, deadline(hub))
        prunes = fakes.prune.calls
        await settle()
        assert fakes.poll.calls == polls + 1
        assert fakes.prune.calls == prunes
        hub.close_stream()

    for _ in range(REPEATS):
        run(scenario, interval)


@pytest.mark.parametrize("interval", INTERVALS)
def test_stop_while_a_reader_waits_and_its_stream_closes(interval: float) -> None:
    async def scenario(hub: LiveHub, fakes: FakeSteps) -> None:
        hub.open_stream()
        await fakes.resync.entered.wait()
        reader = asyncio.create_task(hub.events_after(0, timeout=60))
        await settle()
        assert not reader.done()

        stopping = asyncio.create_task(hub.stop())
        reader.cancel()
        with suppress(asyncio.CancelledError):
            await reader
        hub.close_stream()
        await asyncio.wait_for(stopping, deadline(hub))
        assert hub.open_streams == 0

    for _ in range(REPEATS):
        run(scenario, interval)


@pytest.mark.parametrize("interval", INTERVALS)
def test_an_idle_hub_wakes_for_a_new_stream(interval: float) -> None:
    async def scenario(hub: LiveHub, fakes: FakeSteps) -> None:
        await fakes.prune.entered.wait()
        await settle()  # now waiting idle
        hub.open_stream()
        await asyncio.wait_for(fakes.resync.entered.wait(), STOP_SECONDS)
        await asyncio.wait_for(fakes.poll.entered.wait(), STOP_SECONDS)
        hub.close_stream()
        await stop_promptly(hub)

    for _ in range(REPEATS):
        run(scenario, interval)


@pytest.mark.parametrize("interval", INTERVALS)
def test_a_stream_opened_during_a_held_prune_is_not_lost(interval: float) -> None:
    async def scenario(hub: LiveHub, fakes: FakeSteps) -> None:
        fakes.prune.hold()
        await fakes.prune.entered.wait()
        hub.open_stream()
        fakes.prune.release.set()
        await asyncio.wait_for(fakes.resync.entered.wait(), STOP_SECONDS)
        hub.close_stream()
        await stop_promptly(hub)

    for _ in range(REPEATS):
        run(scenario, interval)
