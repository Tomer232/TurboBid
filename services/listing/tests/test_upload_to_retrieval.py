"""Spec 050 package 6: a document goes from upload to buyer retrieval through the worker.

listing-service, its outbox relay, the worker's consumer and handlers, and agent-service run
together over HTTP on local Postgres, with moto for S3 and SQS and a fake Bedrock. Every test
ends by checking that each document a buyer is shown has evidence the search can use.
"""

from __future__ import annotations

import json
import uuid
from collections.abc import Callable, Iterator
from datetime import timedelta
from typing import Any
from unittest.mock import Mock

import httpx
import pytest
from agent.models import Chunk, ChunkKind, DocumentText
from agent_testkit import (
    FakeBedrockRuntime,
    extracted,
    field,
    text_pdf,
    throttling_error,
)
from document_flow_testkit import migrated_agent_database, running_agent, through_http
from fastapi.testclient import TestClient
from listing.models import Outbox
from listing.relay import OutboxRelay
from listing_testkit import FakeClock, add_document, create_listing, make_live, sign_up
from sqlalchemy import func, select
from sqlalchemy.orm import Session
from worker.agent_client import AgentClient, AiUnavailable
from worker.consumer import Consumer
from worker.handlers import HANDLERS, Deps
from worker.listing_client import ListingClient
from worker.service_client import ServiceUnavailable

SEARCH_PATH = "/internal/v1/retrieval/search"
PAGE = (
    "Test inspection report. Plate: 1234567. Odometer: 93000 km. "
    "Clutch inspected. Gearbox oil changed. A stale note. Timing belt replaced."
)
PDF = text_pdf([PAGE])
# The transcriber's reply: the page as printed, which only the transcript chunks hold in full.
TRANSCRIPT = {"pages": [{"page": 1, "text": PAGE}], "private_terms": []}


def inspection(note: str) -> dict[str, Any]:
    """The document model's reply for the test inspection report, with one service note."""
    return extracted(
        "inspection_report",
        [field("odometer", 93000, "Odometer: 93000 km"), field("note.1", note, note)],
        issue_date="2026-03-01",
        issuer="Test garage",
    )


class Pipeline:
    """The seller's listing-service, the outbox relay, the worker and agent-service."""

    def __init__(
        self, client: TestClient, agent: TestClient, aws: Any, answers: list[dict[str, Any]]
    ) -> None:
        self.client = client
        self.agent = agent
        self.aws = aws
        self.answers = answers
        self.listing_client = ListingClient(through_http(client))
        self.agent_client = AgentClient(through_http(agent))
        self.relay = OutboxRelay(client.app.state.sessionmaker, aws.sqs, aws.queue_url)
        deps = Deps(
            listing=self.listing_client,
            scheduler=Mock(),
            agent=self.agent_client,
            email=Mock(),
        )
        self.consumer = Consumer(
            sqs_client=aws.sqs, queue_url=aws.queue_url, handlers=HANDLERS, deps=deps
        )

    def deliver(self, event_type: str) -> dict[str, Any]:
        """Relay the outbox and take the one queued message of `event_type`, as SQS hands it
        to the worker. Messages of other types are left alone."""
        self.relay.relay_once()
        matching = []
        while batch := self.aws.sqs.receive_message(
            QueueUrl=self.aws.queue_url, MaxNumberOfMessages=10, VisibilityTimeout=600
        ).get("Messages"):
            matching += [m for m in batch if json.loads(m["Body"])["event_type"] == event_type]
        [message] = matching
        return message

    def handle(self, message: dict[str, Any]) -> None:
        """The worker's real dispatch: parse, run the handlers, delete on success."""
        self.consumer.handle(message)

    def buyer_revisions(self, listing_id: str, buyer: TestClient) -> dict[str, str | None]:
        """The accepted revision per document that a buyer's question sends to the agent."""
        question = f"Question {uuid.uuid4().hex[:8]} about the clutch?"
        asked = buyer.post(f"/api/v1/listings/{listing_id}/questions", json={"text": question})
        assert asked.status_code == 201, asked.text
        return self.answers[-1]["listing"]["document_revisions"]

    def search(self, listing_id: str, query: str, revisions: dict[str, str | None]) -> list[str]:
        body = {
            "listing_id": listing_id,
            "query": query,
            "mode": "fulltext",
            "document_revisions": revisions,
        }
        response = self.agent.post(SEARCH_PATH, json=body)
        assert response.status_code == 200, response.text
        return [hit["text"] for hit in response.json()["results"]]

    def chunks(self, document_id: str) -> list[tuple[ChunkKind, int | None, str | None]]:
        with Session(self.agent.app.state.engine) as agent_db:
            rows = agent_db.execute(
                select(Chunk.kind, Chunk.document_check_attempt, Chunk.document_revision).where(
                    Chunk.document_id == uuid.UUID(document_id)
                )
            ).all()
        return [
            (kind, attempt, str(revision) if revision else None) for kind, attempt, revision in rows
        ]

    def assert_buyer_evidence_usable(self, listing_id: str, buyer: TestClient) -> None:
        """Every document shown to buyers has fact chunks of exactly its accepted revision,
        and nothing else of the listing's documents is searchable."""
        shown = {d["id"] for d in buyer.get(f"/api/v1/listings/{listing_id}").json()["documents"]}
        revisions = self.buyer_revisions(listing_id, buyer)
        assert set(revisions) == shown
        for document_id, revision in revisions.items():
            facts = [c for c in self.chunks(document_id) if c[0] == ChunkKind.document]
            assert facts, f"document {document_id} is shown but has no searchable evidence"
            assert {chunk_revision for _, _, chunk_revision in facts} == {revision}


