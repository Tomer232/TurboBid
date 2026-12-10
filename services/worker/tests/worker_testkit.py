"""Helpers for worker tests (NF-34): moto for SQS and EventBridge Scheduler, an httpx
MockTransport standing in for listing-service."""

from __future__ import annotations

import json
from collections.abc import Callable
from dataclasses import dataclass, field
from datetime import UTC, datetime
from typing import Any

import httpx
from botocore.exceptions import ClientError
from worker.consumer import Consumer

REGION = "eu-west-1"
GROUP = "turbobid"
ROLE_ARN = "arn:aws:iam::123456789012:role/turbobid-scheduler"
NOW = datetime(2026, 12, 2, 12, 0, 0, tzinfo=UTC)
LISTING_ID = "3f1c9a1e-8a2b-4c3d-9e4f-5a6b7c8d9e0f"
OTHER_ID = "7d2e4f60-1b3c-4d5e-8f90-a1b2c3d4e5f6"


@dataclass
class Queues:
    sqs: Any
    url: str
    arn: str
    dlq_url: str

    def send(self, body: str | dict[str, Any], url: str | None = None) -> str:
        text = body if isinstance(body, str) else json.dumps(body)
        return self.sqs.send_message(QueueUrl=url or self.url, MessageBody=text)["MessageId"]

    def count(self, url: str | None = None) -> int:
        """Messages in the queue, visible or in flight."""
        attrs = self.sqs.get_queue_attributes(
            QueueUrl=url or self.url,
            AttributeNames=["ApproximateNumberOfMessages", "ApproximateNumberOfMessagesNotVisible"],
        )["Attributes"]
        return int(attrs["ApproximateNumberOfMessages"]) + int(
            attrs["ApproximateNumberOfMessagesNotVisible"]
        )

    def receive_all(self, url: str | None = None) -> list[dict[str, Any]]:
        return self.sqs.receive_message(
            QueueUrl=url or self.url,
            MaxNumberOfMessages=10,
            WaitTimeSeconds=0,
            MessageAttributeNames=["All"],
        ).get("Messages", [])


def make_queues(sqs: Any, name: str, visibility_timeout: int) -> Queues:
    """A queue whose redrive policy moves a message to `<name>-dlq` after 3 receives."""
    dlq_url = sqs.create_queue(QueueName=f"{name}-dlq")["QueueUrl"]
    dlq_arn = sqs.get_queue_attributes(QueueUrl=dlq_url, AttributeNames=["QueueArn"])["Attributes"][
        "QueueArn"
    ]
    url = sqs.create_queue(
        QueueName=name,
        Attributes={
            "VisibilityTimeout": str(visibility_timeout),
            "RedrivePolicy": json.dumps({"deadLetterTargetArn": dlq_arn, "maxReceiveCount": "3"}),
        },
    )["QueueUrl"]
    arn = sqs.get_queue_attributes(QueueUrl=url, AttributeNames=["QueueArn"])["Attributes"][
        "QueueArn"
    ]
    return Queues(sqs=sqs, url=url, arn=arn, dlq_url=dlq_url)


def schedules(scheduler_client: Any) -> list[dict[str, Any]]:
    names = [s["Name"] for s in scheduler_client.list_schedules(GroupName=GROUP)["Schedules"]]
    return [scheduler_client.get_schedule(GroupName=GROUP, Name=n) for n in names]


def event(event_type: str, **payload: Any) -> dict[str, Any]:
    return {"event_type": event_type, "payload": payload}


def poll_and_wait(consumer: Consumer) -> int:
    """One poll, then wait for the handlers it started."""
    taken = consumer.poll_once()
    assert consumer.wait_idle(10)
    return taken


# ---------- listing-service fake ----------

Responder = Callable[[httpx.Request], httpx.Response]


def problem(status: int, code: str, **extra: Any) -> httpx.Response:
    body = {"type": f"urn:turbobid:problem:{code}", "title": "x", "status": status, "code": code}
    body.update(extra)
    return httpx.Response(status, json=body, headers={"content-type": "application/problem+json"})


def ok_closed() -> httpx.Response:
    return httpx.Response(200, json={"id": LISTING_ID, "status": "closed", "outcome": "sold"})


MODEL_KEY = {"make_code": "0123", "model_code": "0456", "year": 2019}


def live_listing(model_key: dict[str, Any] | None = MODEL_KEY) -> httpx.Response:
    """`GET /internal/v1/listings/{id}` with spec 016a's `model_key`."""
    return httpx.Response(
        200,
        json={"id": LISTING_ID, "status": "live", "plate": "12345678", "model_key": model_key},
    )


def model_stats_stored() -> httpx.Response:
    return httpx.Response(200, json={"stored": True, "embedded": True})


@dataclass
class FakeAgent:
    """agent-service's `PUT /internal/v1/chunks/model-stats` (spec 016 MS-3) and the close
    step's `DELETE /internal/v1/listings/{id}/document-text` (spec 043 RT-2); every other
    route is unknown, as the auction and notification tests never call it."""

    model_stats: Responder = field(default=lambda _request: model_stats_stored())
    listing_text: Responder = field(default=lambda _request: httpx.Response(204))
    requests: list[httpx.Request] = field(default_factory=list)

    def __call__(self, request: httpx.Request) -> httpx.Response:
        self.requests.append(request)
        if request.method == "PUT" and request.url.path == "/internal/v1/chunks/model-stats":
            return self.model_stats(request)
        if request.method == "DELETE" and request.url.path.endswith("/document-text"):
            return self.listing_text(request)
        return problem(404, "not_found")


