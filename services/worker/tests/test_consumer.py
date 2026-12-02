"""Consumer framework: W-1 to W-5, NF-6.a, NF-7, NF-30. AC-1 to AC-4, AC-16, AC-17."""

from __future__ import annotations

import logging
import threading

import pytest
from worker.handlers import HANDLERS
from worker.messages import Message
from worker_testkit import LISTING_ID, event, make_queues, poll_and_wait


def _finished(caplog: pytest.LogCaptureFixture) -> list[logging.LogRecord]:
    return [r for r in caplog.records if r.getMessage() == "message finished"]


def test_ac1_registered_type_reaches_handler_and_is_deleted(queues, make_consumer, caplog):
    """AC-1 / W-1, W-2, W-3: parsed payload reaches the handler; message deleted after return."""
    seen: list[Message] = []
    consumer = make_consumer(handlers={"test.event": lambda m, _d: seen.append(m)})
    queues.send(event("test.event", listing_id=LISTING_ID, request_id="req-ac1"))

    caplog.set_level(logging.INFO)
    assert poll_and_wait(consumer) == 1

    assert len(seen) == 1
    assert seen[0].event_type == "test.event"
    assert seen[0].payload == {"listing_id": LISTING_ID, "request_id": "req-ac1"}
    assert seen[0].request_id == "req-ac1"
    assert queues.count() == 0
    # NF-30: one line on receipt and one on finish, with event_type, request_id, outcome, duration
    received = [r for r in caplog.records if r.getMessage() == "message received"]
    assert len(received) == 1 and received[0].event_type == "test.event"
    (done,) = _finished(caplog)
    assert done.event_type == "test.event"
    assert done.request_id == "req-ac1"
    assert done.outcome == "ok"
    assert isinstance(done.duration_ms, float)


def test_ac2_handler_that_raises_leaves_message_and_logs_error(queues, make_consumer, caplog):
    """AC-2 / W-3: not deleted; error logged with event_type and request_id."""

    def boom(_m, _d):
        raise RuntimeError("downstream broke")

    consumer = make_consumer(handlers={"test.event": boom})
    queues.send(event("test.event", request_id="req-ac2"))

    poll_and_wait(consumer)

    assert queues.count() == 1
    (done,) = _finished(caplog)
    assert done.levelno == logging.ERROR
    assert done.event_type == "test.event"
    assert done.request_id == "req-ac2"
    assert done.outcome == "error"
    assert done.exc_info is not None


def test_ac3_message_failing_three_receives_ends_in_dead_letter_queue(sqs, deps, make_consumer):
    """AC-3 / W-3, NF-7: with the queue set to 3 receives, the failing message lands in the DLQ."""
    q = make_queues(sqs, "redrive", visibility_timeout=0)
    calls: list[int] = []

    def boom(m, _d):
        calls.append(m.receive_count)
        raise RuntimeError("always fails")

    consumer = make_consumer(sqs_client=sqs, queue_url=q.url, handlers={"test.event": boom})
    q.send(event("test.event"))

    for _ in range(4):
        poll_and_wait(consumer)

    assert calls == [1, 2, 3]
    dead = q.receive_all(q.dlq_url)
    assert len(dead) == 1
    assert q.receive_all() == []


@pytest.mark.parametrize(
    ("body", "outcome"),
    [
        ('{"event_type": "no.such.event", "payload": {}}', "unknown_event_type"),
        ("this is not json", "bad_body"),
        ('{"payload": {}}', "bad_body"),
        ('{"event_type": "listing.live", "payload": "x"}', "bad_body"),
    ],
)
def test_ac4_unknown_type_and_unparseable_body_are_kept_and_logged(
    queues, make_consumer, caplog, body, outcome
):
    """AC-4 / W-4: not deleted (so it reaches the DLQ), logged as an error."""
    consumer = make_consumer()
    queues.send(body)

    poll_and_wait(consumer)

    assert queues.count() == 1
    (done,) = _finished(caplog)
    assert done.levelno == logging.ERROR
    assert done.outcome == outcome


