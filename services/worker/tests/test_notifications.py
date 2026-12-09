"""Spec 009b: email notifications through SNS and the registry sync (NB-1 to NB-5, N-8.b,
RS-1; AC-4 to AC-11, AC-16, AC-17). SNS and listing-service are fakes (NF-34)."""

from __future__ import annotations

import json
import logging
from typing import Any

import boto3
import httpx
import pytest
from botocore.exceptions import ClientError
from worker.email_topic import EmailTopic, filter_policy
from worker.handlers import HANDLERS, Deps, in_order
from worker.messages import Message
from worker.service_client import RejectedRequest, ServiceUnavailable
from worker_testkit import (
    LISTING_ID,
    NOW,
    REGION,
    FakeListing,
    FakeNotificationService,
    FakeSns,
    event,
    poll_and_wait,
    problem,
    schedules,
)

SELLER = "11111111-1111-4111-8111-111111111111"
BIDDER = "22222222-2222-4222-8222-222222222222"
WINNER = "33333333-3333-4333-8333-333333333333"
ASKER = "44444444-4444-4444-8444-444444444444"
QUESTION = "55555555-5555-4555-8555-555555555555"


@pytest.fixture
def service(fake_listing: FakeListing) -> FakeNotificationService:
    return fake_listing.notifications


def run(event_type: str, deps: Deps, **payload: Any) -> None:
    """Call the registered handlers the way the consumer does, without the queue."""
    message = Message(
        event_type=event_type,
        payload={"event_id": "ev-1", "request_id": "req-1", **payload},
        request_id="req-1",
        message_id="m-1",
        receive_count=1,
        _extend=lambda _seconds: None,
    )
    HANDLERS[event_type](message, deps)


def recipients(fake_sns) -> list[str]:
    return [p["MessageAttributes"]["user_id"]["StringValue"] for p in fake_sns.published()]


def created_kinds(service: FakeNotificationService) -> list[tuple[str, str]]:
    return [(user_id, kind) for (_event, user_id, kind) in service.records]


# ---------- user.created (AC-4) ----------


def test_ac4_user_created_subscribes_with_a_filter_on_the_user_id(deps, service, fake_sns):
    """AC-4 / NB-2 / NS-1: the user's email is subscribed with a filter policy naming
    their id. Handled twice: no error."""
    service.emails[SELLER] = "dana@example.com"
    run("user.created", deps, user_id=SELLER)
    run("user.created", deps, user_id=SELLER)
    subscribes = [kwargs for operation, kwargs in fake_sns.calls if operation == "subscribe"]
    assert len(subscribes) == 2
    for kwargs in subscribes:
        assert kwargs["Protocol"] == "email"
        assert kwargs["Endpoint"] == "dana@example.com"
        assert json.loads(kwargs["Attributes"]["FilterPolicy"]) == {"user_id": [SELLER]}


def test_ac4_unknown_user_is_dropped(deps, service, fake_sns):
    """NB-2: a user listing-service does not know is not subscribed, and the message ends."""
    run("user.created", deps, user_id=SELLER)
    assert fake_sns.calls == []


def test_ac4_subscribing_twice_with_real_sns_api_succeeds(aws):
    """AC-4 / NS-1, NS-2 against moto's SNS: the same address and filter subscribed twice
    gives no error, and the publish call with the user-id attribute is accepted."""
    sns = boto3.client("sns", region_name=REGION)
    topic_arn = sns.create_topic(Name="turbobid-notifications")["TopicArn"]
    topic = EmailTopic(sns, topic_arn, sleep=lambda _s: None)
    topic.subscribe(SELLER, "dana@example.com")
    topic.subscribe(SELLER, "dana@example.com")
    topic.publish(SELLER, "TurboBid: your listing is live", "body")
    (subscription,) = sns.list_subscriptions_by_topic(TopicArn=topic_arn)["Subscriptions"]
    attributes = sns.get_subscription_attributes(SubscriptionArn=subscription["SubscriptionArn"])
    assert attributes["Attributes"]["FilterPolicy"] == filter_policy(SELLER)


# ---------- who gets which kind (AC-5, AC-6, AC-11, NB-3) ----------


