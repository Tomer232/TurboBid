"""The outbox relay: RL-1 to RL-7, NF-7, NF-30 (spec 003 AC-11 to AC-15, AC-21)."""

from __future__ import annotations

import io
import json
import logging
import threading
import time
import uuid
from datetime import UTC, datetime, timedelta
from pathlib import Path
from typing import Any

import pytest
from botocore.exceptions import ClientError
from listing import relay as relay_module
from listing.db import make_sessionmaker
from listing.models import Outbox
from listing.relay import OutboxRelay
from listing_testkit import create_listing, sign_up
from sqlalchemy import Engine, select, text
from sqlalchemy.exc import SQLAlchemyError
from tb_common.logs import make_handler
from tb_common.settings import SettingsError

REPO = Path(__file__).resolve().parents[3]


def _add_rows(engine: Engine, count: int, event_type: str = "bid.placed") -> list[Outbox]:
    """`count` unsent rows, one second apart, oldest first."""
    start = datetime.now(UTC) - timedelta(seconds=count)
    rows = []
    with make_sessionmaker(engine).begin() as db:
        for i in range(count):
            event_id = uuid.uuid4()
            row = Outbox(
                id=event_id,
                event_type=event_type,
                payload={"event_id": str(event_id), "n": i, "request_id": f"req-{i}"},
                created_at=start + timedelta(seconds=i),
            )
            db.add(row)
            rows.append(row)
    return rows


def _relay(engine: Engine, sqs: Any, queue_url: str, **kwargs: Any) -> OutboxRelay:
    return OutboxRelay(make_sessionmaker(engine), sqs, queue_url, **kwargs)


def _receive_all(aws) -> list[dict]:
    messages = []
    while True:
        batch = aws.sqs.receive_message(
            QueueUrl=aws.queue_url,
            MaxNumberOfMessages=10,
            MessageAttributeNames=["All"],
            WaitTimeSeconds=0,
        ).get("Messages", [])
        if not batch:
            return messages
        messages.extend(batch)


def _unsent(db) -> list[Outbox]:
    db.expire_all()
    return list(db.scalars(select(Outbox).where(Outbox.sent_at.is_(None))))


class FlakySqs:
    """Passes sends to the real client, except: every send fails while `failing` is set,
    and every send after the first `fail_after` fails."""

    def __init__(self, real: Any, *, delay: float = 0.0, fail_after: int | None = None) -> None:
        self.real = real
        self.delay = delay
        self.fail_after = fail_after
        self.failing = False
        self.sent = 0
        self.failures = 0

    def send_message(self, **kwargs: Any) -> dict:
        time.sleep(self.delay)
        if self.failing or (self.fail_after is not None and self.sent >= self.fail_after):
            self.failures += 1
            raise ClientError(
                {"Error": {"Code": "ServiceUnavailable", "Message": "down (test)"}}, "SendMessage"
            )
        self.sent += 1
        return self.real.send_message(**kwargs)


def test_ac11_three_rows_become_three_messages_in_order(engine, aws, db):
    """AC-11 / RL-1 / RL-2: three unsent rows become three SQS messages in creation order,
    each with body {event_type, payload} and the event_type attribute; all get sent_at."""
    rows = _add_rows(engine, 3)
    result = _relay(engine, aws.sqs, aws.queue_url).relay_once()
    assert result.sent == 3
    assert not result.failed
    messages = _receive_all(aws)
    assert [json.loads(m["Body"]) for m in messages] == [
        {"event_type": "bid.placed", "payload": row.payload} for row in rows
    ]
    for message in messages:
        assert message["MessageAttributes"]["event_type"] == {
            "DataType": "String",
            "StringValue": "bid.placed",
        }
    assert _unsent(db) == []
    assert all(row.sent_at is not None for row in db.scalars(select(Outbox)))


