"""Fixtures for worker tests (NF-34): SQS and EventBridge Scheduler are moto, listing-service
and agent-service are httpx MockTransports. No database, no network, no real AWS."""

from __future__ import annotations

from collections.abc import Callable, Iterator
from typing import Any

import boto3
import httpx
import pytest
from moto import mock_aws
from worker.agent_client import AgentClient
from worker.consumer import Consumer
from worker.email_topic import EmailTopic
from worker.handlers import HANDLERS, Deps
from worker.listing_client import ListingClient
from worker.scheduling import AuctionCloseScheduler
from worker.service_client import ServiceClient
from worker_testkit import (
    GROUP,
    NOW,
    REGION,
    ROLE_ARN,
    TOPIC_ARN,
    FakeAgent,
    FakeListing,
    FakeSns,
    Queues,
    make_queues,
)


@pytest.fixture(autouse=True)
def _aws_env(monkeypatch: pytest.MonkeyPatch) -> None:
    for name in ("AWS_PROFILE", "AWS_SESSION_TOKEN", "AWS_SECURITY_TOKEN"):
        monkeypatch.delenv(name, raising=False)
    monkeypatch.setenv("AWS_ACCESS_KEY_ID", "testing")
    monkeypatch.setenv("AWS_SECRET_ACCESS_KEY", "testing")
    monkeypatch.setenv("AWS_DEFAULT_REGION", REGION)


@pytest.fixture
def aws() -> Iterator[None]:
    with mock_aws():
        yield


@pytest.fixture
def sqs(aws) -> Any:
    return boto3.client("sqs", region_name=REGION)


@pytest.fixture
def queues(sqs) -> Queues:
    return make_queues(sqs, "events", visibility_timeout=30)


@pytest.fixture
def scheduler_client(aws) -> Any:
    client = boto3.client("scheduler", region_name=REGION)
    client.create_schedule_group(Name=GROUP)
    return client


@pytest.fixture
def fake_listing() -> FakeListing:
    return FakeListing()


@pytest.fixture
def listing_client(fake_listing: FakeListing) -> ListingClient:
    client = ServiceClient(
        "http://listing.test",
        transport=httpx.MockTransport(fake_listing),
        sleep=lambda _s: None,
    )
    return ListingClient(client)


@pytest.fixture
def fake_agent() -> FakeAgent:
    return FakeAgent()


@pytest.fixture
def agent_client(fake_agent: FakeAgent) -> AgentClient:
    """agent-service with only the model statistics route `listing.live` calls. The document
    check tests replace it with CheckServices (checks_testkit)."""
    client = ServiceClient(
        "http://agent.test",
        transport=httpx.MockTransport(fake_agent),
        sleep=lambda _s: None,
    )
    return AgentClient(client)


@pytest.fixture
def fake_sns() -> FakeSns:
    return FakeSns()


@pytest.fixture
def email_topic(fake_sns: FakeSns) -> EmailTopic:
    """NF-34: SNS is a fake that records calls; no AWS call is made."""
    return EmailTopic(fake_sns, TOPIC_ARN, sleep=lambda _s: None)


@pytest.fixture
def deps(listing_client, agent_client, scheduler_client, queues, email_topic) -> Deps:
    return Deps(
        listing=listing_client,
        agent=agent_client,
        email=email_topic,
        scheduler=AuctionCloseScheduler(
            scheduler_client=scheduler_client,
            sqs_client=queues.sqs,
            queue_url=queues.url,
            queue_arn=queues.arn,
            group_name=GROUP,
            role_arn=ROLE_ARN,
        ),
        clock=lambda: NOW,
    )


@pytest.fixture
def make_consumer(queues, deps) -> Iterator[Callable[..., Consumer]]:
    made: list[Consumer] = []

    def _make(**kwargs: Any) -> Consumer:
        kwargs.setdefault("sqs_client", queues.sqs)
        kwargs.setdefault("queue_url", queues.url)
        kwargs.setdefault("handlers", HANDLERS)
        kwargs.setdefault("deps", deps)
        kwargs.setdefault("wait_seconds", 0)
        kwargs.setdefault("error_backoff_seconds", 0.01)
        consumer = Consumer(**kwargs)
        made.append(consumer)
        return consumer

    yield _make
    for consumer in made:
        consumer.stop()
        consumer.drain(5)