def test_ac5_outbid_goes_to_the_previous_bidder(deps, service, fake_sns):
    """AC-5: one `outbid` message whose user-id attribute is the previous bidder, with the
    new amount passed to listing-service."""
    run(
        "bid.placed",
        deps,
        listing_id=LISTING_ID,
        bidder_id=WINNER,
        amount=70000,
        previous_bidder_id=BIDDER,
    )
    assert recipients(fake_sns) == [BIDDER]
    (record,) = service.records.values()
    assert record["params"] == {"amount": 70000}
    assert created_kinds(service) == [(BIDDER, "outbid")]


def test_ac5_first_bid_publishes_nothing(deps, service, fake_sns):
    """A queued bid from before ME-1 can still have no seller or previous bidder."""
    run(
        "bid.placed",
        deps,
        listing_id=LISTING_ID,
        bidder_id=WINNER,
        amount=50000,
        previous_bidder_id=None,
    )
    assert fake_sns.calls == [] and service.records == {}


@pytest.mark.parametrize("previous", [None, BIDDER])
def test_035_ac2_every_new_bid_notifies_the_seller(
    deps: Deps, service: FakeNotificationService, fake_sns: FakeSns, previous: str | None
) -> None:
    for _ in range(2):
        run(
            "bid.placed",
            deps,
            listing_id=LISTING_ID,
            seller_id=SELLER,
            bidder_id=WINNER,
            amount=70000,
            previous_bidder_id=previous,
        )
    expected = [(BIDDER, "outbid")] if previous else []
    expected.append((SELLER, "bid_received"))
    assert created_kinds(service) == expected
    assert recipients(fake_sns) == [user_id for user_id, _ in expected]
    assert service.records[("ev-1", SELLER, "bid_received")]["params"] == {
        "amount": 70000,
        "bidder_id": WINNER,
    }


def test_035_ac3_a_failed_outbid_still_sends_the_seller_notice(
    deps: Deps, service: FakeNotificationService, fake_sns: FakeSns
) -> None:
    fake_sns.failures = 3
    with pytest.raises(ClientError):
        run(
            "bid.placed",
            deps,
            listing_id=LISTING_ID,
            seller_id=SELLER,
            bidder_id=WINNER,
            amount=70000,
            previous_bidder_id=BIDDER,
        )
    assert recipients(fake_sns) == [BIDDER, BIDDER, BIDDER, SELLER]
    assert service.records[("ev-1", BIDDER, "outbid")]["sent"] is False
    assert service.records[("ev-1", SELLER, "bid_received")]["sent"] is True


LISTING_CHANGE = {
    "documents_added": ["vehicle_licence"],
    "documents_removed": [],
    "badge_changes": [{"badge": "identity", "from": "yellow", "to": "green"}],
}


@pytest.mark.parametrize("bidders", [[], [BIDDER, WINNER]])
def test_035_ac11_listing_change_fans_out_to_all_bidders(
    deps: Deps,
    service: FakeNotificationService,
    fake_sns: FakeSns,
    bidders: list[str],
    caplog: pytest.LogCaptureFixture,
) -> None:
    service.bidders[LISTING_ID] = bidders
    with caplog.at_level(logging.INFO, logger="worker.notifications"):
        run("listing.changed", deps, listing_id=LISTING_ID, **LISTING_CHANGE)
    assert [request.url.path for request in service.calls("/bidders")] == [
        f"/internal/v1/listings/{LISTING_ID}/bidders"
    ]
    assert recipients(fake_sns) == bidders
    assert created_kinds(service) == [(bidder, "listing_changed") for bidder in bidders]
    assert SELLER not in recipients(fake_sns)
    assert all(record["params"] == LISTING_CHANGE for record in service.records.values())
    [fanout] = [r for r in caplog.records if r.message == "found bidders for listing change"]
    assert fanout.bidder_count == len(bidders)
    for record in (r for r in caplog.records if r.message == "notification sent"):
        assert (record.event_id, record.kind, record.listing_id) == (
            "ev-1",
            "listing_changed",
            LISTING_ID,
        )
        assert record.user_id in bidders
        assert not hasattr(record, "body")