def test_ac12_sqs_failure_keeps_rows_and_the_loop_survives(engine, aws, db, monkeypatch):
    """AC-12 / RL-4 / NF-7: with SQS failing, rows stay unsent and the loop keeps going;
    when SQS recovers, the rows are sent."""
    monkeypatch.setattr(relay_module, "FIRST_BACKOFF_SECONDS", 0.01)
    monkeypatch.setattr(relay_module, "MAX_BACKOFF_SECONDS", 0.05)
    monkeypatch.setattr(relay_module, "POLL_INTERVAL_SECONDS", 0.01)
    _add_rows(engine, 3)
    sqs = FlakySqs(aws.sqs)
    sqs.failing = True
    stop = threading.Event()
    loop = threading.Thread(target=_relay(engine, sqs, aws.queue_url).run, args=(stop,))
    loop.start()
    try:
        _wait_for(lambda: sqs.failures >= 3)
        assert loop.is_alive()
        assert len(_unsent(db)) == 3
        assert _receive_all(aws) == []
        sqs.failing = False
        _wait_for(lambda: _unsent(db) == [])
    finally:
        stop.set()
        loop.join(timeout=5)
    assert not loop.is_alive()
    assert len(_receive_all(aws)) == 3


def test_rl4_rows_sent_before_a_failure_are_marked(engine, aws, db):
    """RL-4: a failure mid-pass stops the pass; rows SQS already accepted are marked."""
    _add_rows(engine, 3)
    sqs = FlakySqs(aws.sqs, fail_after=2)
    result = _relay(engine, sqs, aws.queue_url).relay_once()
    assert result.sent == 2
    assert result.failed
    unsent = _unsent(db)
    assert [row.payload["n"] for row in unsent] == [2]


def test_ac13_two_relays_at_once_send_each_row_once(engine, aws):
    """AC-13 / RL-3: two relay passes running at the same time over ten rows send ten
    messages, not twenty."""
    rows = _add_rows(engine, 10)
    slow = FlakySqs(aws.sqs, delay=0.05)
    relays = [_relay(engine, slow, aws.queue_url, batch_size=4) for _ in range(2)]
    barrier = threading.Barrier(2)

    def drain(relay: OutboxRelay) -> None:
        barrier.wait()
        while relay.relay_once().sent:
            pass

    threads = [threading.Thread(target=drain, args=(relay,)) for relay in relays]
    for thread in threads:
        thread.start()
    for thread in threads:
        thread.join(timeout=30)
    event_ids = [json.loads(m["Body"])["payload"]["event_id"] for m in _receive_all(aws)]
    assert len(event_ids) == 10
    assert sorted(event_ids) == sorted(str(row.id) for row in rows)


def test_ac14_send_then_failed_mark_is_sent_again(engine, aws, db):
    """AC-14 / RL-5: a row whose send succeeded but whose mark-sent failed is sent again
    on the next pass. Delivery is at least once; consumers are idempotent (NF-6)."""
    (row,) = _add_rows(engine, 1)
    relay = _relay(engine, aws.sqs, aws.queue_url)
    with engine.begin() as conn:
        conn.execute(
            text(
                "CREATE FUNCTION listing.fail_outbox_mark() RETURNS trigger LANGUAGE plpgsql AS "
                "$$ BEGIN RAISE EXCEPTION 'mark failed (test)'; END $$"
            )
        )
        conn.execute(
            text(
                "CREATE TRIGGER fail_outbox_mark BEFORE UPDATE ON listing.outbox "
                "FOR EACH ROW EXECUTE FUNCTION listing.fail_outbox_mark()"
            )
        )
    try:
        with pytest.raises(SQLAlchemyError):
            relay.relay_once()
    finally:
        with engine.begin() as conn:
            conn.execute(text("DROP TRIGGER fail_outbox_mark ON listing.outbox"))
            conn.execute(text("DROP FUNCTION listing.fail_outbox_mark()"))
    assert [r.id for r in _unsent(db)] == [row.id]
    assert relay.relay_once().sent == 1
    assert _unsent(db) == []
    event_ids = [json.loads(m["Body"])["payload"]["event_id"] for m in _receive_all(aws)]
    assert event_ids == [str(row.id), str(row.id)]


