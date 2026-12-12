"""Shutdown and health: W-7, W-8. AC-15."""

from __future__ import annotations

import json
import os
import signal
import sys
import threading
import time

import httpx
import pytest
from moto.sqs import models as sqs_models
from worker.health import make_server, serve_in_background
from worker.main import install_signal_handlers
from worker_testkit import event


def _shutdown_scenario(queues, make_consumer, send_stop):
    """A slow handler is running; stop arrives; a second message is waiting on the queue."""
    started, release = threading.Event(), threading.Event()
    handled: list[str] = []

    def slow(m, _d):
        handled.append(m.event_type)
        started.set()
        release.wait(10)

    def quick(m, _d):
        handled.append(m.event_type)

    consumer = make_consumer(handlers={"slow": slow, "quick": quick}, max_in_flight=1)
    queues.send(event("slow"))
    result: dict[str, bool] = {}
    loop = threading.Thread(target=lambda: result.update(clean=consumer.run()))
    loop.start()
    assert started.wait(10)
    queues.send(event("quick"))

    send_stop(consumer)
    for _ in range(500):
        if consumer.stopping:
            break
        time.sleep(0.01)
    assert consumer.stopping
    assert loop.is_alive()  # still waiting for the running handler

    release.set()
    loop.join(10)
    assert not loop.is_alive()
    assert result["clean"] is True
    assert handled == ["slow"]  # no new message taken after the stop
    remaining = [json.loads(m["Body"])["event_type"] for m in queues.receive_all()]
    assert remaining == ["quick"]  # slow was deleted; quick was never taken


@pytest.mark.skipif(
    sys.platform == "win32",
    reason="SIGTERM to self kills the process on Windows; the target is Linux (EC2, CI)",
)
def test_ac15_sigterm_lets_running_handler_finish_and_takes_nothing_new(queues, make_consumer):
    """AC-15 / W-7: a real SIGTERM while a handler runs: it finishes, its message is deleted
    before the loop exits, and no new message is taken."""
    previous = signal.getsignal(signal.SIGTERM)
    try:

        def send_sigterm(consumer):
            install_signal_handlers(consumer.stop, [signal.SIGTERM])
            os.kill(os.getpid(), signal.SIGTERM)

        _shutdown_scenario(queues, make_consumer, send_sigterm)
    finally:
        signal.signal(signal.SIGTERM, previous)


def test_ac15_stop_lets_running_handler_finish_and_takes_nothing_new(queues, make_consumer):
    """AC-15 / W-7 on every platform: stop() is what the SIGTERM handler calls."""
    _shutdown_scenario(queues, make_consumer, lambda consumer: consumer.stop())


def test_w7_handler_overrunning_grace_period_keeps_its_message(queues, make_consumer):
    """W-7 / W-3: a handler still running after the grace period: run() reports it and the
    message is not deleted, so SQS redelivers it."""
    release = threading.Event()
    started = threading.Event()

    def stuck(_m, _d):
        started.set()
        release.wait(10)

    consumer = make_consumer(handlers={"stuck": stuck}, shutdown_grace_seconds=0.1)
    queues.send(event("stuck"))
    consumer.poll_once()
    assert started.wait(10)
    consumer.stop()
    try:
        assert consumer.run() is False
        assert queues.count() == 1
    finally:
        release.set()


def test_w7_messages_received_during_shutdown_are_released(
    queues, make_consumer, monkeypatch
) -> None:
    """W-7: a receive that returns after stop() hands its messages back untouched."""
    # Moto uses now > visible_at, so a zero timeout still needs one clock tick on Windows.
    now_ms = sqs_models.unix_time_millis()
    monkeypatch.setattr(sqs_models, "unix_time_millis", lambda: now_ms)
    handled: list[str] = []
    consumer = make_consumer(handlers={"t": lambda m, _d: handled.append(m.event_type)})

    class StopDuringReceive:
        def __init__(self, real):
            self.real = real

        def receive_message(self, **kw):
            consumer.stop()
            response = self.real.receive_message(**kw)
            assert len(response["Messages"]) == 1
            return response

        def __getattr__(self, name):
            return getattr(self.real, name)

    consumer._sqs = StopDuringReceive(queues.sqs)
    queues.send(event("t"))
    now_ms += 1
    assert consumer.poll_once() == 0
    assert handled == []
    now_ms += 1
    assert len(queues.receive_all()) == 1  # visible again at once


def test_w8_health_reports_poll_loop_freshness(queues, make_consumer):
    """W-8: healthy while the poll loop ran within the last 60 s."""
    now = [1000.0]
    consumer = make_consumer(monotonic=lambda: now[0])
    assert consumer.healthy() is False  # never polled
    consumer.poll_once()
    assert consumer.healthy() is True
    now[0] += 60
    assert consumer.healthy() is True
    now[0] += 1
    assert consumer.healthy() is False


def test_w8_health_endpoint():
    """W-8: GET /healthz is 200 when healthy, 503 problem+json when not; nothing else."""
    state = {"healthy": True}
    server = make_server("127.0.0.1", 0, lambda: state["healthy"])
    serve_in_background(server)
    base = f"http://127.0.0.1:{server.server_address[1]}"
    try:
        ok = httpx.get(f"{base}/healthz")
        assert ok.status_code == 200 and ok.json() == {"status": "ok"}
        state["healthy"] = False
        bad = httpx.get(f"{base}/healthz")
        assert bad.status_code == 503
        assert bad.headers["content-type"] == "application/problem+json"
        assert bad.json()["code"] == "unhealthy"
        assert httpx.get(f"{base}/other").json()["code"] == "not_found"
    finally:
        server.shutdown()
        server.server_close()