@pytest.fixture(scope="module")
def agent_database() -> str:
    return migrated_agent_database()


@pytest.fixture
def agent(agent_database: str, aws: Any) -> Iterator[tuple[TestClient, FakeBedrockRuntime]]:
    with running_agent(agent_database, aws.s3) as running:
        yield running


@pytest.fixture
def pipeline(
    client: TestClient,
    agent: tuple[TestClient, FakeBedrockRuntime],
    aws: Any,
    monkeypatch: pytest.MonkeyPatch,
) -> Pipeline:
    answers: list[dict[str, Any]] = []

    def capture_answer(request: httpx.Request) -> httpx.Response:
        answers.append(json.loads(request.content))
        return httpx.Response(200, json={"outcome": "not_provided", "sentences": []})

    monkeypatch.setattr(
        client.app.state.agent_client,
        "_client",
        httpx.Client(base_url="http://agent.test", transport=httpx.MockTransport(capture_answer)),
    )
    return Pipeline(client, agent[0], aws, answers)


@pytest.fixture
def buyer(make_client: Callable[[], TestClient]) -> TestClient:
    buyer = make_client()
    sign_up(buyer, email="buyer@example.com")
    return buyer


@pytest.fixture
def live_listing(client: TestClient, add_vehicle: Callable[..., Any]) -> str:
    add_vehicle()
    sign_up(client)
    return make_live(client, mileage=95000)["id"]


def upload_and_read(
    pipeline: Pipeline, model: FakeBedrockRuntime, listing_id: str, note: str
) -> tuple[str, dict[str, Any]]:
    """Upload the inspection report to a live listing and let the worker check it."""
    upload = add_document(pipeline.client, listing_id, PDF, "inspection.pdf")
    assert upload.status_code == 201, upload.text
    model.replies = [inspection(note)]
    added = pipeline.deliver("document.added")
    pipeline.handle(added)
    return upload.json()["id"], added


def seller_document(client: TestClient, listing_id: str) -> dict[str, Any]:
    [document] = client.get(f"/api/v1/listings/{listing_id}").json()["documents"]
    return document


def recheck(pipeline: Pipeline, listing_id: str, document_id: str) -> dict[str, Any]:
    path = f"/api/v1/listings/{listing_id}/documents/{document_id}/recheck"
    assert pipeline.client.post(path).status_code == 202
    return pipeline.deliver("document.recheck")


def outbox_count(client: TestClient, event_type: str) -> int:
    with client.app.state.sessionmaker() as db:
        return db.scalar(select(func.count()).where(Outbox.event_type == event_type))