def test_ac21_relays_the_listing_created_row_from_submit_unchanged(client, add_vehicle, aws, db):
    """AC-21 / RL-7: the relay sends the listing.created row written by the 001 submit
    route, unchanged, with no code specific to that event type."""
    add_vehicle()
    sign_up(client)
    listing = create_listing(client)
    assert client.post(f"/api/v1/listings/{listing['id']}/submit").status_code == 202
    (row,) = db.scalars(select(Outbox).where(Outbox.event_type == "listing.created")).all()
    relay = _relay(client.app.state.engine, aws.sqs, aws.queue_url)
    assert relay.relay_once().sent == 2  # sign-up's user.created (spec 009 NA-1), then submit's
    (message,) = [
        m for m in _receive_all(aws) if json.loads(m["Body"])["event_type"] == "listing.created"
    ]
    assert json.loads(message["Body"]) == {"event_type": "listing.created", "payload": row.payload}
    assert message["MessageAttributes"]["event_type"]["StringValue"] == "listing.created"


@pytest.mark.nodb
def test_rl7_relay_has_no_per_type_code():
    """RL-7: the relay names no event type; every row is sent the same way."""
    source = Path(relay_module.__file__).read_text(encoding="utf-8")
    for event_type in (
        "listing.created",
        "listing.live",
        "bid.placed",
        "auction.closed",
        "document.added",
        "document.removed",
    ):
        assert event_type not in source


def test_rl6_warns_about_rows_unsent_for_over_60_seconds(engine, aws, caplog):
    """RL-6: a warning when any unsent row is older than 60 seconds, none otherwise."""
    _add_rows(engine, 1)
    relay = _relay(engine, aws.sqs, aws.queue_url)
    with caplog.at_level(logging.WARNING, logger="listing.relay"):
        relay.warn_if_stale()
    assert not caplog.records
    later = datetime.now(UTC) + timedelta(seconds=90)
    stale = _relay(engine, aws.sqs, aws.queue_url, clock=lambda: later)
    with caplog.at_level(logging.WARNING, logger="listing.relay"):
        stale.warn_if_stale()
    assert [r.message for r in caplog.records] == ["unsent events older than 60 seconds"]


def test_nf30_relay_logs_carry_the_events_request_id(engine, aws):
    """NF-30: relay log lines carry the request_id stored in the event payload."""
    _add_rows(engine, 2)
    stream = io.StringIO()
    handler = make_handler("listing", stream)
    logger = logging.getLogger("listing.relay")
    logger.addHandler(handler)
    old_level = logger.level
    logger.setLevel(logging.INFO)
    try:
        _relay(engine, aws.sqs, aws.queue_url).relay_once()
    finally:
        logger.removeHandler(handler)
        logger.setLevel(old_level)
    lines = [json.loads(line) for line in stream.getvalue().splitlines()]
    sent = [line for line in lines if line["message"] == "event sent"]
    assert [line["request_id"] for line in sent] == ["req-0", "req-1"]


@pytest.mark.nodb
def test_nf22_relay_refuses_to_start_without_queue_url(monkeypatch):
    """NF-22: the queue URL comes from settings; the relay does not start without it."""
    monkeypatch.setenv("SESSION_SECRET", "s" * 40)
    monkeypatch.setenv("AWS_REGION", "us-east-1")
    monkeypatch.delenv("EVENTS_QUEUE_URL", raising=False)
    with pytest.raises(SettingsError, match="EVENTS_QUEUE_URL"):
        relay_module.main()


@pytest.mark.nodb
def test_ac15_repo_documents_the_api_and_relay_commands():
    """AC-15: the repo documents one command that starts the API and one that starts the
    relay."""
    readme = (REPO / "README.md").read_text(encoding="utf-8")
    makefile = (REPO / "Makefile").read_text(encoding="utf-8")
    assert "make run " in readme
    assert "make run-relay" in readme
    assert "uvicorn listing.main:app" in makefile
    assert "python -m listing.relay" in makefile


def _wait_for(condition, timeout: float = 10.0) -> None:
    deadline = time.monotonic() + timeout
    while not condition():
        if time.monotonic() > deadline:
            raise AssertionError("condition not met in time")
        time.sleep(0.01)