def test_ac4_unknown_type_reaches_dead_letter_queue(sqs, deps, make_consumer):
    """AC-4 / NF-7: an unknown event_type ends in the DLQ, not in the void."""
    q = make_queues(sqs, "unknown", visibility_timeout=0)
    consumer = make_consumer(sqs_client=sqs, queue_url=q.url)
    q.send(event("no.such.event"))
    for _ in range(4):
        poll_and_wait(consumer)
    assert len(q.receive_all(q.dlq_url)) == 1


def test_ac16_visibility_helper_extends_the_message_timeout(sqs, deps, make_consumer):
    """AC-16 / W-5: extend_visibility changes the timeout of the message being handled."""
    q = make_queues(sqs, "visibility", visibility_timeout=0)

    def extend_then_fail(m: Message, _d):
        m.extend_visibility(600)
        raise RuntimeError("still working, give up for now")

    consumer = make_consumer(sqs_client=sqs, queue_url=q.url, handlers={"t": extend_then_fail})
    q.send(event("t"))
    poll_and_wait(consumer)

    # Without the extension the queue's 0 s timeout would make it visible at once.
    assert q.receive_all() == []
    assert q.count() == 1


def test_ac16_control_without_extension_message_is_visible_again(sqs, deps, make_consumer):
    """AC-16 control: the same failing handler without the extension is redelivered at once."""
    q = make_queues(sqs, "novisibility", visibility_timeout=0)

    def fail(_m, _d):
        raise RuntimeError("x")

    consumer = make_consumer(sqs_client=sqs, queue_url=q.url, handlers={"t": fail})
    q.send(event("t"))
    poll_and_wait(consumer)
    assert len(q.receive_all()) == 1


@pytest.mark.parametrize(
    "event_type",
    ["listing.created", "bid.placed", "auction.closed", "document.added", "document.removed"],
)
def test_ac17_placeholder_handlers_log_and_delete(queues, make_consumer, caplog, event_type):
    """AC-17 / P-1: placeholders log the event and their message is deleted."""
    caplog.set_level(logging.INFO)
    consumer = make_consumer()
    queues.send(event(event_type, listing_id=LISTING_ID, event_id="e-1"))

    poll_and_wait(consumer)

    assert queues.count() == 0
    logged = [r for r in caplog.records if r.getMessage() == "event received; no handler work yet"]
    assert len(logged) == 1 and logged[0].event_type == event_type


def test_w1_at_most_five_messages_at_a_time(queues, make_consumer):
    """W-1: up to 5 handlers run at once; the loop takes no more until a slot frees."""
    release = threading.Event()
    running: list[int] = []
    peak = [0]
    lock = threading.Lock()

    def slow(_m, _d):
        with lock:
            running.append(1)
            peak[0] = max(peak[0], len(running))
        release.wait(10)
        with lock:
            running.pop()

    consumer = make_consumer(handlers={"t": slow})
    for _ in range(7):
        queues.send(event("t"))

    taken = 0
    for _ in range(5):
        taken += consumer.poll_once()
    assert taken == 5
    release.set()
    assert consumer.wait_idle(10)
    while taken < 7:
        taken += consumer.poll_once()
    assert consumer.wait_idle(10)
    assert peak[0] <= 5
    assert queues.count() == 0


def test_nf6a_every_handler_says_why_running_twice_is_harmless():
    """NF-6.a: each registered handler's docstring explains why a second run is harmless."""
    for event_type, handler in HANDLERS.items():
        doc = (handler.__doc__ or "").lower()
        assert "twice is harmless" in doc, event_type


def test_receive_failure_does_not_kill_the_loop(make_consumer, caplog):
    """W-3 / NF-7: an SQS error is logged and the loop keeps going."""

    class BrokenSqs:
        def receive_message(self, **_kw):
            raise ConnectionError("sqs down")

    consumer = make_consumer(sqs_client=BrokenSqs())
    assert consumer.poll_once() == 0
    assert any(r.getMessage() == "receive failed" for r in caplog.records)
    assert consumer.last_poll is None