@dataclass
class FakeListing:
    """listing-service's close, due, stuck-checking and transition routes. Each answers from
    a list of responses (the last one repeats) or from a callable. Every other route goes to
    `notifications`."""

    close: list[httpx.Response] | Responder = field(default_factory=lambda: [ok_closed()])
    due: list[httpx.Response] | Responder = field(
        default_factory=lambda: [httpx.Response(200, json={"listing_ids": []})]
    )
    stuck: list[httpx.Response] | Responder = field(
        default_factory=lambda: [httpx.Response(200, json={"listing_ids": []})]
    )
    transition: list[httpx.Response] | Responder = field(
        default_factory=lambda: [httpx.Response(200, json={"id": LISTING_ID})]
    )
    listing: list[httpx.Response] | Responder = field(default_factory=lambda: [live_listing()])
    notifications: FakeNotificationService = field(
        default_factory=lambda: FakeNotificationService()
    )
    requests: list[httpx.Request] = field(default_factory=list)

    def __call__(self, request: httpx.Request) -> httpx.Response:
        self.requests.append(request)
        path = request.url.path
        if request.method == "POST" and path.endswith("/close"):
            route = self.close
            seen = len(self.calls("/close"))
        elif request.method == "GET" and path == "/internal/v1/listings/due":
            route = self.due
            seen = len(self.calls("/due"))
        elif request.method == "GET" and path == "/internal/v1/listings/stuck-checking":
            route = self.stuck
            seen = len(self.calls("/stuck-checking"))
        elif request.method == "POST" and path.endswith("/transitions"):
            route = self.transition
            seen = len(self.calls("/transitions"))
        elif request.method == "GET" and path == f"/internal/v1/listings/{LISTING_ID}":
            route = self.listing
            seen = len(self.calls(f"/listings/{LISTING_ID}"))
        else:
            return self.notifications(request)
        if callable(route):
            return route(request)
        return route[min(seen - 1, len(route) - 1)]

    def calls(self, suffix: str) -> list[httpx.Request]:
        return [r for r in self.requests if r.url.path.endswith(suffix)]


# ---------- spec 009b: SNS and listing-service's notification routes ----------

TOPIC_ARN = "arn:aws:sns:eu-west-1:123456789012:turbobid-notifications"


@dataclass
class FakeSns:
    """The two SNS calls the worker makes. `failures` makes the next calls raise."""

    failures: int = 0
    calls: list[tuple[str, dict[str, Any]]] = field(default_factory=list)

    def _record(self, operation: str, kwargs: dict[str, Any]) -> dict[str, Any]:
        self.calls.append((operation, kwargs))
        if self.failures > 0:
            self.failures -= 1
            raise ClientError({"Error": {"Code": "InternalError", "Message": "down"}}, operation)
        return {}

    def subscribe(self, **kwargs: Any) -> dict[str, Any]:
        return self._record("subscribe", kwargs)

    def publish(self, **kwargs: Any) -> dict[str, Any]:
        return self._record("publish", kwargs)

    def published(self) -> list[dict[str, Any]]:
        return [kwargs for operation, kwargs in self.calls if operation == "publish"]


@dataclass
class FakeNotificationService:
    """listing-service's spec 009a routes and the registry load route. Records are unique
    on (event_id, user_id, kind), as N-8.a requires."""

    emails: dict[str, str] = field(default_factory=dict)
    bidders: dict[str, list[str]] = field(default_factory=dict)
    records: dict[tuple[str, str, str], dict[str, Any]] = field(default_factory=dict)
    subject_text: str = "Your listing is live"
    body_text: str = "Your listing is live\n\nSee it: http://site/en/listings/1"
    registry_load: list[httpx.Response] = field(
        default_factory=lambda: [httpx.Response(202, json={"run_id": OTHER_ID})]
    )
    requests: list[httpx.Request] = field(default_factory=list)
    # Spec 033: questions removed before their notification was written.
    removed_questions: set[str] = field(default_factory=set)

    def __call__(self, request: httpx.Request) -> httpx.Response:
        self.requests.append(request)
        path = request.url.path
        if request.method == "GET" and path.startswith("/internal/v1/users/"):
            email = self.emails.get(path.rsplit("/", 1)[-1])
            if email is None:
                return problem(404, "user_not_found")
            return httpx.Response(200, json={"email": email})
        if request.method == "GET" and path.endswith("/bidders"):
            listing_id = path.split("/")[-2]
            return httpx.Response(200, json={"user_ids": self.bidders.get(listing_id, [])})
        if request.method == "POST" and path == "/internal/v1/notifications":
            return self._create(json.loads(request.content))
        if request.method == "PUT" and path.endswith("/sent"):
            return self._mark_sent(path.split("/")[-2])
        if request.method == "POST" and path == "/internal/v1/registry/load":
            seen = len(self.calls("/registry/load"))
            return self.registry_load[min(seen - 1, len(self.registry_load) - 1)]
        return problem(404, "not_found")

    def _create(self, body: dict[str, Any]) -> httpx.Response:
        key = (body["event_id"], body["user_id"], body["kind"])
        if body["params"].get("question_id") in self.removed_questions:
            return problem(404, "question_not_found")
        if key in self.records:
            return httpx.Response(200, json=self.records[key])
        self.records[key] = {
            "id": f"n-{len(self.records) + 1}",
            "sent": False,
            "subject": self.subject_text,
            "body": self.body_text,
            "params": body["params"],
            "listing_id": body["listing_id"],
        }
        return httpx.Response(201, json=self.records[key])

    def _mark_sent(self, notification_id: str) -> httpx.Response:
        for record in self.records.values():
            if record["id"] == notification_id:
                record["sent"] = True
                return httpx.Response(200, json=record)
        return problem(404, "notification_not_found")

    def calls(self, suffix: str) -> list[httpx.Request]:
        return [r for r in self.requests if r.url.path.endswith(suffix)]
