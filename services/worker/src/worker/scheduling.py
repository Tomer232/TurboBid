"""Auction close timing (C-1 to C-3): a one-time EventBridge schedule at `ends_at` that
puts `auction.close` on the events queue, or the message straight away when `ends_at` has
already passed."""

from __future__ import annotations

import logging
import uuid
from datetime import datetime
from typing import Any

from botocore.exceptions import ClientError

from worker.messages import encode
from worker.timeutil import ceil_to_second

log = logging.getLogger("worker.scheduling")

AUCTION_CLOSE = "auction.close"
SCHEDULE_PREFIX = "auction-close-"


def schedule_name(listing_id: str, at: datetime) -> str:
    """`auction-close-<listing uuid>-<unix seconds>`: 61 characters, under the 64 limit.

    The time is part of the name, so a redelivered `listing.live` hits the same name
    (C-2: conflict counts as success) while a moved end (`409 not_due`) gets a new one.
    """
    return f"{SCHEDULE_PREFIX}{uuid.UUID(listing_id)}-{int(ceil_to_second(at).timestamp())}"


def at_expression(at: datetime) -> str:
    return f"at({ceil_to_second(at):%Y-%m-%dT%H:%M:%S})"


def close_message(listing_id: str, request_id: str | None) -> str:
    payload: dict[str, Any] = {"listing_id": listing_id}
    if request_id:
        payload["request_id"] = request_id
    return encode(AUCTION_CLOSE, payload)


class AuctionCloseScheduler:
    def __init__(
        self,
        *,
        scheduler_client: Any,
        sqs_client: Any,
        queue_url: str,
        queue_arn: str,
        group_name: str,
        role_arn: str,
    ) -> None:
        self._scheduler = scheduler_client
        self._sqs = sqs_client
        self._queue_url = queue_url
        self._queue_arn = queue_arn
        self._group = group_name
        self._role_arn = role_arn

    def schedule_close(self, listing_id: str, at: datetime, request_id: str | None) -> bool:
        """Create the one-time schedule. Returns False when it already existed (C-2)."""
        name = schedule_name(listing_id, at)
        try:
            self._scheduler.create_schedule(
                Name=name,
                GroupName=self._group,
                ScheduleExpression=at_expression(at),
                ScheduleExpressionTimezone="UTC",
                FlexibleTimeWindow={"Mode": "OFF"},
                ActionAfterCompletion="DELETE",
                Target={
                    "Arn": self._queue_arn,
                    "RoleArn": self._role_arn,
                    "Input": close_message(listing_id, request_id),
                },
            )
        except ClientError as exc:
            if exc.response.get("Error", {}).get("Code") == "ConflictException":
                log.info(
                    "schedule already exists",
                    extra={"listing_id": listing_id, "schedule": name},
                )
                return False
            raise
        log.info(
            "close scheduled",
            extra={"listing_id": listing_id, "schedule": name, "at": at.isoformat()},
        )
        return True

    def send_close_now(self, listing_id: str, request_id: str | None) -> None:
        self._sqs.send_message(
            QueueUrl=self._queue_url,
            MessageBody=close_message(listing_id, request_id),
            MessageAttributes={"event_type": {"DataType": "String", "StringValue": AUCTION_CLOSE}},
        )
        log.info("close sent now", extra={"listing_id": listing_id})
