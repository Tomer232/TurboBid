"""027 live checks through listing, relay and worker, with the 037 document wire mocked."""

from __future__ import annotations

import json
import uuid
from collections.abc import Callable
from contextlib import closing
from typing import Any
from unittest.mock import Mock

import httpx
from fastapi.testclient import TestClient
from find_testkit import live_car
from listing.models import Listing
from listing.relay import OutboxRelay
from listing_testkit import add_document, make_live, object_keys, pdf_bytes, sign_up
from sqlalchemy.orm import Session
from worker.agent_client import (
    DOCUMENT_CHUNKS_PATH,
    LISTING_CARD_PATH,
    MODEL_STATS_REFRESH_PATH,
    READ_PATH,
    AgentClient,
)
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


class CatalogueAgent:
    def __init__(self) -> None:
        self.next_reading: dict[str, Any] = {}
        self.cards: dict[str, str] = {}
        self.reads: list[dict[str, Any]] = []
        self.pruned: list[tuple[str, dict[str, str]]] = []
        self.reviews: list[dict[str, Any]] = []

    def send(self, request: httpx.Request) -> httpx.Response:
        path = request.url.path
        if path == READ_PATH:
            body = json.loads(request.content)
            self.reads.append(body)
            return httpx.Response(
                200,
                json={
                    "document_id": body["document_id"],
                    "revision": str(uuid.uuid4()),
                    "summary": None,
                    **self.next_reading,
                },
            )
        if path.startswith(LISTING_CARD_PATH.split("{")[0]):
            self.cards[path.rsplit("/", 1)[-1]] = json.loads(request.content)["text"]
            return httpx.Response(200, json={})
        if path.startswith(DOCUMENT_CHUNKS_PATH.split("{")[0]):
            self.pruned.append((path.rsplit("/", 1)[-1], dict(request.url.params)))
            return httpx.Response(204)
        if path == MODEL_STATS_REFRESH_PATH:
            return httpx.Response(200, json={})
        if path == "/internal/v1/photos/review":
            self.reviews.append(json.loads(request.content))
            return httpx.Response(
                200,
                json={
                    "outcome": "usable",
                    "paint": "white",
                    "photo_indices": [1],
                    "pairs": {
                        "photos_licence": "compatible",
                        "photos_registry": "compatible",
                        "licence_registry": "compatible",
                    },
                },
            )
        raise AssertionError(f"unexpected agent call: {request.method} {path}")

    def service(self) -> ServiceClient:
        return ServiceClient(
            "http://agent.test", transport=httpx.MockTransport(self.send), retries=0
        )


def document_reading(kind: str, **fields: str | int) -> dict[str, Any]:
    return {
        "outcome": "read",
        "document_type": kind,
        "read_method": "text",
        "issue_date": "2026-03-01",
        "issuer": "Test garage",
        "fields": [
            {"name": name, "value": value, "quote": str(value), "page": 1, "status": "verified"}
            for name, value in fields.items()
        ],
    }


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
    engine,
    db: Session,
) -> None:
    """HD-7, 037b MG-2: nightly refresh replaces the card from current listing evidence."""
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

    agent = CatalogueAgent()
    with closing(through_http(client)) as listing_http, closing(agent.service()) as agent_http:
        agent_client = AgentClient(agent_http)
        agent_client.store_listing_card(listing_id, old_card)
        message = Message("badges.reevaluate", {}, "reevaluate-test", "nightly", 1, Mock())
        deps = Deps(
            listing=ListingClient(listing_http), scheduler=Mock(), agent=agent_client, email=Mock()
        )
        HANDLERS[message.event_type](message, deps)

    rebuilt_card = agent.cards[listing_id]
    assert rebuilt_card != old_card
    assert "Drive: היברידי / Hybrid." in rebuilt_card
    assert " / Seller:" in rebuilt_card and " / Car:" in rebuilt_card
    assert client.get(listing_path).json()["badges"] == old_badges
    assert agent.reads == []


