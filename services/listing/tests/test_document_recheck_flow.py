"""Spec 027 D-4 to D-15: exercise listing, relay, worker and agent with local dependencies."""

from __future__ import annotations

import json
import uuid
from collections.abc import Callable, Iterator
from contextlib import closing
from typing import Any
from unittest.mock import Mock

import httpx
import pytest
from agent.app import create_app
from agent.bedrock import BedrockClient, EmbeddingModel
from agent.file_store import FileStore
from agent.models import VECTOR_DIMENSION, Chunk, ChunkKind
from agent.settings import Settings
from agent.tracing import Tracer
from agent_testkit import (
    AWS_REGION,
    DOCUMENT_MODEL_ID,
    MODEL_ID,
    FakeBedrockRuntime,
    agent_database_url,
    alembic_config,
    ensure_database,
    extracted,
    field,
    text_pdf,
)
from alembic import command
from fastapi.testclient import TestClient
from find_testkit import live_car
from listing.models import Listing
from listing.relay import OutboxRelay
from listing_testkit import add_document, make_live, object_keys, sign_up
from sqlalchemy import Engine, select
from sqlalchemy.orm import Session
from worker.agent_client import AgentClient
from worker.checks import recheck_removed_document, run_live_document_check
from worker.handlers import HANDLERS, Deps
from worker.listing_client import ListingClient, LiveDocumentCheck
from worker.messages import Message
from worker.service_client import ServiceClient


def through_http(app_client: TestClient) -> ServiceClient:
    def send(request: httpx.Request) -> httpx.Response:
        response = app_client.request(
            request.method,
            request.url.raw_path.decode(),
            content=request.content,
            headers=request.headers,
        )
        return httpx.Response(
            response.status_code, content=response.content, headers=response.headers
        )

    return ServiceClient("http://testserver", transport=httpx.MockTransport(send), retries=0)


@pytest.fixture(scope="module")
def agent_schema() -> str:
    url = agent_database_url()
    ensure_database(url)
    command.upgrade(alembic_config(url), "head")
    return url


@pytest.fixture
def reading_agent(agent_schema: str, aws) -> Iterator[tuple[TestClient, FakeBedrockRuntime]]:
    app = create_app(
        Settings(
            database_url=agent_schema,
            aws_region=AWS_REGION,
            listing_service_url="http://listing.test",
            document_model_id=DOCUMENT_MODEL_ID,
        ),
        configure_logs=False,
    )
    bedrock = FakeBedrockRuntime()
    app.state.bedrock = BedrockClient(
        bedrock,
        Tracer(None),
        EmbeddingModel(MODEL_ID, VECTOR_DIMENSION),
        sleep=lambda _seconds: None,
    )
    app.state.file_store = FileStore(aws.s3)
    with TestClient(app) as client:
        yield client, bedrock
    app.state.engine.dispose()


def deliver_check(
    relay: OutboxRelay, aws, event_type: str, handler: Callable[[LiveDocumentCheck], None]
) -> None:
    relay.relay_once()
    messages = aws.sqs.receive_message(QueueUrl=aws.queue_url, MaxNumberOfMessages=10)["Messages"]
    [payload] = [
        event["payload"]
        for event in (json.loads(message["Body"]) for message in messages)
        if event["event_type"] == event_type
    ]
    handler(
        LiveDocumentCheck(
            payload["listing_id"],
            payload["document_id"],
            payload["document_check_attempt"],
            payload["event_id"],
        )
    )


