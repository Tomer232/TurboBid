"""Keep a message hidden while a long handler works on it (W-5, spec 006c O-9).

The queue hides a received message for 120 s (spec 011). A document check can take longer
(a read may take 90 s and is retried), so a background thread pushes the message's
visibility timeout forward while the handler runs. When the handler stops, so do the
extensions: a message whose handler crashed becomes visible again within one timeout.
"""

from __future__ import annotations

import logging
import threading
from collections.abc import Iterator
from contextlib import contextmanager

from botocore.exceptions import BotoCoreError, ClientError

from worker.messages import Message

log = logging.getLogger("worker.visibility")

EXTEND_EVERY_SECONDS = 60.0
# Hidden for this long from each extension: always at least one full interval ahead.
EXTEND_TO_SECONDS = 180


@contextmanager
def keep_visible(message: Message, every_seconds: float = EXTEND_EVERY_SECONDS) -> Iterator[None]:
    """Extend the message's visibility to EXTEND_TO_SECONDS every `every_seconds` while the
    block runs."""
    stopped = threading.Event()

    def extend_until_stopped() -> None:
        while not stopped.wait(every_seconds):
            try:
                message.extend_visibility(EXTEND_TO_SECONDS)
            except (BotoCoreError, ClientError):
                # A missed extension must not stop the handler; the next one may succeed.
                log.warning(
                    "could not extend message visibility",
                    extra={"message_id": message.message_id},
                )

    thread = threading.Thread(target=extend_until_stopped, name="keep-visible", daemon=True)
    thread.start()
    try:
        yield
    finally:
        stopped.set()
        thread.join()