def test_upload_is_read_indexed_transcribed_and_retrievable_once(
    pipeline: Pipeline, agent, buyer: TestClient, live_listing: str
) -> None:
    """Upload, completed processing and indexing: the reading's facts and the transcript are
    searchable under the revision buyers are given, and redelivery repeats nothing."""
    _, model = agent
    document_id, added = upload_and_read(pipeline, model, live_listing, "Clutch inspected.")
    assert (seller_document(pipeline.client, live_listing)["check_status"]) == "done"
    revision = pipeline.buyer_revisions(live_listing, buyer)[document_id]
    assert revision is not None
    assert pipeline.search(live_listing, "clutch", {document_id: revision})

    model.replies = [TRANSCRIPT]
    transcription = pipeline.deliver("document.transcription_requested")
    pipeline.handle(transcription)
    hits = pipeline.search(live_listing, "belt", {document_id: revision})
    assert any("Timing belt replaced" in hit for hit in hits)
    stored = sorted(pipeline.chunks(document_id))

    # Redelivered messages: the check reports its outcome without reading again, and the
    # transcription replaces its own chunks, re-embedding nothing.
    model_calls, embeddings = len(model.message_calls), len(model.calls)
    pipeline.handle(added)
    assert len(model.message_calls) == model_calls
    model.replies = [TRANSCRIPT]
    pipeline.handle(transcription)
    assert len(model.calls) == embeddings
    assert sorted(pipeline.chunks(document_id))[0][1:] == stored[0][1:]
    assert len(pipeline.chunks(document_id)) == len(stored)
    assert outbox_count(pipeline.client, "document.transcription_requested") == 1
    assert pipeline.buyer_revisions(live_listing, buyer) == {document_id: revision}
    pipeline.assert_buyer_evidence_usable(live_listing, buyer)


def test_index_failure_keeps_the_previous_evidence_and_a_retry_replaces_it(
    pipeline: Pipeline, agent, buyer: TestClient, live_listing: str
) -> None:
    """Index failure and retry: embeddings failing during a recheck leave the accepted
    revision in place for buyers; the seller's retry publishes and prunes."""
    _, model = agent
    document_id, _ = upload_and_read(pipeline, model, live_listing, "Clutch inspected.")
    first = pipeline.buyer_revisions(live_listing, buyer)[document_id]

    failing = recheck(pipeline, live_listing, document_id)
    model.replies = [inspection("Gearbox oil changed.")]
    model.fail_always = throttling_error()
    pipeline.handle(failing)
    document = seller_document(pipeline.client, live_listing)
    assert (document["status"], document["check_status"]) == ("read", "failed")
    assert pipeline.buyer_revisions(live_listing, buyer) == {document_id: first}
    assert pipeline.search(live_listing, "clutch", {document_id: first})
    assert {attempt for _, attempt, _ in pipeline.chunks(document_id)} == {1}
    pipeline.assert_buyer_evidence_usable(live_listing, buyer)

    model.fail_always = None
    retry = recheck(pipeline, live_listing, document_id)
    model.replies = [inspection("Gearbox oil changed.")]
    pipeline.handle(retry)
    replaced = pipeline.buyer_revisions(live_listing, buyer)[document_id]
    assert replaced not in (None, first)
    assert pipeline.search(live_listing, "gearbox", {document_id: replaced})
    assert pipeline.search(live_listing, "clutch", {document_id: first}) == []
    assert {attempt for _, attempt, _ in pipeline.chunks(document_id)} == {3}
    pipeline.assert_buyer_evidence_usable(live_listing, buyer)


def test_a_lost_publish_response_is_not_read_again(
    pipeline: Pipeline, agent, buyer: TestClient, live_listing: str, monkeypatch
) -> None:
    """Idempotency: listing-service published, but the worker never saw the answer. The
    redelivery finds the published revision and only finishes the pruning."""
    _, model = agent
    publish = pipeline.listing_client.complete_document_check

    def publish_then_lose_the_response(*args: Any, **kwargs: Any) -> Any:
        publish(*args, **kwargs)
        raise ServiceUnavailable("connection reset")

    with monkeypatch.context() as patched:
        patched.setattr(
            pipeline.listing_client, "complete_document_check", publish_then_lose_the_response
        )
        document_id, added = upload_and_read(pipeline, model, live_listing, "Clutch inspected.")
    assert seller_document(pipeline.client, live_listing)["check_status"] == "done"

    pipeline.handle(added)
    assert len(model.message_calls) == 1
    revision = pipeline.buyer_revisions(live_listing, buyer)[document_id]
    assert {chunk_revision for _, _, chunk_revision in pipeline.chunks(document_id)} == {revision}
    pipeline.assert_buyer_evidence_usable(live_listing, buyer)