def test_spec036_ac7_nightly_reevaluation_rebuilds_a_legacy_hybrid_card(
    client: TestClient,
    add_vehicle: Callable[..., dict[str, Any]],
    engine: Engine,
    db: Session,
    reading_agent: tuple[TestClient, FakeBedrockRuntime],
) -> None:
    """HD-7: the nightly event replaces a live hybrid's search card even with equal badges."""
    sign_up(client)
    listing_id = live_car(client, engine, add_vehicle, "1234567")
    listing_path = f"/api/v1/listings/{listing_id}"
    evaluation = client.post(f"/internal/v1/listings/{listing_id}/evaluate")
    assert evaluation.status_code == 200, evaluation.text
    old_card = evaluation.json()["card_text"]
    old_badges = client.get(listing_path).json()["badges"]

    listing = db.get(Listing, uuid.UUID(listing_id))
    assert listing is not None
    legacy_specs = listing.car["specs"].copy()
    legacy_specs.pop("drive_technology")
    legacy_specs["drive_technology_he"] = "היברידי רגיל"
    listing.car = {**listing.car, "specs": legacy_specs}
    db.commit()

    agent, model = reading_agent
    with closing(through_http(client)) as listing_http, closing(through_http(agent)) as agent_http:
        agent_client = AgentClient(agent_http)
        agent_client.store_listing_card(listing_id, old_card)
        message = Message("badges.reevaluate", {}, "reevaluate-test", "nightly", 1, Mock())
        deps = Deps(
            listing=ListingClient(listing_http), scheduler=Mock(), agent=agent_client, email=Mock()
        )
        HANDLERS[message.event_type](message, deps)

    with Session(agent.app.state.engine) as agent_db:
        rebuilt_card = agent_db.scalars(
            select(Chunk.text).where(
                Chunk.kind == ChunkKind.listing_card, Chunk.listing_id == listing.id
            )
        ).one()
    assert rebuilt_card != old_card
    assert "Drive: היברידי / Hybrid." in rebuilt_card
    assert " / Seller:" in rebuilt_card and " / Car:" in rebuilt_card
    assert client.get(listing_path).json()["badges"] == old_badges
    assert model.message_calls == []


def test_upload_recheck_retrieval_and_badges(
    client,
    make_client,
    add_vehicle,
    aws,
    reading_agent,
    monkeypatch,
) -> None:
    add_vehicle()
    sign_up(client)
    listing = make_live(client, mileage=95000)
    listing_id = listing["id"]
    listing_path = f"/api/v1/listings/{listing_id}"
    assert client.post(f"/internal/v1/listings/{listing_id}/evaluate").status_code == 200
    baseline_badges = client.get(listing_path).json()["badges"]
    agent, model = reading_agent
    listing_http = through_http(client)
    agent_http = through_http(agent)
    listing_client = ListingClient(listing_http)
    agent_client = AgentClient(agent_http)
    relay = OutboxRelay(client.app.state.sessionmaker, aws.sqs, aws.queue_url)

    def process(check: LiveDocumentCheck) -> None:
        run_live_document_check(check, listing_client, agent_client)

    # The real answer wire supplies the same revision selector used by retrieval.
    requests: list[dict[str, Any]] = []

    def capture_answer(request: httpx.Request) -> httpx.Response:
        requests.append(json.loads(request.content))
        return httpx.Response(200, json={"outcome": "not_provided", "sentences": []})

    buyer = make_client()
    sign_up(buyer, email="buyer@example.com")
    monkeypatch.setattr(
        client.app.state.agent_client,
        "_client",
        httpx.Client(base_url="http://agent.test", transport=httpx.MockTransport(capture_answer)),
    )

    content = text_pdf(
        [
            "Test inspection report. Plate: 1234567. Odometer: 93000 km. "
            "The synthetic inspection notes list a clutch inspection performed at the test garage."
        ]
    )
    model.replies = [
        extracted(
            "inspection_report",
            [
                field("odometer", 93000, "Odometer: 93000 km"),
                field(
                    "note.1",
                    "Clutch inspection performed at the test garage.",
                    "clutch inspection performed at the test garage.",
                ),
            ],
            issue_date="2026-03-01",
            issuer="Test garage",
        ),
    ]
    upload = add_document(client, listing_id, content, "inspection.pdf")
    assert (upload.status_code, upload.json()["check_status"]) == (201, "pending")
    document_id = upload.json()["id"]
    deliver_check(relay, aws, "document.added", process)
    completed = client.get(listing_path).json()
    [document] = completed["documents"]
    assert (document["status"], document["check_status"]) == ("read", "done")
    assert {fact["value"] for fact in document["facts"]} == {
        93000,
        "Clutch inspection performed at the test garage.",
    }
    assert completed["mileage_label"] == "confirmed_by_document"
    assert completed["badges"] != baseline_badges
    ask = buyer.post(listing_path + "/questions", json={"text": "Was the clutch inspected?"})
    assert ask.status_code == 201, ask.text
    revisions = requests[-1]["listing"]["document_revisions"]
    assert set(revisions) == {document_id} and revisions[document_id] is not None
    assert any(fact["name"] == "note.1" for fact in requests[-1]["facts"])
    query = {"listing_id": listing_id, "query": "clutch", "mode": "fulltext"}
    search = "/internal/v1/retrieval/search"
    results = agent.post(search, json={**query, "document_revisions": revisions}).json()["results"]
    assert any(hit["document_id"] == document_id and "clutch" in hit["text"] for hit in results)

    model.replies = [extracted("other", blank=True)]
    assert client.post(listing_path + f"/documents/{document_id}/recheck").status_code == 202
    deliver_check(relay, aws, "document.recheck", process)
    checked_again = client.get(listing_path).json()
    [replacement] = checked_again["documents"]
    assert (replacement["id"], replacement["status"], replacement["facts"]) == (
        document_id,
        "unreadable",
        [],
    )
    assert checked_again["status"] == "live"
    assert checked_again["ends_at"] == listing["ends_at"]
    assert checked_again["badges"] == baseline_badges
    assert len(object_keys(aws.s3, f"listings/{listing_id}/documents/")) == 1
    ask = buyer.post(listing_path + "/questions", json={"text": "What about the clutch now?"})
    assert ask.status_code == 201, ask.text
    assert requests[-1]["listing"]["document_revisions"] == {}
    assert not any(fact["name"] == "note.1" for fact in requests[-1]["facts"])
    pruned = agent.post(search, json={**query, "document_revisions": revisions}).json()
    assert pruned["results"] == []
    agent_http.close()
    listing_http.close()