def test_035_ac12_listing_change_retries_only_the_unsent_bidder(
    deps: Deps, service: FakeNotificationService, fake_sns: FakeSns, monkeypatch: pytest.MonkeyPatch
) -> None:
    service.bidders[LISTING_ID] = [BIDDER, WINNER, ASKER]
    original_publish = fake_sns.publish

    def fail_for_second_bidder(**kwargs: Any) -> dict[str, Any]:
        if kwargs["MessageAttributes"]["user_id"]["StringValue"] == WINNER:
            fake_sns.failures = 1
        return original_publish(**kwargs)

    with monkeypatch.context() as patch:
        patch.setattr(fake_sns, "publish", fail_for_second_bidder)
        with pytest.raises(ClientError):
            run("listing.changed", deps, listing_id=LISTING_ID, **LISTING_CHANGE)
    assert recipients(fake_sns) == [BIDDER, WINNER, WINNER, WINNER, ASKER]
    assert {user_id: record["sent"] for (_, user_id, _), record in service.records.items()} == {
        BIDDER: True,
        WINNER: False,
        ASKER: True,
    }

    fake_sns.calls.clear()
    run("listing.changed", deps, listing_id=LISTING_ID, **LISTING_CHANGE)
    assert recipients(fake_sns) == [WINNER]
    assert all(record["sent"] for record in service.records.values())


def test_ac6_sold_notifies_winner_and_seller(deps, service, fake_sns):
    """AC-6: `sold` publishes two messages, `auction_won` to the winner and `auction_sold`
    to the seller (listing-service puts the other party's email in each)."""
    run(
        "auction.closed",
        deps,
        listing_id=LISTING_ID,
        seller_id=SELLER,
        outcome="sold",
        winner_id=WINNER,
        final_price=65000,
    )
    assert recipients(fake_sns) == [WINNER, SELLER]
    assert created_kinds(service) == [(WINNER, "auction_won"), (SELLER, "auction_sold")]


@pytest.mark.parametrize("outcome", ["no_bids", "reserve_not_met"])
def test_ac6_unsold_notifies_the_seller_with_the_reason(deps, service, fake_sns, outcome):
    """AC-6: `no_bids` and `reserve_not_met` publish one message, to the seller, with the
    outcome passed to listing-service for the reason sentence."""
    run(
        "auction.closed",
        deps,
        listing_id=LISTING_ID,
        seller_id=SELLER,
        outcome=outcome,
        winner_id=None,
        final_price=None,
    )
    assert recipients(fake_sns) == [SELLER]
    (record,) = service.records.values()
    assert record["params"] == {"outcome": outcome}


def test_ac11_question_events_notify_seller_and_asker(deps, service, fake_sns):
    """AC-11: `question.forwarded` notifies the seller and `question.answered` the asker,
    each about the listing (listing-service writes the link)."""
    question = {
        "question_id": QUESTION,
        "listing_id": LISTING_ID,
        "seller_id": SELLER,
        "asker_id": ASKER,
    }
    run("question.forwarded", deps, **question)
    run("question.answered", deps, **{**question, "event_id": "ev-2"})
    assert recipients(fake_sns) == [SELLER, ASKER]
    assert created_kinds(service) == [(SELLER, "question_for_seller"), (ASKER, "question_answered")]
    forwarded, answered = service.records.values()
    assert forwarded["params"] == {"question_id": QUESTION}
    assert forwarded["listing_id"] == answered["listing_id"] == LISTING_ID


def test_spec033_qm4_a_question_removed_before_its_email_is_dropped(deps, service, fake_sns):
    """Spec 033 QM-4, NF-24: listing-service refuses the record of a removed question with
    404 question_not_found; the message ends without an email and without a retry."""
    service.removed_questions.add(QUESTION)
    question = {"question_id": QUESTION, "listing_id": LISTING_ID, "seller_id": SELLER}
    run("question.forwarded", deps, **question)
    assert fake_sns.calls == [] and service.records == {}


def test_nb3_check_failed_notifies_the_seller(deps, service, fake_sns):
    """NB-3: `listing.check_failed` sends `check_failed` to the seller."""
    run(
        "listing.check_failed",
        deps,
        listing_id=LISTING_ID,
        seller_id=SELLER,
        reason={"code": "licence_mismatch", "message": ""},
    )
    assert created_kinds(service) == [(SELLER, "check_failed")]
    assert recipients(fake_sns) == [SELLER]


