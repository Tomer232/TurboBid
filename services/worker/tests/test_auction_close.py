"""`auction.close` handler and outgoing calls: C-4, W-6, B-9, B-10. AC-8 to AC-13."""

from __future__ import annotations

import json
import logging
from datetime import timedelta

import httpx
import pytest
from worker.scheduling import schedule_name
from worker_testkit import LISTING_ID, NOW, event, ok_closed, poll_and_wait, problem, schedules

CLOSE_PATH = f"/internal/v1/listings/{LISTING_ID}/close"


def _close(request_id: str = "req-close") -> dict:
    return event("auction.close", listing_id=LISTING_ID, request_id=request_id)


def test_ac8_close_200_one_call_and_message_deleted(queues, fake_listing, make_consumer):
    """AC-8 / C-4: 200 means done: one close call, message deleted."""
    queues.send(_close())
    poll_and_wait(make_consumer())

    calls = fake_listing.calls("/close")
    assert len(calls) == 1
    assert calls[0].method == "POST"
    assert calls[0].url.path == CLOSE_PATH
    assert queues.count() == 0


def test_ac9_not_due_reschedules_at_returned_ends_at(
    queues, fake_listing, scheduler_client, make_consumer
):
    """AC-9 / C-4: 409 not_due: a schedule at the returned ends_at, message deleted."""
    new_end = NOW + timedelta(minutes=7)
    fake_listing.close = [problem(409, "not_due", ends_at=new_end.isoformat())]
    queues.send(_close())

    poll_and_wait(make_consumer())

    (schedule,) = schedules(scheduler_client)
    assert schedule["Name"] == schedule_name(LISTING_ID, new_end)
    assert schedule["ScheduleExpression"] == "at(2026-12-02T12:07:00)"
    assert json.loads(schedule["Target"]["Input"])["payload"]["listing_id"] == LISTING_ID
    assert queues.count() == 0


def test_ac9_not_due_with_end_already_past_retries_shortly(
    queues, fake_listing, scheduler_client, make_consumer
):
    """C-4: listing-service says not due but the worker's clock says past (skew): the new
    schedule is a little in the future, never in the past."""
    fake_listing.close = [problem(409, "not_due", ends_at=(NOW - timedelta(seconds=1)).isoformat())]
    queues.send(_close())
    poll_and_wait(make_consumer())
    (schedule,) = schedules(scheduler_client)
    assert schedule["ScheduleExpression"] == "at(2026-12-02T12:00:15)"


@pytest.mark.parametrize(
    "response",
    [problem(404, "listing_not_found"), problem(409, "invalid_transition")],
    ids=["404_listing_not_found", "409_invalid_transition"],
)
def test_ac10_not_found_or_invalid_transition_warns_and_deletes(
    queues, fake_listing, make_consumer, caplog, response
):
    """AC-10 / C-4: warning logged, message deleted, no retry."""
    fake_listing.close = [response]
    queues.send(_close())

    poll_and_wait(make_consumer())

    assert len(fake_listing.calls("/close")) == 1
    assert queues.count() == 0
    warnings = [r for r in caplog.records if r.levelno == logging.WARNING]
    assert any(r.getMessage() == "auction close not possible; dropping" for r in warnings)


def test_ac11_503_every_time_three_calls_then_raise_and_message_stays(
    queues, fake_listing, make_consumer, caplog
):
    """AC-11 / W-6: one call plus two retries, then the handler raises; message stays."""
    fake_listing.close = [problem(503, "unhealthy")]
    queues.send(_close())

    poll_and_wait(make_consumer())

    assert len(fake_listing.calls("/close")) == 3
    assert queues.count() == 1
    finished = [r for r in caplog.records if r.getMessage() == "message finished"]
    assert finished[-1].outcome == "error"
    assert finished[-1].error == "ServiceUnavailable"


def test_ac11_timeouts_are_retried_too(queues, fake_listing, make_consumer):
    """W-6: a timeout counts like a 5xx; success on the third attempt is success."""
    attempts: list[int] = []

    def flaky(request: httpx.Request) -> httpx.Response:
        attempts.append(1)
        if len(attempts) < 3:
            raise httpx.ReadTimeout("slow", request=request)
        return ok_closed()

    fake_listing.close = flaky
    queues.send(_close())
    poll_and_wait(make_consumer())
    assert len(attempts) == 3
    assert queues.count() == 0


def test_ac12_close_delivered_twice_with_200_both_times(
    queues, fake_listing, make_consumer, caplog
):
    """AC-12 / B-10: a duplicate auction.close ends with no error (close is idempotent)."""
    consumer = make_consumer()
    queues.send(_close())
    queues.send(_close())
    while queues.count():
        poll_and_wait(consumer)

    assert len(fake_listing.calls("/close")) == 2
    assert not [r for r in caplog.records if r.levelno >= logging.ERROR]


def test_ac13_outgoing_calls_carry_payload_request_id(queues, fake_listing, make_consumer):
    """AC-13 / W-6, NF-30: X-Request-Id on the close call is the payload's request_id."""
    queues.send(_close(request_id="req-from-payload-13"))
    poll_and_wait(make_consumer())
    (call,) = fake_listing.calls("/close")
    assert call.headers["X-Request-Id"] == "req-from-payload-13"


def test_ac13_retries_carry_the_same_request_id(queues, fake_listing, make_consumer):
    """AC-13: every retry of one call carries the same request id."""
    fake_listing.close = [problem(503, "unhealthy"), ok_closed()]
    queues.send(_close(request_id="req-retry"))
    poll_and_wait(make_consumer())
    ids = {c.headers["X-Request-Id"] for c in fake_listing.calls("/close")}
    assert ids == {"req-retry"}


def test_close_without_request_id_gets_a_fresh_one(queues, fake_listing, make_consumer):
    """W-6: a message from the scheduler may lack request_id; the call still carries one."""
    queues.send(event("auction.close", listing_id=LISTING_ID))
    poll_and_wait(make_consumer())
    (call,) = fake_listing.calls("/close")
    assert len(call.headers["X-Request-Id"]) >= 16


def test_unexpected_response_is_raised_not_dropped(queues, fake_listing, make_consumer):
    """NF-7: a response outside the interface (here an unknown-route 404) keeps the message."""
    fake_listing.close = [problem(404, "not_found")]
    queues.send(_close())
    poll_and_wait(make_consumer())
    assert queues.count() == 1