def test_c20_live_licence_revision_refreshes_actual_photo_evidence(
    client, add_vehicle, aws, reading_agent, monkeypatch
) -> None:
    sign_up(client)
    add_vehicle()
    listing_id = make_live(client)["id"]
    path = f"/api/v1/listings/{listing_id}"
    agent, model = reading_agent
    listing_http = through_http(client)
    agent_http = through_http(agent)
    listing_client = ListingClient(listing_http)
    agent_client = AgentClient(agent_http)
    monkeypatch.setattr(client.app.state.agent_client, "_client", agent_http._client)
    relay = OutboxRelay(client.app.state.sessionmaker, aws.sqs, aws.queue_url)
    checks: list[LiveDocumentCheck] = []

    def process(check: LiveDocumentCheck) -> None:
        checks.append(check)
        run_live_document_check(check, listing_client, agent_client)

    def model_licence(label: str) -> dict[str, Any]:
        return extracted(
            "vehicle_licence",
            [field("colour", label, f"Paint: {label}")],
            issue_date="2026-03-01",
            issuer="Test registry",
        )

    review = {
        "outcome": "usable",
        "paint": "white",
        "photo_indices": [1],
        "pairs": {
            "photos_licence": "compatible",
            "photos_registry": "compatible",
            "licence_registry": "compatible",
        },
    }
    pdf = text_pdf(["Synthetic licence test. Paint: white. Paint: red."])
    upload = add_document(client, listing_id, pdf, "synthetic-licence.pdf")
    assert upload.status_code == 201, upload.text
    document_id = upload.json()["id"]
    model.replies = [model_licence("white"), review]
    deliver_check(relay, aws, "document.added", process)
    check = client.get(path).json()["colour_check"]
    assert check["status"] == "clear"
    assert check["licence"]["label"] == "white"

    recheck = client.post(path + f"/documents/{document_id}/recheck")
    assert recheck.status_code == 202
    assert client.get(path).json()["colour_check"] == check
    model.replies = [model_licence("red"), review]
    deliver_check(relay, aws, "document.recheck", process)
    rechecked = client.get(path).json()["colour_check"]
    assert rechecked["licence"]["label"] == "red"
    assert rechecked["status"] == "discrepancy"
    assert len(model.message_calls) == 4

    run_live_document_check(checks[-1], listing_client, agent_client)
    assert len(model.message_calls) == 4
    assert client.delete(path + f"/documents/{document_id}").status_code == 204
    assert client.get(path).json()["colour_check"]["photo_outcome"] == "pending"
    model.replies = [review]
    recheck_removed_document(listing_id, document_id, listing_client, agent_client)
    removed = client.get(path).json()["colour_check"]
    assert removed["licence"]["label"] is None
    assert removed["status"] == "incomplete"
    assert len(model.message_calls) == 5
    agent_http.close()
    listing_http.close()
