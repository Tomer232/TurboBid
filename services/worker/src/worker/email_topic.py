"""The SNS topic that emails reach users through (spec 009 NS-1, NS-2, NB-5).

Every user's address is subscribed to the one topic with a filter policy on their user id,
and every message carries the recipient's user id as a message attribute, so SNS delivers
it to that user's subscription only.
"""

from __future__ import annotations

import json
import logging
import time
from collections.abc import Callable, Sequence
from typing import Any

from botocore.exceptions import BotoCoreError, ClientError
from tb_common.settings import SettingsError

log = logging.getLogger("worker.email_topic")

USER_ID_ATTRIBUTE = "user_id"


def filter_policy(user_id: str) -> str:
    """Match only messages whose `user_id` attribute is this user's id."""
    return json.dumps({USER_ID_ATTRIBUTE: [user_id]})


class EmailTopic:
    def __init__(
        self,
        sns_client: Any,
        topic_arn: str | None,
        *,
        retries: int = 2,
        backoff: Sequence[float] = (0.5, 1.0),
        sleep: Callable[[float], None] = time.sleep,
    ) -> None:
        self._sns = sns_client
        self._topic_arn = topic_arn
        self._retries = retries
        self._backoff = tuple(backoff) or (0.0,)
        self._sleep = sleep

    def subscribe(self, user_id: str, email: str) -> None:
        """NB-2: SNS returns the existing subscription for an address already subscribed
        with the same filter policy, so a second call succeeds."""
        self._call(
            "subscribe",
            TopicArn=self._topic(),
            Protocol="email",
            Endpoint=email,
            Attributes={"FilterPolicy": filter_policy(user_id)},
            ReturnSubscriptionArn=True,
        )

    def publish(self, user_id: str, subject: str, body: str) -> None:
        self._call(
            "publish",
            TopicArn=self._topic(),
            Subject=subject,
            Message=body,
            MessageAttributes={USER_ID_ATTRIBUTE: {"DataType": "String", "StringValue": user_id}},
        )

    def _topic(self) -> str:
        if not self._topic_arn:
            raise SettingsError("NOTIFICATIONS_TOPIC_ARN is not set")
        return self._topic_arn

    def _call(self, operation: str, **kwargs: Any) -> None:
        """NB-5: two retries, then raise so the message is redelivered."""
        attempts = 1 + self._retries
        for attempt in range(1, attempts + 1):
            try:
                getattr(self._sns, operation)(**kwargs)
                return
            except (BotoCoreError, ClientError) as exc:
                log.warning(
                    "sns call failed",
                    extra={
                        "operation": operation,
                        "attempt": attempt,
                        "attempts": attempts,
                        "error": type(exc).__name__,
                    },
                )
                if attempt == attempts:
                    raise
                self._sleep(self._backoff[min(attempt - 1, len(self._backoff) - 1)])