def test_nb3_missing_recipient_is_an_invalid_payload(deps, fake_sns):
    """NF-7: a payload without its recipient raises, so the message ends in the DLQ."""
    with pytest.raises(ValueError, match="seller_id"):
        run("listing.check_failed", deps, listing_id=LISTING_ID)
    assert fake_sns.calls == []


# ---------- once (AC-7, AC-8, AC-16) ----------


def test_ac7_same_event_twice_publishes_once(deps, service, fake_sns):
    """AC-7 / N-8.b: the second run gets the record back as sent and stops."""
    for _ in range(2):
        run("listing.check_failed", deps, listing_id=LISTING_ID, seller_id=SELLER)
    assert len(fake_sns.published()) == 1
    (record,) = service.records.values()
    assert record["sent"] is True


def test_ac8_unsent_record_is_published_on_the_next_run(deps, service, fake_sns):
    """AC-8: a record that exists but was never sent (a crash before publish) is published
    and then marked sent."""
    service.records[("ev-1", SELLER, "check_failed")] = {
        "id": "n-crashed",
        "sent": False,
        "subject": "s",
        "body": "stored body",
        "params": {},
        "listing_id": LISTING_ID,
    }
    run("listing.check_failed", deps, listing_id=LISTING_ID, seller_id=SELLER)
    (published,) = fake_sns.published()
    assert published["Message"] == "stored body"
    assert service.records[("ev-1", SELLER, "check_failed")]["sent"] is True


def test_ac16_publish_uses_the_stored_localized_subject_and_body(deps, service, fake_sns):
    """AC-16 / I-9.e: SNS gets the stored subject and body as is, even when they are Hebrew;
    the subject is one line under 100 characters."""
    service.subject_text = "המודעה שלך לא עברה את הבדיקות"
    service.body_text = "המודעה שלך לא עברה את הבדיקות\n\nלמודעה: http://site/he/listings/1"
    run("listing.check_failed", deps, listing_id=LISTING_ID, seller_id=SELLER)
    (published,) = fake_sns.published()
    assert published["Subject"] == service.subject_text
    assert len(published["Subject"]) < 100
    assert "\n" not in published["Subject"]
    assert published["Message"] == service.body_text
    assert published["TopicArn"].endswith(":turbobid-notifications")


def test_nf30_send_is_logged_with_ids_and_never_the_body(deps, service, caplog):
    """NF-30: one line per send with event id, user id and kind; the body is not logged."""
    caplog.set_level(logging.INFO)
    service.body_text = "secret body text"
    run("listing.check_failed", deps, listing_id=LISTING_ID, seller_id=SELLER)
    (line,) = [r for r in caplog.records if r.getMessage() == "notification sent"]
    assert (line.event_id, line.user_id, line.kind) == ("ev-1", SELLER, "check_failed")
    assert all("secret body text" not in r.getMessage() for r in caplog.records)
    assert all("secret body text" not in str(r.__dict__) for r in caplog.records)


# ---------- SNS failing (AC-9) ----------


def test_ac9_sns_failing_three_times_raises_and_leaves_the_record_unsent(deps, service, fake_sns):
    """AC-9 / NB-5: three attempts, then the handler raises; the record stays unsent."""
    fake_sns.failures = 3
    with pytest.raises(ClientError):
        run("listing.check_failed", deps, listing_id=LISTING_ID, seller_id=SELLER)
    assert len(fake_sns.published()) == 3
    (record,) = service.records.values()
    assert record["sent"] is False


def test_nb5_sns_recovering_on_the_third_attempt_sends_once(deps, service, fake_sns):
    """NB-5: two failures are retried; the third attempt sends and the record is marked."""
    fake_sns.failures = 2
    run("listing.check_failed", deps, listing_id=LISTING_ID, seller_id=SELLER)
    assert len(fake_sns.published()) == 3
    assert next(iter(service.records.values()))["sent"] is True


