"""The poll loop (W-1 to W-8).

One thread long-polls the queue and hands each message to a pool of at most
`max_in_flight` handler threads. A message is deleted only after its handler returns;
anything else (handler raised, unknown type, unparseable body) leaves it on the queue so
SQS redelivers it and, after 3 receives, moves it to the dead-letter queue (NF-7).
"""

from __future__ import annotations

import logging
import threading
import time
from collections.abc import Callable, Mapping
from concurrent.futures import FIRST_COMPLETED, Future, ThreadPoolExecutor, wait
from typing import Any

from tb_common.request_id import reset_request_id, set_request_id

from worker.handlers import Deps, Handler
from worker.messages import BadMessage, Message, parse_body, request_id_of

log = logging.getLogger("worker.consumer")


class Consumer:
    def __init__(
        self,
        *,
        sqs_client: Any,
        queue_url: str,
        handlers: Mapping[str, Handler],
        deps: Deps,
        max_in_flight: int = 5,
        wait_seconds: int = 10,
        shutdown_grace_seconds: float = 30,
        error_backoff_seconds: float = 5,
        monotonic: Callable[[], float] = time.monotonic,
    ) -> None:
        self._sqs = sqs_client
        self._queue_url = queue_url
        self._handlers = handlers
        self._deps = deps
        self._max_in_flight = max_in_flight
        self._wait_seconds = wait_seconds
        self._grace = shutdown_grace_seconds
        self._error_backoff = error_backoff_seconds
        self._monotonic = monotonic
        self._stop = threading.Event()
        self._executor = ThreadPoolExecutor(max_in_flight, thread_name_prefix="handler")
        self._in_flight: set[Future[None]] = set()
        self._lock = threading.Lock()
        self.last_poll: float | None = None

    # ---------- lifecycle ----------

    def stop(self) -> None:
        """Stop taking new messages (W-7). Safe to call from a signal handler."""
        self._stop.set()

    @property
    def stopping(self) -> bool:
        return self._stop.is_set()

    def run(self) -> bool:
        """Poll until stop(), then let running handlers finish. Returns True when every
        handler finished within the grace period."""
        log.info("consumer started", extra={"max_in_flight": self._max_in_flight})
        while not self._stop.is_set():
            self.poll_once()
        return self.drain(self._grace)

    def wait_idle(self, timeout: float | None = None) -> bool:
        """Wait until no handler is running. Returns False on timeout."""
        with self._lock:
            pending = set(self._in_flight)
        _, not_done = wait(pending, timeout=timeout)
        return not not_done

    def drain(self, timeout: float | None) -> bool:
        """Wait for running handlers, up to `timeout` seconds (W-7)."""
        if not self.wait_idle(timeout):
            log.error(
                "handlers still running after the grace period; their messages stay queued",
                extra={"running": len(self._in_flight)},
            )
            self._executor.shutdown(wait=False, cancel_futures=True)
            return False
        self._executor.shutdown(wait=True)
        log.info("consumer stopped")
        return True

    def healthy(self, max_age_seconds: float = 60) -> bool:
        """W-8: the poll loop ran within the last `max_age_seconds`."""
        last = self.last_poll
        return last is not None and self._monotonic() - last <= max_age_seconds

    # ---------- polling ----------

    def _free_slots(self) -> int:
        with self._lock:
            return self._max_in_flight - len(self._in_flight)

    def poll_once(self) -> int:
        """One pass of the loop. Returns the number of messages handed to handlers."""
        free = self._free_slots()
        if free <= 0:
            # All slots busy: wait for one to free up. The loop is alive, so health holds.
            with self._lock:
                pending = set(self._in_flight)
            wait(pending, timeout=1, return_when=FIRST_COMPLETED)
            self.last_poll = self._monotonic()
            return 0
        try:
            response = self._sqs.receive_message(
                QueueUrl=self._queue_url,
                MaxNumberOfMessages=min(free, 10),
                WaitTimeSeconds=self._wait_seconds,
                MessageSystemAttributeNames=["ApproximateReceiveCount"],
                MessageAttributeNames=["All"],
            )
        except Exception:
            log.exception("receive failed")
            self._stop.wait(self._error_backoff)
            return 0
        self.last_poll = self._monotonic()
        raw_messages = response.get("Messages", [])
        if self._stop.is_set():
            # Received during shutdown: hand them straight back instead of handling them.
            for raw in raw_messages:
                self._release(raw)
            return 0
        for raw in raw_messages:
            future = self._executor.submit(self.handle, raw)
            with self._lock:
                self._in_flight.add(future)
            future.add_done_callback(self._done)
        return len(raw_messages)

    def _done(self, future: Future[None]) -> None:
        with self._lock:
            self._in_flight.discard(future)

    def _release(self, raw: dict[str, Any]) -> None:
        try:
            self._sqs.change_message_visibility(
                QueueUrl=self._queue_url,
                ReceiptHandle=raw["ReceiptHandle"],
                VisibilityTimeout=0,
            )
        except Exception:  # noqa: BLE001 - it becomes visible again after its timeout anyway
            log.warning("could not release message", extra={"message_id": raw.get("MessageId")})

    # ---------- one message ----------

    def handle(self, raw: dict[str, Any]) -> None:
        """Parse, dispatch, delete on success (W-3, W-4). Never raises."""
        started = self._monotonic()
        message_id = raw.get("MessageId")
        receive_count = int(raw.get("Attributes", {}).get("ApproximateReceiveCount", 1) or 1)
        try:
            event_type, payload = parse_body(raw.get("Body", ""))
        except BadMessage as exc:
            event_type, payload, parse_error = None, None, str(exc)
        else:
            parse_error = None
        request_id = request_id_of(payload)
        token = set_request_id(request_id)
        base = {
            "event_type": event_type,
            "request_id": request_id,
            "message_id": message_id,
            "receive_count": receive_count,
        }
        try:
            log.info("message received", extra=base)
            if parse_error is not None or event_type is None or payload is None:
                self._finish(base, started, "bad_body", logging.ERROR, error=parse_error)
                return
            handler = self._handlers.get(event_type)
            if handler is None:
                self._finish(base, started, "unknown_event_type", logging.ERROR)
                return
            message = Message(
                event_type=event_type,
                payload=payload,
                request_id=request_id,
                message_id=message_id or "",
                receive_count=receive_count,
                _extend=lambda seconds: self._sqs.change_message_visibility(
                    QueueUrl=self._queue_url,
                    ReceiptHandle=raw["ReceiptHandle"],
                    VisibilityTimeout=seconds,
                ),
            )
            try:
                handler(message, self._deps)
            except Exception as exc:  # noqa: BLE001 - any handler failure leaves the message queued
                self._finish(
                    base, started, "error", logging.ERROR, error=type(exc).__name__, exc_info=True
                )
                return
            try:
                self._sqs.delete_message(
                    QueueUrl=self._queue_url, ReceiptHandle=raw["ReceiptHandle"]
                )
            except Exception as exc:  # noqa: BLE001 - redelivery is safe: handlers are idempotent
                self._finish(
                    base, started, "delete_failed", logging.ERROR, error=type(exc).__name__
                )
                return
            self._finish(base, started, "ok", logging.INFO)
        finally:
            reset_request_id(token)

    def _finish(
        self,
        base: dict[str, Any],
        started: float,
        outcome: str,
        level: int,
        *,
        error: str | None = None,
        exc_info: bool = False,
    ) -> None:
        """NF-30: one line when a message finishes, with outcome and duration."""
        extra = {
            **base,
            "outcome": outcome,
            "duration_ms": round((self._monotonic() - started) * 1000, 1),
        }
        if error:
            extra["error"] = error
        log.log(level, "message finished", extra=extra, exc_info=exc_info)