def test_037b_catalogue_recheck_replaces_facts_badges_and_answer_revision(
    client,
    make_client,
    add_vehicle,
    aws,
    monkeypatch,
) -> None:
    add_vehicle()
    sign_up(client)
    listing = make_live(client, mileage=95000)
    listing_id = listing["id"]
    listing_path = f"/api/v1/listings/{listing_id}"
    assert client.post(f"/internal/v1/listings/{listing_id}/evaluate").status_code == 200
    baseline_badges = client.get(listing_path).json()["badges"]
    agent = CatalogueAgent()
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
    agent.next_reading = document_reading(
        "inspection_report",
        **{
            "inspection.date": "2026-03-01",
            "inspection.odometer": 93000,
            "note.1": "Clutch inspected at the test garage",
        },
    )
    upload = add_document(client, listing_id, pdf_bytes(), "inspection.pdf")
    assert (upload.status_code, upload.json()["check_status"]) == (201, "pending")
    document_id = upload.json()["id"]
    relay = OutboxRelay(client.app.state.sessionmaker, aws.sqs, aws.queue_url)
    with closing(through_http(client)) as listing_http, closing(agent.service()) as agent_http:

        def process(check: LiveDocumentCheck) -> None:
            run_live_document_check(check, ListingClient(listing_http), AgentClient(agent_http))

        deliver_check(relay, aws, "document.added", process)
        completed = client.get(listing_path).json()
        [document] = completed["documents"]
        assert (document["status"], document["check_status"]) == ("read", "done")
        assert completed["mileage_label"] == "confirmed_by_document"
        assert completed["badges"] != baseline_badges
        ask = buyer.post(listing_path + "/questions", json={"text": "Was the clutch inspected?"})
        assert ask.status_code == 201, ask.text
        revisions = requests[-1]["listing"]["document_revisions"]
        assert set(revisions) == {document_id} and revisions[document_id] is not None
        assert agent.pruned[-1] == (
            document_id,
            {"document_check_attempt": "1", "revision": revisions[document_id]},
        )
        assert any(fact["name"] == "note.1" for fact in requests[-1]["facts"])

        agent.next_reading = {"outcome": "unreadable", "unreadable_reason": "empty", "fields": []}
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
        assert agent.pruned[-1][1]["document_check_attempt"] == "2"
        assert agent.pruned[-1][1]["revision"] != revisions[document_id]


def test_c20_live_licence_revision_refreshes_actual_photo_evidence(
    client,
    add_vehicle,
    aws,
    monkeypatch,
) -> None:
    sign_up(client)
    add_vehicle()
    listing_id = make_live(client)["id"]
    path = f"/api/v1/listings/{listing_id}"
    agent = CatalogueAgent()
    agent.next_reading = document_reading("vehicle_licence", colour="white")
    relay = OutboxRelay(client.app.state.sessionmaker, aws.sqs, aws.queue_url)
    checks = []
    with closing(through_http(client)) as listing_http, closing(agent.service()) as agent_http:
        listing_client = ListingClient(listing_http)
        agent_client = AgentClient(agent_http)
        monkeypatch.setattr(client.app.state.agent_client, "_client", agent_http._client)

        def process(check: LiveDocumentCheck) -> None:
            checks.append(check)
            run_live_document_check(check, listing_client, agent_client)

        upload = add_document(client, listing_id, pdf_bytes(), "synthetic-licence.pdf")
        assert upload.status_code == 201, upload.text
        document_id = upload.json()["id"]
        deliver_check(relay, aws, "document.added", process)
        first = client.get(path).json()["colour_check"]
        assert first["status"] == "clear"
        assert first["licence"]["label"] == "white"

        recheck = client.post(path + f"/documents/{document_id}/recheck")
        assert recheck.status_code == 202
        assert client.get(path).json()["colour_check"] == first
        agent.next_reading = document_reading("vehicle_licence", colour="red")
        deliver_check(relay, aws, "document.recheck", process)
        rechecked = client.get(path).json()["colour_check"]
        assert rechecked["licence"]["label"] == "red"
        assert rechecked["status"] == "discrepancy"
        assert len(agent.reads) == len(agent.reviews) == 2

        run_live_document_check(checks[-1], listing_client, agent_client)
        assert len(agent.reads) == len(agent.reviews) == 2
        assert client.delete(path + f"/documents/{document_id}").status_code == 204
        assert client.get(path).json()["colour_check"]["photo_outcome"] == "pending"
        recheck_removed_document(listing_id, document_id, listing_client, agent_client)
        removed = client.get(path).json()["colour_check"]
        assert removed["licence"]["label"] is None
        assert removed["status"] == "incomplete"
        assert len(agent.reviews) == 3
