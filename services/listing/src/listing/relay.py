"""The outbox relay (ADR 001, RL-1 to RL-7): `python -m listing.relay`.

Sends unsent `listing.outbox` rows to the events queue, oldest first, and marks each one
sent only after SQS accepted it. It knows nothing about event types: every row is sent
the same way. A crash between "accepted" and "marked" sends that row again on the next
pass; delivery is at least once and consumers are idempotent (NF-6).
"""

from __future__ import annotations

import json
import logging
import signal
import threading
from collections.abc import Callable
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta
from typing import Any

from botocore.exceptions import BotoCoreError, ClientError
from sqlalchemy import func, select
from sqlalchemy.exc import SQLAlchemyError
from sqlalchemy.orm import Session, sessionmaker
from tb_common.logs import configure_logging
from tb_common.request_id import accept_or_create, reset_request_id, set_request_id

from listing import SERVICE_NAME
from listing.db import make_engine, make_sessionmaker
from listing.file_store import aws_client
from listing.models import Outbox
from listing.settings import Settings, required

log = logging.getLogger("listing.relay")

BATCH_SIZE = 10
POLL_INTERVAL_SECONDS = 1.0
FIRST_BACKOFF_SECONDS = 1.0
MAX_BACKOFF_SECONDS = 30.0
STALE_AFTER = timedelta(seconds=60)


@dataclass(frozen=True)
class PassResult:
    sent: int
    failed: bool


def message_body(row: Outbox) -> str:
    """RL-2: the body every consumer parses, `{event_type, payload}`."""
    return json.dumps({"event_type": row.event_type, "payload": row.payload})


class OutboxRelay:
    def __init__(
        self,
        sessions: sessionmaker[Session],
        sqs_client: Any,
        queue_url: str,
        *,
        batch_size: int = BATCH_SIZE,
        clock: Callable[[], datetime] = lambda: datetime.now(UTC),
    ) -> None:
        self._sessions = sessions
        self._sqs = sqs_client
        self._queue_url = queue_url
        self._batch_size = batch_size
        self._clock = clock

    def relay_once(self) -> PassResult:
        """One pass over at most `batch_size` unsent rows, in one transaction.

        The rows stay locked until the commit, and a second relay skips locked rows, so
        two relays never send the same row in the same pass (RL-3). A failed send stops
        the pass; the rows sent before it are still marked (RL-4).
        """
        sent = 0
        with self._sessions.begin() as db:
            rows = db.scalars(
                select(Outbox)
                .where(Outbox.sent_at.is_(None))
                .order_by(Outbox.created_at, Outbox.id)
                .limit(self._batch_size)
                .with_for_update(skip_locked=True)
            ).all()
            for row in rows:
                if not self._send(row):
                    return PassResult(sent=sent, failed=True)
                row.sent_at = self._clock()
                sent += 1
        return PassResult(sent=sent, failed=False)

    def _send(self, row: Outbox) -> bool:
        # NF-30: the log lines about this event carry the request id stored with it.
        token = set_request_id(accept_or_create(row.payload.get("request_id")))
        try:
            self._sqs.send_message(
                QueueUrl=self._queue_url,
                MessageBody=message_body(row),
                MessageAttributes={
                    "event_type": {"DataType": "String", "StringValue": row.event_type}
                },
            )
        except (BotoCoreError, ClientError):
            log.warning(
                "send failed; the event stays unsent",
                exc_info=True,
                extra={"event_id": str(row.id), "event_type": row.event_type},
            )
            return False
        else:
            log.info("event sent", extra={"event_id": str(row.id), "event_type": row.event_type})
            return True
        finally:
            reset_request_id(token)

    def warn_if_stale(self) -> None:
        """RL-6: an unsent row older than 60 seconds means events are stuck."""
        with self._sessions() as db:
            oldest = db.scalar(select(func.min(Outbox.created_at)).where(Outbox.sent_at.is_(None)))
        if oldest is not None and self._clock() - oldest > STALE_AFTER:
            log.warning(
                "unsent events older than 60 seconds",
                extra={"oldest_unsent_at": oldest.isoformat()},
            )

    def run(self, stop: threading.Event) -> None:
        """Pass after pass until `stop` is set. A failing pass never ends the loop; the
        next one waits longer, up to MAX_BACKOFF_SECONDS (RL-4)."""
        log.info("relay started", extra={"batch_size": self._batch_size})
        backoff = FIRST_BACKOFF_SECONDS
        while not stop.is_set():
            try:
                result = self.relay_once()
                self.warn_if_stale()
            except SQLAlchemyError:
                log.warning("database unavailable; retrying", exc_info=True)
                result = PassResult(sent=0, failed=True)
            if result.failed:
                stop.wait(backoff)
                backoff = min(backoff * 2, MAX_BACKOFF_SECONDS)
                continue
            backoff = FIRST_BACKOFF_SECONDS
            # After a full batch more rows may be waiting, so the next pass starts at once.
            if result.sent < self._batch_size:
                stop.wait(POLL_INTERVAL_SECONDS)
        log.info("relay stopped")


def main() -> None:
    # The relay signs no session, but shares listing-service's settings and env file.
    settings = Settings.from_env()
    queue_url = required(settings.events_queue_url, "EVENTS_QUEUE_URL")
    sqs = aws_client("sqs", settings)
    configure_logging(SERVICE_NAME, settings.log_level)
    engine = make_engine(settings.database_url)
    relay = OutboxRelay(make_sessionmaker(engine), sqs, queue_url)
    stop = threading.Event()
    for signum in (signal.SIGTERM, signal.SIGINT):
        signal.signal(signum, lambda _signum, _frame: stop.set())
    try:
        relay.run(stop)
    finally:
        engine.dispose()


if __name__ == "__main__":
    main()