def test_a_crash_before_publishing_is_retried_after_the_lease(
    pipeline: Pipeline, agent, buyer: TestClient, live_listing: str, clock: FakeClock, monkeypatch
) -> None:
    """Retry through the worker: a delivery that staged chunks and died is refused while its
    lease runs, then read again; the orphaned staged revision never reaches buyers."""
    _, model = agent

    def crash(*args: Any, **kwargs: Any) -> Any:
        raise ServiceUnavailable("worker lost its connection")

    with monkeypatch.context() as patched:
        patched.setattr(pipeline.listing_client, "complete_document_check", crash)
        document_id, added = upload_and_read(pipeline, model, live_listing, "Clutch inspected.")
    [(_, _, orphan)] = pipeline.chunks(document_id)[:1]
    assert seller_document(pipeline.client, live_listing)["status"] == "uploaded"
    assert pipeline.buyer_revisions(live_listing, buyer) == {}

    pipeline.handle(added)  # the first delivery's lease still runs
    assert len(model.message_calls) == 1

    clock.advance(timedelta(minutes=3))
    model.replies = [inspection("Clutch inspected.")]
    pipeline.handle(added)
    revision = pipeline.buyer_revisions(live_listing, buyer)[document_id]
    assert revision not in (None, orphan)
    assert orphan not in {chunk_revision for _, _, chunk_revision in pipeline.chunks(document_id)}
    pipeline.assert_buyer_evidence_usable(live_listing, buyer)


def test_a_late_earlier_attempt_changes_nothing(
    pipeline: Pipeline, agent, buyer: TestClient, live_listing: str, clock: FakeClock
) -> None:
    """Stale and out-of-order revisions: a delivery of attempt 1 that arrives after attempt 2
    was published neither publishes nor stages chunks."""
    _, model = agent
    upload = add_document(pipeline.client, live_listing, PDF, "inspection.pdf")
    document_id = upload.json()["id"]
    stalled = pipeline.deliver("document.added")

    clock.advance(timedelta(minutes=16))  # the attempt's deadline passed; the seller retries
    retry = recheck(pipeline, live_listing, document_id)
    model.replies = [inspection("Clutch inspected.")]
    pipeline.handle(retry)
    revision = pipeline.buyer_revisions(live_listing, buyer)[document_id]

    pipeline.handle(stalled)
    assert len(model.message_calls) == 1

    # A read of attempt 1 that was already under way when attempt 2 was published.
    listing = pipeline.listing_client.get_listing(live_listing)
    [document] = pipeline.listing_client.list_documents(live_listing)
    model.replies = [inspection("A stale note.")]
    late = pipeline.agent_client.read_document(listing, document, 1)
    assert late["revision"] != revision
    assert {attempt for _, attempt, _ in pipeline.chunks(document_id)} == {2}
    assert pipeline.buyer_revisions(live_listing, buyer) == {document_id: revision}
    pipeline.assert_buyer_evidence_usable(live_listing, buyer)


def test_a_removed_document_stays_removed_when_late_messages_arrive(
    pipeline: Pipeline, agent, buyer: TestClient, live_listing: str
) -> None:
    """Replacement by removal: once the seller deletes the document, late check and
    transcription messages leave no chunk, text or buyer evidence behind."""
    _, model = agent
    document_id, added = upload_and_read(pipeline, model, live_listing, "Clutch inspected.")
    transcription = pipeline.deliver("document.transcription_requested")
    listing = pipeline.listing_client.get_listing(live_listing)
    [document] = pipeline.listing_client.list_documents(live_listing)

    path = f"/api/v1/listings/{live_listing}/documents/{document_id}"
    assert pipeline.client.delete(path).status_code == 204
    pipeline.handle(pipeline.deliver("document.removed"))
    pipeline.handle(added)
    pipeline.handle(transcription)
    assert len(model.message_calls) == 1

    # A transcription already past the worker's check, and holding the file, when the
    # document was removed.
    pipeline.aws.s3.put_object(Bucket=document.s3_bucket, Key=document.s3_key, Body=PDF)
    model.replies = [TRANSCRIPT]
    assert pipeline.agent_client.transcribe_document(listing, document)["chunks"] == 0
    assert pipeline.chunks(document_id) == []
    with Session(pipeline.agent.app.state.engine) as agent_db:
        assert agent_db.get(DocumentText, uuid.UUID(document_id)) is None
    assert pipeline.buyer_revisions(live_listing, buyer) == {}
    pipeline.assert_buyer_evidence_usable(live_listing, buyer)


