"""`listing.live` handlers: C-1 to C-3 (spec 005 AC-5 to AC-7); the model statistics chunk
(spec 016 MS-3, AC-5)."""

from __future__ import annotations

import json
import logging
from datetime import timedelta

import pytest
from worker.handlers import handle_listing_live
from worker.listing_client import UnexpectedResponse, _model_key
from worker.scheduling import schedule_name
from worker_testkit import (
    GROUP,
    LISTING_ID,
    MODEL_KEY,
    NOW,
    ROLE_ARN,
    event,
    live_listing,
    poll_and_wait,
    problem,
    schedules,
)


def _live(ends_at: str, request_id: str = "req-live") -> dict:
    return event(
        "listing.live",
        event_id="ev-1",
        listing_id=LISTING_ID,
        seller_id="11111111-1111-4111-8111-111111111111",
        ends_at=ends_at,
        request_id=request_id,
        occurred_at=NOW.isoformat(),
    )


def test_ac5_future_ends_at_creates_one_schedule_targeting_the_queue(
    queues, scheduler_client, make_consumer
):
    """AC-5 / C-1: one schedule at ends_at, target the events queue, auction.close message."""
    ends_at = NOW + timedelta(days=3, seconds=0.25)
    queues.send(_live(ends_at.isoformat()))

    poll_and_wait(make_consumer())

    assert queues.count() == 0  # handled and deleted
    (schedule,) = schedules(scheduler_client)
    assert schedule["Name"] == schedule_name(LISTING_ID, ends_at)
    assert schedule["GroupName"] == GROUP
    # Rounded up to the whole second so it never fires before ends_at.
    assert schedule["ScheduleExpression"] == "at(2026-12-05T12:00:01)"
    assert schedule["ScheduleExpressionTimezone"] == "UTC"
    assert schedule["ActionAfterCompletion"] == "DELETE"
    target = schedule["Target"]
    assert target["Arn"] == queues.arn
    assert target["RoleArn"] == ROLE_ARN
    body = json.loads(target["Input"])
    assert body == {
        "event_type": "auction.close",
        "payload": {"listing_id": LISTING_ID, "request_id": "req-live"},
    }


def test_ac6_same_listing_live_twice_leaves_one_schedule(queues, scheduler_client, make_consumer):
    """AC-6 / C-2: a redelivered listing.live leaves one schedule and raises no error."""
    ends_at = (NOW + timedelta(days=1)).isoformat()
    consumer = make_consumer()
    queues.send(_live(ends_at))
    poll_and_wait(consumer)
    queues.send(_live(ends_at))
    poll_and_wait(consumer)

    assert len(schedules(scheduler_client)) == 1
    assert queues.count() == 0  # both deleted: the second counted as success


@pytest.mark.parametrize("offset", [timedelta(minutes=-5), timedelta(0)])
def test_ac7_past_ends_at_sends_close_now_and_creates_no_schedule(
    queues, scheduler_client, make_consumer, offset
):
    """AC-7 / C-3: ends_at already passed: auction.close goes on the queue, no schedule."""
    queues.send(_live((NOW + offset).isoformat()))

    poll_and_wait(make_consumer(handlers={"listing.live": handle_listing_live}))

    assert schedules(scheduler_client) == []
    (msg,) = queues.receive_all()
    assert json.loads(msg["Body"]) == {
        "event_type": "auction.close",
        "payload": {"listing_id": LISTING_ID, "request_id": "req-live"},
    }
    assert msg["MessageAttributes"]["event_type"]["StringValue"] == "auction.close"


def test_listing_live_without_ends_at_is_kept_for_the_dlq(queues, scheduler_client, make_consumer):
    """NF-7: a payload missing ends_at raises, so the message is not deleted."""
    queues.send(event("listing.live", listing_id=LISTING_ID))
    poll_and_wait(make_consumer())
    assert queues.count() == 1
    assert schedules(scheduler_client) == []


# ---------- spec 016: the model statistics chunk (MS-3) ----------


def _model_stats_puts(fake_agent) -> list[dict]:
    return [
        json.loads(r.content)
        for r in fake_agent.requests
        if r.method == "PUT" and r.url.path == "/internal/v1/chunks/model-stats"
    ]


def test_016_ac5_listing_live_stores_the_model_stats_chunk_for_its_key(
    queues, make_consumer, fake_agent
):
    """016 AC-5 / MS-3: `listing.live` calls PUT chunks/model-stats with the key listing-service
    gives for the listing, after the close is scheduled; the message is deleted."""
    queues.send(_live((NOW + timedelta(days=1)).isoformat()))
    poll_and_wait(make_consumer())
    assert _model_stats_puts(fake_agent) == [MODEL_KEY]
    assert queues.count() == 0


def test_016_ms3_null_model_key_stores_nothing_and_logs(
    queues, make_consumer, fake_listing, fake_agent, caplog
):
    """MS-3: a listing whose model is not known has no chunk to store; that is logged and the
    message is done."""
    caplog.set_level(logging.INFO)
    fake_listing.listing = [live_listing(model_key=None)]
    queues.send(_live((NOW + timedelta(days=1)).isoformat()))
    poll_and_wait(make_consumer())
    assert _model_stats_puts(fake_agent) == []
    assert queues.count() == 0
    assert [
        r.listing_id
        for r in caplog.records
        if r.getMessage() == "listing has no model key; no statistics chunk"
    ] == [LISTING_ID]


def test_016_ac5_failing_model_stats_raises_after_the_other_handlers_and_moves_nothing(
    queues, scheduler_client, make_consumer, fake_listing, fake_agent
):
    """016 AC-5 / MS-3: agent-service failing leaves the message to be retried, after the
    close was scheduled; no listing transition is made."""
    fake_agent.model_stats = lambda _request: problem(503, "registry_unavailable")
    queues.send(_live((NOW + timedelta(days=1)).isoformat()))
    poll_and_wait(make_consumer())
    assert len(_model_stats_puts(fake_agent)) == 3  # 1 + 2 retries (W-6)
    assert len(schedules(scheduler_client)) == 1
    assert fake_listing.calls("/transitions") == []
    assert queues.count() == 1


@pytest.mark.parametrize(
    "data",
    [{"make_code": "0123"}, {"make_code": "0123", "model_code": "0456", "year": "2019"}, "x"],
    ids=["missing_fields", "year_as_text", "not_an_object"],
)
def test_016_ms3_malformed_model_key_raises(data):
    """016a interface: `model_key` is `{make_code, model_code, year}` or null."""
    with pytest.raises(UnexpectedResponse):
        _model_key(data)