def test_ac9_failed_message_stays_on_the_queue(queues, make_consumer, fake_sns):
    """AC-9 / W-3: the raising handler leaves the message to be redelivered."""
    fake_sns.failures = 3
    queues.send(
        event("listing.check_failed", event_id="ev-q", listing_id=LISTING_ID, seller_id=SELLER)
    )
    poll_and_wait(make_consumer())
    assert queues.count() == 1


def test_nb5_missing_topic_setting_raises():
    """NF-22: without NOTIFICATIONS_TOPIC_ARN a notification cannot go out, so it raises."""
    topic = EmailTopic(object(), None)
    with pytest.raises(Exception, match="NOTIFICATIONS_TOPIC_ARN"):
        topic.publish(SELLER, "s", "b")


# ---------- several handlers per event (AC-10, NB-1) ----------


def _live_message(**payload: Any) -> dict:
    return event(
        "listing.live",
        event_id="ev-live",
        listing_id=LISTING_ID,
        seller_id=SELLER,
        ends_at="2026-12-05T12:00:00+00:00",
        request_id="req-live",
        occurred_at=NOW.isoformat(),
        **payload,
    )


def test_ac10_listing_live_schedules_the_close_and_emails_the_seller(
    queues, scheduler_client, make_consumer, service, fake_sns
):
    """AC-10: `listing.live` still creates its close schedule (005) and now also sends
    `listing_live` to the seller."""
    queues.send(_live_message())
    poll_and_wait(make_consumer())
    assert len(schedules(scheduler_client)) == 1
    assert created_kinds(service) == [(SELLER, "listing_live")]
    assert recipients(fake_sns) == [SELLER]
    assert queues.count() == 0


def test_ac10_email_failure_still_leaves_the_schedule(
    queues, scheduler_client, make_consumer, fake_sns
):
    """AC-10 / NB-1: the email handler failing raises after the schedule handler ran, so the
    message is redelivered with the schedule already in place."""
    fake_sns.failures = 3
    queues.send(_live_message())
    poll_and_wait(make_consumer())
    assert len(schedules(scheduler_client)) == 1
    assert queues.count() == 1


def test_nb1_handlers_run_in_order_and_the_first_error_is_raised_after_all():
    """NB-1: a failure in one handler raises after the others have run."""
    ran: list[str] = []

    def first(_m, _d):
        """Twice is harmless."""
        ran.append("first")
        raise RuntimeError("first failed")

    def second(_m, _d):
        """Twice is harmless."""
        ran.append("second")

    with pytest.raises(RuntimeError, match="first failed"):
        in_order((first, second))(None, None)
    assert ran == ["first", "second"]


# ---------- registry.sync (AC-17, RS-1) ----------


@pytest.mark.parametrize(
    "response",
    [
        httpx.Response(202, json={"run_id": "r-1"}),
        problem(409, "load_in_progress"),
    ],
)
def test_ac17_registry_sync_calls_the_load_route_once_and_acks(
    queues, make_consumer, service, response
):
    """AC-17 / RS-1: one call with no body; `202` and `409 load_in_progress` ack the
    message."""
    service.registry_load = [response]
    queues.send(event("registry.sync", request_id="req-sync"))
    poll_and_wait(make_consumer())
    (call,) = service.calls("/registry/load")
    assert call.method == "POST" and call.content == b""
    assert queues.count() == 0


def test_ac17_registry_sync_500_retries(queues, make_consumer, service):
    """AC-17: a `500` is retried like any service call, then the message is redelivered."""
    service.registry_load = [problem(500, "internal_error")]
    queues.send(event("registry.sync"))
    poll_and_wait(make_consumer())
    assert len(service.calls("/registry/load")) == 3  # the call and its two retries (005)
    assert queues.count() == 1


def test_rs1_other_conflicts_are_rejections(deps, service):
    """RS-1: a 4xx other than `load_in_progress` is our own bug, raised as a rejection."""
    service.registry_load = [problem(409, "something_else")]
    with pytest.raises(RejectedRequest):
        run("registry.sync", deps)


def test_rs1_service_down_raises(deps, service):
    """RS-1: a 5xx after every retry raises, so the message is redelivered."""
    service.registry_load = [problem(503, "unavailable")]
    with pytest.raises(ServiceUnavailable):
        run("registry.sync", deps)