def test_a_document_checked_at_submission_is_replaced_by_a_live_recheck(
    pipeline: Pipeline,
    agent,
    buyer: TestClient,
    client: TestClient,
    add_vehicle: Callable[..., Any],
) -> None:
    """Replacement across both paths: the submission check stores chunks without a revision;
    the first live recheck publishes a revision and prunes them."""
    _, model = agent
    add_vehicle()
    sign_up(client)
    listing_id = create_listing(client, mileage=95000)["id"]
    upload = add_document(client, listing_id, PDF, "inspection.pdf")
    document_id = upload.json()["id"]
    assert client.post(f"/api/v1/listings/{listing_id}/submit").status_code == 202
    model.replies = [inspection("Clutch inspected.")]
    pipeline.handle(pipeline.deliver("listing.created"))
    assert client.get(f"/api/v1/listings/{listing_id}").json()["status"] == "live"
    assert pipeline.buyer_revisions(listing_id, buyer) == {document_id: None}
    assert pipeline.search(listing_id, "clutch", {document_id: None})
    pipeline.assert_buyer_evidence_usable(listing_id, buyer)

    retry = recheck(pipeline, listing_id, document_id)
    model.replies = [inspection("Gearbox oil changed.")]
    pipeline.handle(retry)
    revision = pipeline.buyer_revisions(listing_id, buyer)[document_id]
    assert revision is not None
    assert pipeline.search(listing_id, "clutch", {document_id: None}) == []
    assert pipeline.search(listing_id, "gearbox", {document_id: revision})
    pipeline.assert_buyer_evidence_usable(listing_id, buyer)


def test_a_document_removed_after_a_failed_check_leaves_no_text_or_chunks(
    pipeline: Pipeline,
    agent,
    client: TestClient,
    add_vehicle: Callable[..., Any],
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """043 RT-1 and access boundaries: a failed check may have read and transcribed a
    document. Deleting it before the next submission removes its chunks, text and private
    terms, and a transcription message still queued writes nothing back."""
    _, model = agent
    add_vehicle()
    sign_up(client)
    listing_id = create_listing(client, mileage=95000)["id"]
    document_id = add_document(client, listing_id, PDF, "inspection.pdf").json()["id"]
    assert client.post(f"/api/v1/listings/{listing_id}/submit").status_code == 202

    def bedrock_down(*args: Any, **kwargs: Any) -> None:
        raise AiUnavailable("503 embedding_unavailable")

    model.replies = [inspection("Clutch inspected.")]
    with monkeypatch.context() as patched:
        patched.setattr(pipeline.agent_client, "store_listing_card", bedrock_down)
        pipeline.handle(pipeline.deliver("listing.created"))
    assert client.get(f"/api/v1/listings/{listing_id}").json()["status"] == "check_failed"
    model.replies = [TRANSCRIPT]
    transcription = pipeline.deliver("document.transcription_requested")
    pipeline.handle(transcription)
    assert {kind for kind, _, _ in pipeline.chunks(document_id)} == {
        ChunkKind.document,
        ChunkKind.transcript,
    }

    path = f"/api/v1/listings/{listing_id}/documents/{document_id}"
    assert client.delete(path).status_code == 204
    pipeline.handle(pipeline.deliver("document.removed"))
    model.replies = [TRANSCRIPT]
    pipeline.handle(transcription)
    assert pipeline.chunks(document_id) == []
    with Session(pipeline.agent.app.state.engine) as agent_db:
        assert agent_db.get(DocumentText, uuid.UUID(document_id)) is None
