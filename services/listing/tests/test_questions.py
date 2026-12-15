"""Questions on a listing: spec 008a QA-1 to QA-11, AC-1 to AC-11.

agent-service is mocked at the HTTP boundary (NF-34): an httpx transport that records each
request and plays a chosen answer. Postgres is real.
"""

from __future__ import annotations

import json
import socket
import uuid
from collections.abc import Callable, Iterator
from dataclasses import replace
from datetime import UTC, datetime, timedelta
from pathlib import Path
from typing import Any

import httpx
import pytest
from comparison_testkit import add_published_stats
from listing.agent_client import AgentClient
from listing.auction_answers import auction_intent
from listing.documents import MAX_DOCUMENTS
from listing.freshness import today_utc
from listing.models import (
    AuctionRequest,
    Badge,
    Bid,
    Fact,
    Listing,
    ListingStatusEvent,
    ListPrice,
    ModelSpec,
    ModelStats,
    Outbox,
    Question,
    Recall,
)
from listing.questions import NEXT_STATUSES, can_move, store_answer
from listing.schemas import MAX_CATALOGUE_FIELDS, AnswerResult
from listing_testkit import (
    add_document,
    close_now,
    create_listing,
    pdf_bytes,
    sign_up,
    transition,
)
from sqlalchemy import delete, func, select, text
from sqlalchemy.orm import Session

AGENT_CONTRACT = Path(__file__).resolve().parents[3] / "contracts" / "openapi" / "agent.json"
PLATE = "1234567"
OTHER_PLATE = "7654321"

ANSWERED = {
    "outcome": "answered",
    "sentences": [
        {
            "text": "The report lists no claims.",
            "citations": [
                {
                    "source_id": "fact:00000000-0000-0000-0000-000000000001",
                    "kind": "fact",
                    "scope": "listing",
                    "quote": "claims_count: 0",
                    "document_id": None,
                    "page": 1,
                }
            ],
        }
    ],
    "suggested_document_type": None,
}
NOT_PROVIDED = {
    "outcome": "not_provided",
    "sentences": [],
    "suggested_document_type": "claims_report",
}
DECLINED = {"outcome": "declined", "sentences": [], "suggested_document_type": None}


class FakeAgent:
    """agent-service's `POST /internal/v1/answers`: records each request body and answers
    with `status` and `body`. `during_call` runs while the call is held open."""

    def __init__(self) -> None:
        self.requests: list[dict[str, Any]] = []
        self.status = 200
        self.body: dict[str, Any] = ANSWERED
        self.during_call: Callable[[], None] | None = None

    def __call__(self, request: httpx.Request) -> httpx.Response:
        assert request.url.path == "/internal/v1/answers"
        body = json.loads(request.content)
        self.requests.append(body)
        if any(len(badge["reasons"]) > 50 for badge in body["badges"]):
            return httpx.Response(422)
        if self.during_call is not None:
            self.during_call()
        return httpx.Response(self.status, json=self.body)


@pytest.fixture
def use_agent_client(app) -> Iterator[Callable[[AgentClient], None]]:
    original = app.state.agent_client

    def _use(agent_client: AgentClient) -> None:
        app.state.agent_client = agent_client

    yield _use
    app.state.agent_client = original


@pytest.fixture
def agent(use_agent_client) -> FakeAgent:
    fake = FakeAgent()
    use_agent_client(AgentClient("http://agent.test", 5, transport=httpx.MockTransport(fake)))
    return fake


@pytest.fixture
def seller(client) -> dict:
    return sign_up(client, display_name="Seller")


@pytest.fixture
def buyer(make_client, seller) -> httpx.Client:
    """A signed-in buyer in a separate browser. Depends on `seller` so the seller signs up
    first in the default client."""
    buyer_client = make_client()
    sign_up(buyer_client, email="buyer@example.com", display_name="Buyer")
    return buyer_client


def field(name: str, value: Any, status: str = "verified") -> dict:
    return {"name": name, "value": value, "quote": f"{name}: {value}", "page": 1, "status": status}


def live_listing(client, add_vehicle, plate: str = PLATE) -> dict:
    """A live listing with a read claims report holding one verified and one unverified
    fact, evaluated into badges (spec 006a)."""
    add_vehicle(plate)
    listing_id = create_listing(client, plate)["id"]
    document = add_document(client, listing_id, pdf_bytes(seed=int(plate)))
    assert document.status_code == 201, document.text
    document_id = document.json()["id"]
    assert client.post(f"/api/v1/listings/{listing_id}/submit").status_code == 202
    reading = {
        "document_id": document_id,
        "outcome": "read",
        "document_type": "claims_report",
        "read_method": "text",
        "issue_date": "2026-11-30",
        "issuer": "Clearing center",
        "fields": [
            field("claims_period.1.claims_count", 0) | {"quote": "claims_count: 0"},
            field("claims_period.1.from", "2020-01-01", "unverified"),
        ],
    }
    resp = client.put(f"/internal/v1/documents/{document_id}/reading", json=reading)
    assert resp.status_code == 200, resp.text
    assert client.post(f"/internal/v1/listings/{listing_id}/evaluate").status_code == 200
    assert transition(client, listing_id, "live").status_code == 200
    return {"id": listing_id, "document_id": document_id}


def ask(client, listing_id: str, question: str = "How many owners?") -> httpx.Response:
    return client.post(f"/api/v1/listings/{listing_id}/questions", json={"text": question})


def reply(client, question_id: str, answer: str = "Two owners.") -> httpx.Response:
    return client.post(f"/api/v1/questions/{question_id}/reply", json={"text": answer})


def public_list(client, listing_id: str) -> dict:
    resp = client.get(f"/api/v1/listings/{listing_id}/questions")
    assert resp.status_code == 200, resp.text
    return resp.json()


def outbox_rows(db: Session, event_type: str) -> list[Outbox]:
    return list(db.scalars(select(Outbox).where(Outbox.event_type == event_type)))


def stored_question(db: Session, question_id: str) -> Question:
    return db.get(Question, uuid.UUID(question_id), populate_existing=True)


def forwarded_question(agent: FakeAgent, buyer, listing_id: str, text: str) -> str:
    agent.body = NOT_PROVIDED
    resp = ask(buyer, listing_id, text)
    assert resp.status_code == 201, resp.text
    return resp.json()["id"]


def failed_question_id(db: Session) -> str:
    return str(db.scalar(select(Question.id).where(Question.status == "failed")))


# ---------- asking (QA-1, QA-4, QA-5) ----------


def test_ac1_buyer_asks_on_a_live_listing_and_gets_the_answer(
    client, add_vehicle, buyer, agent, db
):
    """AC-1 / QA-1 / QA-4: 201 with the mocked outcome stored."""
    listing = live_listing(client, add_vehicle)
    resp = ask(buyer, listing["id"], "  Any claims?  ")
    assert resp.status_code == 201, resp.text
    body = resp.json()
    assert body["status"] == "answered"
    assert body["text"] == "Any claims?"
    assert body["asker_display_name"] == "Buyer"
    assert body["sentences"][0]["text"] == "The report lists no claims."
    assert len(agent.requests) == 1
    question = stored_question(db, body["id"])
    assert question.status == "answered"
    assert question.answered_at is not None
    assert question.sentences == body["sentences"]


def test_ac1_seller_closed_listing_and_no_session_are_refused(
    client, add_vehicle, buyer, agent, make_client, engine
):
    """AC-1: own_listing, listing_not_live and not_authenticated; agent-service is never
    called."""
    listing = live_listing(client, add_vehicle)
    own = ask(client, listing["id"])
    assert (own.status_code, own.json()["code"]) == (403, "own_listing")
    anonymous = ask(make_client(), listing["id"])
    assert (anonymous.status_code, anonymous.json()["code"]) == (401, "not_authenticated")
    close_now(client, engine, listing["id"])
    closed = ask(buyer, listing["id"])
    assert (closed.status_code, closed.json()["code"]) == (409, "listing_not_live")
    assert agent.requests == []


def test_qa6_many_open_recalls_leave_room_for_the_colour_reason(
    client, add_vehicle, buyer, agent: FakeAgent, db: Session
) -> None:
    db.add_all(
        Recall(plate=PLATE, recall_id=index, recall_type="service_campaign")
        for index in range(1, 61)
    )
    db.commit()
    listing = live_listing(client, add_vehicle)
    car = db.get(Badge, (uuid.UUID(listing["id"]), "car"))
    assert car is not None
    colour, *notices = car.reasons
    assert colour["level"] == "colour"
    assert len(notices) == 60
    assert all(reason["rule_id"] == "car.service_recall_open" for reason in notices)
    car.reasons = [*notices, colour]
    db.commit()

    response = ask(buyer, listing["id"])
    assert response.status_code == 201, response.text
    assert response.json()["status"] == "answered"
    sent = next(badge for badge in agent.requests[0]["badges"] if badge["badge"] == "car")
    assert len(sent["reasons"]) == 50
    assert sent["reasons"][0]["rule_id"] == colour["rule_id"]
    assert [r["params"] for r in sent["reasons"][1:]] == [r["params"] for r in notices[:49]]


def agent_answer_limits() -> dict[str, Any]:
    """agent-service's committed `AnswerIn` schema: what its answers endpoint accepts."""
    return json.loads(AGENT_CONTRACT.read_text(encoding="utf-8"))["components"]["schemas"][
        "AnswerIn"
    ]["properties"]


def service_visits_reading(document_id: str, invoice_number: int) -> dict:
    """A garage invoice read into the 037 catalogue: twenty visits of six fields each."""
    fields = []
    for visit in range(1, 21):
        prefix = f"service_visit.{visit}"
        fields += [
            field(f"{prefix}.date", f"2024-{(visit - 1) % 12 + 1:02d}-{visit:02d}"),
            field(f"{prefix}.odometer", invoice_number * 20_000 + visit * 1000),
            field(f"{prefix}.garage_name", "Garage"),
            field(f"{prefix}.garage_licence_number", f"G-{visit}"),
            field(f"{prefix}.work", "Oil and filters"),
            field(f"{prefix}.kind", "routine"),
        ]
    return {
        "document_id": document_id,
        "outcome": "read",
        "document_type": "garage_invoice",
        "read_method": "text",
        "issue_date": "2025-01-31",
        "issuer": "Garage",
        "fields": fields,
    }


def store_live_reading(client, listing_id: str, reading: dict) -> None:
    """A document added to a live listing is read through its first live check (spec 035)."""
    check = f"/internal/v1/listings/{listing_id}/documents/{reading['document_id']}/checks/1"
    run = str(uuid.uuid4())
    assert client.post(f"{check}/start", json={"run": run}).status_code == 200
    result = {"run": run, "revision": str(uuid.uuid4()), "reading": reading}
    stored = client.put(f"{check}/result", json=result)
    assert stored.status_code == 200, stored.text


def test_051b_b3_d15_withdrawal_retires_cached_and_inflight_citations(
    client: httpx.Client, add_vehicle: Callable, buyer: httpx.Client, agent: FakeAgent
) -> None:
    listing_id = live_listing(client, add_vehicle)["id"]
    document_id = add_document(client, listing_id, pdf_bytes(seed=77)).json()["id"]
    store_live_reading(client, listing_id, service_visits_reading(document_id, 1))
    agent.body = json.loads(json.dumps(ANSWERED))
    agent.body["sentences"][0]["citations"][0]["document_id"] = document_id
    assert ask(buyer, listing_id).json()["sentences"]

    def withdraw() -> None:
        url = f"/api/v1/listings/{listing_id}/documents/{document_id}"
        assert client.delete(url).status_code == 204

    agent.during_call = withdraw
    assert not ask(buyer, listing_id).json()["sentences"]
    assert document_id not in json.dumps(public_list(buyer, listing_id))


def test_037_every_verified_fact_of_five_invoices_reaches_the_agent(
    client, add_vehicle, buyer, agent: FakeAgent
) -> None:
    """Spec 037 / QA-6: five read invoices of twenty visits give 600 document facts, all sent
    in one request that agent-service's committed contract accepts."""
    listing = live_listing(client, add_vehicle)
    # The listing's claims report is check-only (spec 047 SC-2): only the invoices are sent.
    document_ids = []
    for number in range(5):
        upload = add_document(client, listing["id"], pdf_bytes(seed=100 + number))
        assert upload.status_code == 201, upload.text
        document_id = upload.json()["id"]
        store_live_reading(client, listing["id"], service_visits_reading(document_id, number))
        document_ids.append(document_id)

    assert ask(buyer, listing["id"]).status_code == 201

    sent = agent.requests[0]
    invoice_facts = [f for f in sent["facts"] if f["document_type"] == "garage_invoice"]
    assert len(invoice_facts) == 5 * 20 * 6
    assert set(sent["listing"]["document_revisions"]) == set(document_ids)
    assert len(sent["facts"]) <= agent_answer_limits()["facts"]["maxItems"]


@pytest.mark.nodb
def test_037_agent_contract_takes_a_full_catalogue_on_every_document() -> None:
    """The most verified facts a listing can hold: every document read to the catalogue's
    limit, with room left for the registry and seller facts."""
    most_document_facts = MAX_DOCUMENTS * MAX_CATALOGUE_FIELDS
    assert agent_answer_limits()["facts"]["maxItems"] >= most_document_facts + 100


def test_qa1_unknown_or_unpublished_listing_and_bad_text(client, add_vehicle, buyer, agent):
    """QA-1: 404 for an unknown or draft listing; text is 3 to 500 characters after trimming."""
    assert ask(buyer, str(uuid.uuid4())).json()["code"] == "listing_not_found"
    add_vehicle(OTHER_PLATE)
    draft = create_listing(client, OTHER_PLATE)
    assert ask(buyer, draft["id"]).status_code == 404
    listing = live_listing(client, add_vehicle)
    for bad in ("  ab   ", "x" * 501):
        resp = ask(buyer, listing["id"], bad)
        assert (resp.status_code, resp.json()["code"]) == (422, "validation_error")
    assert ask(buyer, listing["id"], " " + "x" * 500 + " ").status_code == 201
    assert len(agent.requests) == 1


def test_ac2_request_holds_only_what_a_buyer_may_see(client, add_vehicle, buyer, agent, db):
    """AC-2 / QA-6 / NF-24: no unverified fact, no nudge, nothing of the listing's claims
    report (check-only, spec 047 SC-2); only this listing's published seller statements.
    047 AC-1 covers the verified facts of a car document."""
    listing = live_listing(client, add_vehicle)
    other = live_listing(client, add_vehicle, OTHER_PLATE)
    other_question = forwarded_question(agent, buyer, other["id"], "Service history?")
    assert reply(client, other_question, "At the dealer.").status_code == 200
    agent.body = ANSWERED
    assert ask(buyer, listing["id"]).status_code == 201

    sent = agent.requests[-1]
    assert sent["text"] == "How many owners?"
    assert sent["listing"] == {
        "id": listing["id"],
        "model_key": {"make_code": "413", "model_code": "1092", "year": 2019},
        "model_stats_revision": None,
        "document_revisions": {},
    }
    assert {f["source"] for f in sent["facts"]} == {"registry", "seller"}
    assert [b["badge"] for b in sent["badges"]] == ["seller", "car"]
    for badge in sent["badges"]:
        assert set(badge) == {"badge", "colour", "reasons"}
        assert all(set(reason) == {"rule_id", "level", "params"} for reason in badge["reasons"])
    assert sent["statements"] == []
    flat = json.dumps(sent)
    assert "s3_key" not in flat
    assert "nudges" not in flat
    # A fact's status as a JSON value; the rule id `seller.mileage_unverified` may be sent.
    assert '"unverified"' not in flat


def served_revision(buyer, agent, listing_id: str, text: str) -> str | None:
    assert ask(buyer, listing_id, text).status_code == 201
    return agent.requests[-1]["listing"]["model_stats_revision"]


def republish(db, engine, data_date, **overrides) -> dict:
    db.execute(delete(ModelStats))
    db.commit()
    return add_published_stats(engine, data_date, **overrides)


def test_060_ac4_question_names_the_served_publication(
    client, add_vehicle, buyer, agent, engine, db
):
    """Spec 060 RI-5, Decided in review: agent-service may use a model statistics chunk only
    of the publication served now. A same-day correction sends its own revision; an expired or
    legacy row sends none, so no model chunk is searched."""
    listing = live_listing(client, add_vehicle)["id"]
    agent.body = ANSWERED
    first = add_published_stats(engine, today_utc())
    assert served_revision(buyer, agent, listing, "Any owners?") == str(first["run_id"])

    corrected = republish(db, engine, today_utc(), median_last_test_km=None)
    assert served_revision(buyer, agent, listing, "Any mileage?") == str(corrected["run_id"])

    republish(db, engine, today_utc() - timedelta(days=4))
    assert served_revision(buyer, agent, listing, "Any recalls?") is None

    republish(db, engine, today_utc(), run_id=None)
    assert served_revision(buyer, agent, listing, "Any colour?") is None


def test_spec030_ac4_ac5_the_fuel_fact_is_sent_and_an_answer_citing_it_is_kept(
    client, add_vehicle, buyer, agent, db
):
    """Spec 030 AC-4, AC-5 / RA-2: the request carries the registry `fuel` fact; an answer
    citing it is stored as answered and nothing is forwarded to the seller."""
    listing = live_listing(client, add_vehicle)
    fuel_fact_id = db.scalar(
        select(Fact.id).where(Fact.listing_id == uuid.UUID(listing["id"]), Fact.name == "fuel")
    )
    citation = {
        "source_id": f"fact:{fuel_fact_id}",
        "kind": "fact",
        "scope": "listing",
        "quote": "fuel: petrol",
        "document_id": None,
        "page": None,
    }
    agent.body = {
        "outcome": "answered",
        "sentences": [{"text": "The car runs on petrol.", "citations": [citation]}],
        "suggested_document_type": None,
    }

    body = ask(buyer, listing["id"], "What type of fuel does this car use?").json()

    [fuel] = [f for f in agent.requests[-1]["facts"] if f["name"] == "fuel"]
    assert (fuel["id"], fuel["source"], fuel["value"]) == (str(fuel_fact_id), "registry", "petrol")
    assert body["status"] == "answered"
    [stored] = stored_question(db, body["id"]).sentences[0]["citations"]
    assert (stored["kind"], stored["source_id"]) == ("fact", f"fact:{fuel_fact_id}")
    assert outbox_rows(db, "question.forwarded") == []


def test_spec032_ac4_ac5_the_reverse_camera_fact_is_sent_and_an_answer_citing_it_is_kept(
    client, add_vehicle, buyer, agent, db
):
    """Spec 032 AC-4, AC-5 / RE-2: the request carries the registry `safety.reverse_camera`
    fact; an answer citing it is stored as answered and nothing is forwarded to the seller."""
    db.add(
        ModelSpec(
            make_code="413",
            model_code="1092",
            year=2019,
            model_type="P",
            safety={"reverse_camera": True},
            extra={},
        )
    )
    db.commit()
    listing = live_listing(client, add_vehicle)
    camera_fact_id = db.scalar(
        select(Fact.id).where(
            Fact.listing_id == uuid.UUID(listing["id"]), Fact.name == "safety.reverse_camera"
        )
    )
    citation = {
        "source_id": f"fact:{camera_fact_id}",
        "kind": "fact",
        "scope": "listing",
        "quote": "safety.reverse_camera: true",
        "document_id": None,
        "page": None,
    }
    agent.body = {
        "outcome": "answered",
        "sentences": [{"text": "The car has a reverse camera.", "citations": [citation]}],
        "suggested_document_type": None,
    }

    body = ask(buyer, listing["id"], "Does it have a reverse camera?").json()

    [camera] = [f for f in agent.requests[-1]["facts"] if f["name"] == "safety.reverse_camera"]
    assert (camera["id"], camera["source"], camera["value"]) == (
        str(camera_fact_id),
        "registry",
        True,
    )
    assert body["status"] == "answered"
    [stored] = stored_question(db, body["id"]).sentences[0]["citations"]
    assert (stored["kind"], stored["source_id"]) == ("fact", f"fact:{camera_fact_id}")
    assert outbox_rows(db, "question.forwarded") == []


def test_spec036_hd8_hybrid_answer_keeps_the_registry_citation(
    client, add_vehicle, buyer, agent, db
) -> None:
    """HD-8, Q-2, Q-3: agent-service receives the registry fact and can cite it."""
    db.add(
        ModelSpec(
            make_code="413",
            model_code="1092",
            year=2019,
            model_type="P",
            drive_technology_he="היברידי רגיל",
            safety={},
            extra={},
        )
    )
    db.commit()
    listing = live_listing(client, add_vehicle)
    fact_id = db.scalar(
        select(Fact.id).where(Fact.listing_id == listing["id"], Fact.name == "drive_technology")
    )
    source_id = f"fact:{fact_id}"
    agent.body = {
        "outcome": "answered",
        "sentences": [
            {
                "text": "Yes, the car is a hybrid.",
                "citations": [
                    {
                        "source_id": source_id,
                        "kind": "fact",
                        "scope": "listing",
                        "quote": "drive_technology: hybrid",
                    }
                ],
            }
        ],
        "suggested_document_type": None,
    }

    response = ask(buyer, listing["id"], "Is this car a hybrid?")
    assert response.status_code == 201, response.text
    answer = response.json()
    [fact] = [item for item in agent.requests[-1]["facts"] if item["name"] == "drive_technology"]
    assert (fact["id"], fact["source"], fact["value"]) == (str(fact_id), "registry", "hybrid")
    assert answer["status"] == "answered"
    [citation] = stored_question(db, answer["id"]).sentences[0]["citations"]
    assert (citation["kind"], citation["source_id"]) == ("fact", source_id)
    assert outbox_rows(db, "question.forwarded") == []


def test_ac3_language_is_set_in_code(client, add_vehicle, buyer, agent, db):
    """AC-3 / QA-5: Hebrew if the text holds a Hebrew letter, else English; sent along."""
    listing = live_listing(client, add_vehicle)
    hebrew = ask(buyer, listing["id"], "מה מספר הבעלים?").json()
    english = ask(buyer, listing["id"], "How many owners?").json()
    assert (hebrew["language"], english["language"]) == ("he", "en")
    assert stored_question(db, hebrew["id"]).language == "he"
    assert [r["language"] for r in agent.requests] == ["he", "en"]


def test_qa4_a_result_for_a_question_no_longer_pending_changes_nothing(
    client, add_vehicle, buyer, agent, db
):
    """QA-4 / QA-3: a late answer for a failed question leaves it failed."""
    listing = live_listing(client, add_vehicle)
    agent.status, agent.body = 503, {"code": "ai_unavailable"}
    assert ask(buyer, listing["id"]).status_code == 503
    question_id = uuid.UUID(failed_question_id(db))
    late = AnswerResult.model_validate(NOT_PROVIDED)
    store_answer(db, question_id, late, datetime.now(UTC))
    question = stored_question(db, str(question_id))
    assert (question.status, question.suggested_document_type) == ("failed", None)
    assert outbox_rows(db, "question.forwarded") == []


@pytest.mark.nodb
def test_qa3_status_machine():
    """QA-3, spec 031 PA-4, spec 034 PP-1, PP-3: pending to one of five outcomes;
    not_provided and partly_answered to answered_by_seller; partly_answered also to
    accepted_by_seller, which is final; nothing else."""
    assert {
        "pending": {"answered", "partly_answered", "not_provided", "declined", "failed"},
        "partly_answered": {"answered_by_seller", "accepted_by_seller"},
        "not_provided": {"answered_by_seller"},
    } == NEXT_STATUSES
    assert can_move("not_provided", "answered_by_seller")
    assert can_move("partly_answered", "answered_by_seller")
    assert can_move("partly_answered", "accepted_by_seller")
    assert not can_move("not_provided", "accepted_by_seller")
    assert not can_move("accepted_by_seller", "answered_by_seller")
    assert not can_move("answered", "answered_by_seller")
    assert not can_move("answered_by_seller", "answered_by_seller")
    assert not can_move("failed", "answered")


# ---------- the public list (QA-9) ----------


def test_ac4_public_list_shows_answered_and_hides_declined_and_failed(
    client, add_vehicle, buyer, agent, make_client
):
    """AC-4 / QA-9: answered with sentences and citations; declined and failed not listed;
    display names and never an email; no sign-in needed."""
    listing = live_listing(client, add_vehicle)
    agent.body = ANSWERED
    answered = ask(buyer, listing["id"], "Any claims?").json()
    agent.body = DECLINED
    declined = ask(buyer, listing["id"], "Should I bid 50,000?")
    assert declined.json()["status"] == "declined"  # the asker gets their own back
    agent.status = 503
    assert ask(buyer, listing["id"], "Is it red?").status_code == 503

    resp = make_client().get(f"/api/v1/listings/{listing['id']}/questions")
    assert resp.status_code == 200, resp.text
    page = resp.json()
    assert [q["id"] for q in page["items"]] == [answered["id"]]
    assert page["total"] == 1
    item = page["items"][0]
    assert item["asker_display_name"] == "Buyer"
    assert item["sentences"][0]["citations"][0] == {
        "source_id": "fact:00000000-0000-0000-0000-000000000001",
        "kind": "fact",
        "scope": "listing",
        "quote": "claims_count: 0",
        "document_id": None,
        "document_type": None,
        "page": 1,
    }
    assert "@" not in resp.text


def test_qa9_newest_first_and_cited_documents_get_their_type(client, add_vehicle, buyer, agent):
    """QA-9: newest first; a citation of a document carries its type (section 4)."""
    listing = live_listing(client, add_vehicle)
    first = ask(buyer, listing["id"], "First question?").json()
    citation = {
        "source_id": "chunk:" + str(uuid.uuid4()),
        "kind": "document",
        "scope": "listing",
        "quote": "No claims",
        "document_id": listing["document_id"],
        "page": 2,
    }
    agent.body = {"outcome": "answered", "sentences": [{"text": "None.", "citations": [citation]}]}
    second = ask(buyer, listing["id"], "Second question?").json()
    items = public_list(client, listing["id"])["items"]
    assert [q["id"] for q in items] == [second["id"], first["id"]]
    assert items[0]["sentences"][0]["citations"][0]["document_type"] == "claims_report"


def test_qa9_unknown_listing(client):
    """QA-9: 404 listing_not_found."""
    resp = client.get(f"/api/v1/listings/{uuid.uuid4()}/questions")
    assert (resp.status_code, resp.json()["code"]) == (404, "listing_not_found")


# ---------- not provided and the seller's reply (QA-7, QA-8, Q-9) ----------


def test_ac5_not_provided_keeps_the_document_type_and_forwards_once(
    client, add_vehicle, seller, buyer, agent, db
):
    """AC-5 / QA-7: suggested type stored; exactly one question.forwarded row. 059D BA-4:
    the buyer never sees the suggested type."""
    listing = live_listing(client, add_vehicle)
    agent.body = NOT_PROVIDED
    body = ask(buyer, listing["id"], "Was it ever in an accident?").json()
    assert (body["status"], body["suggested_document_type"]) == ("not_provided", None)
    assert stored_question(db, body["id"]).suggested_document_type == "claims_report"
    rows = outbox_rows(db, "question.forwarded")
    assert len(rows) == 1
    payload = rows[0].payload
    assert payload["question_id"] == body["id"]
    assert payload["listing_id"] == listing["id"]
    assert payload["seller_id"] == seller["id"]
    asker_id = str(stored_question(db, body["id"]).asker_id)
    assert payload["asker_id"] == asker_id
    assert {"event_id", "request_id", "occurred_at"} <= set(payload)
    assert public_list(client, listing["id"])["items"][0]["status"] == "not_provided"


def test_ac6_only_the_seller_replies_once(client, add_vehicle, buyer, agent, db, make_client):
    """AC-6 / QA-8: the reply is published and leaves one question.answered row; a second
    reply is 409; anyone else is 403."""
    listing = live_listing(client, add_vehicle)
    question_id = forwarded_question(agent, buyer, listing["id"], "Any liens?")

    stranger = make_client()
    sign_up(stranger, display_name="Stranger")
    for other in (buyer, stranger):
        resp = reply(other, question_id)
        assert (resp.status_code, resp.json()["code"]) == (403, "not_owner")

    resp = reply(client, question_id, "  No liens.  ")
    assert resp.status_code == 200, resp.text
    body = resp.json()
    assert (body["status"], body["seller_reply"]) == ("answered_by_seller", "No liens.")
    assert body["seller_replied_at"] is not None
    assert body["asker_display_name"] == "Buyer"
    assert public_list(client, listing["id"])["items"][0]["seller_reply"] == "No liens."
    assert len(outbox_rows(db, "question.answered")) == 1

    again = reply(client, question_id, "Still none.")
    assert (again.status_code, again.json()["code"]) == (409, "question_not_awaiting_reply")
    assert len(outbox_rows(db, "question.answered")) == 1


def test_qa8_reply_rules(client, add_vehicle, buyer, agent, make_client):
    """QA-8: only a not_provided question takes a reply; 1 to 1,000 characters; 404 and 401."""
    listing = live_listing(client, add_vehicle)
    answered = ask(buyer, listing["id"]).json()
    resp = reply(client, answered["id"])
    assert (resp.status_code, resp.json()["code"]) == (409, "question_not_awaiting_reply")
    question_id = forwarded_question(agent, buyer, listing["id"], "Any liens?")
    for bad in ("   ", "x" * 1001):
        resp = reply(client, question_id, bad)
        assert (resp.status_code, resp.json()["code"]) == (422, "validation_error")
    assert reply(client, str(uuid.uuid4())).json()["code"] == "question_not_found"
    assert reply(make_client(), question_id).status_code == 401


def test_ac7_the_next_question_carries_the_sellers_reply(client, add_vehicle, buyer, agent):
    """AC-7 / Q-9: after the reply, the next call's statements hold it."""
    listing = live_listing(client, add_vehicle)
    question_id = forwarded_question(agent, buyer, listing["id"], "Any liens?")
    replied = reply(client, question_id, "No liens.").json()
    agent.body = ANSWERED
    assert ask(buyer, listing["id"], "Is there a lien?").status_code == 201
    assert agent.requests[-1]["statements"] == [
        {
            "question_id": question_id,
            "question_text": "Any liens?",
            "reply_text": "No liens.",
            "replied_at": agent.requests[-1]["statements"][0]["replied_at"],
        }
    ]
    sent_at = datetime.fromisoformat(agent.requests[-1]["statements"][0]["replied_at"])
    assert sent_at == datetime.fromisoformat(replied["seller_replied_at"])


# ---------- rate limit (QA-2) ----------


@pytest.fixture
def question_limits(app) -> Iterator[Callable[[int, int], None]]:
    """Sets QA-2's two limits for one test; restored afterwards."""
    original = app.state.settings

    def _set(per_listing: int, per_user: int) -> None:
        app.state.settings = replace(
            original,
            questions_per_listing_per_hour=per_listing,
            questions_per_user_per_hour=per_user,
        )

    yield _set
    app.state.settings = original


def ask_many(buyer, listing_id: str, count: int) -> None:
    for number in range(count):
        assert ask(buyer, listing_id, f"Question {number}?").status_code == 201


def test_ac8_31st_question_on_one_listing_is_rate_limited(client, add_vehicle, buyer, agent, clock):
    """AC-8 / QA-2: failed questions count too; Retry-After until the oldest of the thirty is
    an hour old; another listing is not limited."""
    start = datetime(2026, 12, 4, 10, 0, tzinfo=UTC)
    clock.set(start)
    listing = live_listing(client, add_vehicle)
    other = live_listing(client, add_vehicle, OTHER_PLATE)
    agent.status = 503
    assert ask(buyer, listing["id"], "Question zero?").status_code == 503  # failed, counts
    agent.status = 200
    clock.set(start + timedelta(minutes=10))
    ask_many(buyer, listing["id"], 29)

    clock.set(start + timedelta(minutes=20))
    limited = ask(buyer, listing["id"], "One more?")
    assert (limited.status_code, limited.json()["code"]) == (429, "rate_limited")
    assert limited.headers["retry-after"] == str(40 * 60)
    assert "30 questions an hour on one listing" in limited.json()["detail"]
    assert ask(buyer, other["id"], "Elsewhere?").status_code == 201

    clock.set(start + timedelta(minutes=60, seconds=1))
    assert ask(buyer, listing["id"], "One more?").status_code == 201
    assert len(agent.requests) == 32  # the refused question never reached agent-service


def test_ac8_101st_question_across_listings_is_rate_limited(
    client, add_vehicle, buyer, agent, clock, no_listing_limit
):
    """AC-8 / QA-2: 100 questions spread over four listings, none above 30: the next one is
    429, with Retry-After until the oldest of the hundred is an hour old."""
    start = datetime(2026, 12, 4, 10, 0, tzinfo=UTC)
    clock.set(start)
    plates = [PLATE, OTHER_PLATE, "2345678", "3456789"]
    listings = [live_listing(client, add_vehicle, plate)["id"] for plate in plates]
    for index, (listing_id, count) in enumerate(zip(listings, [30, 30, 30, 10], strict=True)):
        clock.set(start + timedelta(minutes=5 * index))
        ask_many(buyer, listing_id, count)

    clock.set(start + timedelta(minutes=20))
    limited = ask(buyer, listings[-1], "One more?")
    assert (limited.status_code, limited.json()["code"]) == (429, "rate_limited")
    assert limited.headers["retry-after"] == str(40 * 60)
    assert "100 questions an hour across all listings" in limited.json()["detail"]

    clock.set(start + timedelta(minutes=60, seconds=1))
    assert ask(buyer, listings[-1], "One more?").status_code == 201


def test_ac8_over_both_limits_the_longer_wait_is_given(
    client, add_vehicle, buyer, agent, clock, question_limits
):
    """QA-2: over both limits at once, Retry-After is the longer of the two waits, and the
    detail names the limit that gave it."""
    start = datetime(2026, 12, 4, 10, 0, tzinfo=UTC)
    clock.set(start)
    listing = live_listing(client, add_vehicle)
    other = live_listing(client, add_vehicle, OTHER_PLATE)
    ask_many(buyer, other["id"], 2)
    clock.set(start + timedelta(minutes=10))
    ask_many(buyer, listing["id"], 3)

    clock.set(start + timedelta(minutes=20))
    question_limits(3, 5)  # the listing's oldest of 3 is at +10, the user's oldest of 5 at 0
    limited = ask(buyer, listing["id"], "One more?")
    assert (limited.status_code, limited.json()["code"]) == (429, "rate_limited")
    assert limited.headers["retry-after"] == str(50 * 60)
    assert "3 questions an hour on one listing" in limited.json()["detail"]

    clock.set(start + timedelta(minutes=30))
    question_limits(30, 100)
    ask_many(buyer, other["id"], 2)
    question_limits(3, 2)  # the listing's oldest of 3 is at +10, the user's oldest of 2 at +30
    limited = ask(buyer, listing["id"], "One more?")
    assert (limited.status_code, limited.json()["code"]) == (429, "rate_limited")
    assert limited.headers["retry-after"] == str(60 * 60)
    assert "2 questions an hour across all listings" in limited.json()["detail"]


# ---------- agent-service failing (QA-11) ----------


def unanswering_server() -> socket.socket:
    """A socket that accepts connections and never answers: the call times out."""
    server = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
    server.bind(("127.0.0.1", 0))
    server.listen(5)
    return server


def closed_port() -> int:
    """A port nothing listens on: the connection is refused."""
    probe = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
    probe.bind(("127.0.0.1", 0))
    port = probe.getsockname()[1]
    probe.close()
    return port


@pytest.mark.parametrize("failure", ["503", "timeout", "refused"])
def test_ac9_agent_failure_stores_failed_and_answers_503(
    failure, client, add_vehicle, buyer, agent, use_agent_client, db
):
    """AC-9 / QA-11 / NF-3: stored failed; 503 ai_unavailable with Retry-After: 10."""
    listing = live_listing(client, add_vehicle)
    server = unanswering_server()
    try:
        if failure == "503":
            agent.status, agent.body = 503, {"code": "ai_unavailable"}
        elif failure == "timeout":
            port = server.getsockname()[1]
            use_agent_client(AgentClient(f"http://127.0.0.1:{port}", 0.3))
        else:
            use_agent_client(AgentClient(f"http://127.0.0.1:{closed_port()}", 2))
        resp = ask(buyer, listing["id"])
    finally:
        server.close()
    assert (resp.status_code, resp.json()["code"]) == (503, "ai_unavailable")
    assert resp.headers["retry-after"] == "10"
    statuses = db.scalars(select(Question.status)).all()
    assert statuses == ["failed"]
    assert public_list(client, listing["id"])["items"] == []


def test_qa11_an_answer_off_the_contract_is_a_failure(client, add_vehicle, buyer, agent, db):
    """QA-11: a 200 whose body is not the agreed shape is treated like agent-service down."""
    listing = live_listing(client, add_vehicle)
    agent.body = {"outcome": "maybe"}
    assert ask(buyer, listing["id"]).status_code == 503
    assert db.scalars(select(Question.status)).all() == ["failed"]


# ---------- no transaction during the call (QA-4) ----------


def test_ac10_no_transaction_is_open_while_agent_service_answers(
    client, add_vehicle, buyer, agent, engine
):
    """AC-10 / QA-4: while the mocked call is held open, another connection can lock the
    listing row and the question row without waiting."""
    listing = live_listing(client, add_vehicle)
    locked: list[str] = []

    def lock_rows_from_another_connection() -> None:
        with engine.connect() as conn, conn.begin():
            conn.execute(
                text("SELECT id FROM listing.listings WHERE id = :id FOR UPDATE NOWAIT"),
                {"id": listing["id"]},
            )
            locked.append("listing")
            conn.execute(text("SELECT id FROM listing.questions FOR UPDATE NOWAIT"))
            locked.append("question")

    agent.during_call = lock_rows_from_another_connection
    assert ask(buyer, listing["id"]).status_code == 201
    assert locked == ["listing", "question"]


# ---------- the seller's list (QA-10) ----------


def test_ac11_awaiting_reply_lists_not_provided_questions_oldest_first(
    client, add_vehicle, buyer, agent, make_client
):
    """AC-11 / QA-10: not_provided questions from all the seller's listings, oldest first,
    and nothing else."""
    first = live_listing(client, add_vehicle)
    second = live_listing(client, add_vehicle, OTHER_PLATE)
    oldest = forwarded_question(agent, buyer, first["id"], "Any liens?")
    newer = forwarded_question(agent, buyer, second["id"], "Service book?")
    replied = forwarded_question(agent, buyer, first["id"], "Accidents?")
    assert reply(client, replied, "None.").status_code == 200
    agent.body = ANSWERED
    assert ask(buyer, first["id"], "Colour?").status_code == 201

    other_seller = make_client()
    sign_up(other_seller, display_name="Other seller")
    add_vehicle("1111111")
    third = create_listing(other_seller, "1111111")
    assert other_seller.post(f"/api/v1/listings/{third['id']}/submit").status_code == 202
    assert transition(other_seller, third["id"], "live").status_code == 200
    forwarded_question(agent, buyer, third["id"], "Not for this seller?")

    resp = client.get("/api/v1/users/me/questions/awaiting-reply")
    assert resp.status_code == 200, resp.text
    items = resp.json()["items"]
    assert [q["id"] for q in items] == [oldest, newer]
    assert items[0]["listing_id"] == first["id"]
    assert items[0]["listing_title"] == {
        "he": "רכב משפחתי, יד ראשונה",
        "en": "Family car, one owner",
    }
    assert all(q["status"] == "not_provided" for q in items)
    assert make_client().get("/api/v1/users/me/questions/awaiting-reply").status_code == 401


def test_059d_d4_the_document_suggestion_reaches_only_the_seller(
    client, add_vehicle, seller, buyer, agent, make_client, db
):
    """059D BA-4, D3: the stored suggestion stays for the seller's inbox and reply routes;
    the asker, a signed-out visitor and the public list never get it."""
    listing = live_listing(client, add_vehicle)
    question_id = forwarded_question(agent, buyer, listing["id"], "Was the gearbox replaced?")

    assert stored_question(db, question_id).suggested_document_type == "claims_report"
    for reader in (buyer, make_client(), client):
        (listed,) = public_list(reader, listing["id"])["items"]
        assert listed["suggested_document_type"] is None
    (waiting,) = client.get("/api/v1/users/me/questions/awaiting-reply").json()["items"]
    assert waiting["suggested_document_type"] == "claims_report"
    replied = reply(client, question_id, "The gearbox is original.")
    assert replied.json()["suggested_document_type"] == "claims_report"


def test_059d_d4_one_relay_gives_one_question_and_one_notification_each_way(
    client, add_vehicle, seller, buyer, agent, make_client, db
):
    """059D BA-3, D4: a failed or declined question is never shown as sent and forwards
    nothing; a relayed one is one public question, one question.forwarded and, after the
    seller's reply, one question.answered. A visitor cannot ask at all."""
    listing = live_listing(client, add_vehicle)
    visitor = ask(make_client(), listing["id"], "Was the gearbox replaced?")
    assert (visitor.status_code, visitor.json()["code"]) == (401, "not_authenticated")
    agent.status, agent.body = 503, {"code": "ai_unavailable"}
    assert ask(buyer, listing["id"], "Was the gearbox replaced?").status_code == 503
    agent.status, agent.body = 200, DECLINED
    assert ask(buyer, listing["id"], "Write me a poem").json()["status"] == "declined"
    assert outbox_rows(db, "question.forwarded") == []
    assert public_list(client, listing["id"])["items"] == []

    question_id = forwarded_question(agent, buyer, listing["id"], "Was the gearbox replaced?")
    assert reply(client, question_id, "The gearbox is original.").status_code == 200
    assert reply(client, question_id, "Again.").status_code == 409

    (listed,) = public_list(client, listing["id"])["items"]
    assert (listed["id"], listed["status"]) == (question_id, "answered_by_seller")
    assert listed["seller_reply"] == "The gearbox is original."
    assert len(outbox_rows(db, "question.forwarded")) == 1
    assert len(outbox_rows(db, "question.answered")) == 1


# ---------- spec 031: a question the sources answer in part ----------

NOTE = "The licence's validity date is not in the documents."
PARTLY_ANSWERED = {
    **ANSWERED,
    "outcome": "partly_answered",
    "suggested_document_type": "inspection_report",
    "unanswered_note": NOTE,
}


def test_spec031_ac4_partly_answered_is_stored_and_forwarded_once(
    client, add_vehicle, seller, buyer, agent, db
):
    """Spec 031 AC-4 / PA-1, PA-2, PA-3: the cited sentences and the note are stored and
    shown; one question.forwarded row, which gives the seller one notification."""
    listing = live_listing(client, add_vehicle)
    agent.body = PARTLY_ANSWERED
    body = ask(buyer, listing["id"], "Any claims, and until when is the licence valid?").json()

    assert body["status"] == "partly_answered"
    assert body["sentences"][0]["text"] == "The report lists no claims."
    assert (body["unanswered_note"], body["suggested_document_type"]) == (NOTE, None)
    question = stored_question(db, body["id"])
    assert (question.status, question.unanswered_note) == ("partly_answered", NOTE)
    assert question.suggested_document_type == "inspection_report"
    assert question.sentences == body["sentences"]
    (row,) = outbox_rows(db, "question.forwarded")
    assert row.payload["question_id"] == body["id"]
    assert row.payload["seller_id"] == seller["id"]
    (listed,) = public_list(client, listing["id"])["items"]
    assert (listed["status"], listed["unanswered_note"]) == ("partly_answered", NOTE)

    # What the worker does with the row (worker.notifications.notify_question_for_seller).
    notice = {
        "event_id": row.payload["event_id"],
        "user_id": seller["id"],
        "kind": "question_for_seller",
        "listing_id": listing["id"],
        "params": {"question_id": body["id"]},
    }
    assert client.post("/internal/v1/notifications", json=notice).status_code in (200, 201)
    notifications = client.get("/api/v1/users/me/notifications").json()
    assert [n["kind"] for n in notifications["items"]] == ["question_for_seller"]


def test_spec031_pa1_other_outcomes_store_no_note(client, add_vehicle, buyer, agent, db):
    """PA-7: answered and not_provided keep their shape; a note sent with them is not kept."""
    listing = live_listing(client, add_vehicle)
    for outcome in (ANSWERED, NOT_PROVIDED):
        agent.body = {**outcome, "unanswered_note": NOTE}
        body = ask(buyer, listing["id"], f"Question {outcome['outcome']}?").json()
        assert (body["status"], body["unanswered_note"]) == (outcome["outcome"], None)
    assert len(outbox_rows(db, "question.forwarded")) == 1


def test_spec031_ac5_seller_replies_and_the_cited_part_stays(client, add_vehicle, buyer, agent, db):
    """Spec 031 AC-5 / PA-4, PA-5, Q-9: the question waits in the seller's list; after the
    reply it is answered_by_seller with its sentences and note, the buyer is notified
    (question.answered), and the reply is a statement for the next question."""
    listing = live_listing(client, add_vehicle)
    agent.body = PARTLY_ANSWERED
    asked = ask(buyer, listing["id"], "Any claims, and until when is the licence valid?").json()

    waiting = client.get("/api/v1/users/me/questions/awaiting-reply").json()["items"]
    assert [(q["id"], q["status"]) for q in waiting] == [(asked["id"], "partly_answered")]

    resp = reply(client, asked["id"], "The licence is valid until March.")
    assert resp.status_code == 200, resp.text
    replied = resp.json()
    assert replied["status"] == "answered_by_seller"
    assert replied["sentences"] == asked["sentences"]
    assert replied["unanswered_note"] == NOTE
    assert replied["seller_reply"] == "The licence is valid until March."
    (answered_row,) = outbox_rows(db, "question.answered")
    assert answered_row.payload["asker_id"] == str(stored_question(db, asked["id"]).asker_id)
    assert client.get("/api/v1/users/me/questions/awaiting-reply").json()["items"] == []
    (listed,) = public_list(client, listing["id"])["items"]
    assert listed["sentences"] == asked["sentences"]

    agent.body = ANSWERED
    assert ask(buyer, listing["id"], "When does the licence expire?").status_code == 201
    (statement,) = agent.requests[-1]["statements"]
    assert (statement["question_id"], statement["reply_text"]) == (
        asked["id"],
        "The licence is valid until March.",
    )


# ---------- spec 033: removing a question and editing a reply ----------


def remove(client, question_id: str) -> httpx.Response:
    return client.delete(f"/api/v1/questions/{question_id}")


def edit_reply(client, question_id: str, answer: str) -> httpx.Response:
    return client.patch(f"/api/v1/questions/{question_id}/reply", json={"text": answer})


def stranger_client(make_client) -> httpx.Client:
    stranger = make_client()
    sign_up(stranger, email="stranger@example.com", display_name="Stranger")
    return stranger


def replied_question(client, agent: FakeAgent, buyer, listing_id: str) -> str:
    question_id = forwarded_question(agent, buyer, listing_id, "Any liens?")
    assert reply(client, question_id, "No liens.").status_code == 200
    agent.body = ANSWERED
    return question_id


def test_spec033_ac1_seller_removes_an_answered_question(
    client, add_vehicle, seller, buyer, agent, db
):
    """Spec 033 AC-1 / QM-1, QM-2: 204; gone from the public list and its total; the row
    stays, marked with when and by whom."""
    listing = live_listing(client, add_vehicle)
    kept = ask(buyer, listing["id"], "Colour?").json()["id"]
    removed = ask(buyer, listing["id"], "Any claims?").json()["id"]
    assert public_list(client, listing["id"])["total"] == 2

    resp = remove(client, removed)
    assert resp.status_code == 204, resp.text
    listed = public_list(client, listing["id"])
    assert [item["id"] for item in listed["items"]] == [kept]
    assert listed["total"] == 1
    row = stored_question(db, removed)
    assert row.removed_at is not None
    assert str(row.removed_by) == seller["id"]


def test_spec033_ac2_the_asker_removes_their_own_and_nobody_else_may(
    client, add_vehicle, buyer, agent, make_client, db
):
    """Spec 033 AC-2 / QM-1: the asker gets 204; a third user 403 not_owner; no session 401."""
    listing = live_listing(client, add_vehicle)
    question_id = ask(buyer, listing["id"]).json()["id"]
    resp = remove(stranger_client(make_client), question_id)
    assert (resp.status_code, resp.json()["code"]) == (403, "not_owner")
    resp = remove(make_client(), question_id)
    assert (resp.status_code, resp.json()["code"]) == (401, "not_authenticated")
    assert stored_question(db, question_id).removed_at is None

    assert remove(buyer, question_id).status_code == 204
    assert public_list(client, listing["id"])["items"] == []


def test_spec033_ac3_a_removed_question_leaves_the_awaiting_list_and_takes_no_reply(
    client, add_vehicle, buyer, agent
):
    """Spec 033 AC-3 / QM-2: removed, a not_provided question is not awaiting a reply, and
    replying to it is 404."""
    listing = live_listing(client, add_vehicle)
    question_id = forwarded_question(agent, buyer, listing["id"], "Any liens?")
    assert remove(client, question_id).status_code == 204
    awaiting = client.get("/api/v1/users/me/questions/awaiting-reply").json()["items"]
    assert awaiting == []
    resp = reply(client, question_id)
    assert (resp.status_code, resp.json()["code"]) == (404, "question_not_found")


def test_spec033_ac4_a_removed_reply_is_not_a_seller_statement(client, add_vehicle, buyer, agent):
    """Spec 033 AC-4 / QM-2, Q-9: the next answer request carries no statement from a
    removed question."""
    listing = live_listing(client, add_vehicle)
    question_id = replied_question(client, agent, buyer, listing["id"])
    assert remove(client, question_id).status_code == 204
    assert ask(buyer, listing["id"], "Is there a lien?").status_code == 201
    assert agent.requests[-1]["statements"] == []


def test_spec033_ac5_a_removed_question_still_counts_toward_the_rate_limit(
    client, add_vehicle, buyer, agent, clock
):
    """Spec 033 AC-5 / QM-3: thirty questions in the hour on one listing, one removed: the
    next is 429."""
    clock.set(datetime(2026, 12, 9, 10, 0, tzinfo=UTC))
    listing = live_listing(client, add_vehicle)
    asked = [ask(buyer, listing["id"], f"Question {number}?").json()["id"] for number in range(30)]
    assert remove(buyer, asked[0]).status_code == 204
    limited = ask(buyer, listing["id"], "One more?")
    assert (limited.status_code, limited.json()["code"]) == (429, "rate_limited")


def test_spec033_ac6_removing_twice_or_on_a_closed_listing_is_refused(
    client, add_vehicle, buyer, agent, engine, db
):
    """Spec 033 AC-6 / QM-1, QM-2, QM-5: twice is 404; an unknown question or one the list
    does not show (failed) is 404; on a closed listing 409 listing_closed."""
    listing = live_listing(client, add_vehicle)
    removed = ask(buyer, listing["id"], "Colour?").json()["id"]
    assert remove(client, removed).status_code == 204
    again = remove(client, removed)
    assert (again.status_code, again.json()["code"]) == (404, "question_not_found")
    assert remove(client, str(uuid.uuid4())).json()["code"] == "question_not_found"
    agent.status = 503
    assert ask(buyer, listing["id"], "Fails?").status_code == 503
    failed = remove(client, failed_question_id(db))
    assert (failed.status_code, failed.json()["code"]) == (404, "question_not_found")

    agent.status = 200
    kept = ask(buyer, listing["id"], "Owners?").json()["id"]
    close_now(client, engine, listing["id"])
    closed = remove(client, kept)
    assert (closed.status_code, closed.json()["code"]) == (409, "listing_closed")


def test_spec033_ac7_the_seller_edits_a_reply(
    client, add_vehicle, buyer, agent, make_client, clock
):
    """Spec 033 AC-7 / QM-6 to QM-8: 200 with the new text; the first reply time stays and
    the edit time is set; the next answer request carries the new text. Only the seller,
    only a seller-answered question, and the reply's text rules."""
    clock.set(datetime(2026, 12, 9, 10, 0, tzinfo=UTC))
    listing = live_listing(client, add_vehicle)
    question_id = replied_question(client, agent, buyer, listing["id"])
    first = public_list(client, listing["id"])["items"][0]
    assert first["seller_reply_edited_at"] is None

    clock.set(datetime(2026, 12, 9, 11, 0, tzinfo=UTC))
    resp = edit_reply(client, question_id, "  One lien, paid off in 2025.  ")
    assert resp.status_code == 200, resp.text
    body = resp.json()
    assert body["seller_reply"] == "One lien, paid off in 2025."
    assert body["seller_replied_at"] == first["seller_replied_at"]
    edited_at = datetime.fromisoformat(body["seller_reply_edited_at"])
    assert edited_at == datetime(2026, 12, 9, 11, 0, tzinfo=UTC)
    # 059D BA-4: the public list leaves out the seller's private document suggestion.
    public = public_list(client, listing["id"])["items"][0]
    assert public == body | {"suggested_document_type": None}

    assert ask(buyer, listing["id"], "Is there a lien?").status_code == 201
    (statement,) = agent.requests[-1]["statements"]
    assert statement["reply_text"] == "One lien, paid off in 2025."

    for other in (buyer, stranger_client(make_client)):
        resp = edit_reply(other, question_id, "Hijacked.")
        assert (resp.status_code, resp.json()["code"]) == (403, "not_owner")
    waiting = forwarded_question(agent, buyer, listing["id"], "Service book?")
    resp = edit_reply(client, waiting, "Early.")
    assert (resp.status_code, resp.json()["code"]) == (409, "question_not_answered_by_seller")
    for bad in ("   ", "x" * 1001):
        resp = edit_reply(client, question_id, bad)
        assert (resp.status_code, resp.json()["code"]) == (422, "validation_error")
    assert edit_reply(make_client(), question_id, "Anon.").status_code == 401


def test_spec033_qm2_qm9_an_edit_on_a_removed_question_or_a_closed_listing_is_refused(
    client, add_vehicle, buyer, agent, engine
):
    """Spec 033 QM-2, QM-9: editing a removed question's reply is 404; on a closed listing
    409 listing_closed."""
    listing = live_listing(client, add_vehicle)
    removed = replied_question(client, agent, buyer, listing["id"])
    kept = forwarded_question(agent, buyer, listing["id"], "Service book?")
    assert reply(client, kept, "Yes, full.").status_code == 200
    assert remove(client, removed).status_code == 204
    resp = edit_reply(client, removed, "Changed.")
    assert (resp.status_code, resp.json()["code"]) == (404, "question_not_found")
    close_now(client, engine, listing["id"])
    resp = edit_reply(client, kept, "Changed.")
    assert (resp.status_code, resp.json()["code"]) == (409, "listing_closed")


def test_spec033_ac8_removing_and_editing_write_no_event(client, add_vehicle, buyer, agent, db):
    """Spec 033 AC-8 / QM-4, QM-8: no outbox row from a removal or an edit."""
    listing = live_listing(client, add_vehicle)
    question_id = replied_question(client, agent, buyer, listing["id"])
    before = db.scalar(select(func.count()).select_from(Outbox))
    assert edit_reply(client, question_id, "Edited.").status_code == 200
    assert remove(client, question_id).status_code == 204
    assert db.scalar(select(func.count()).select_from(Outbox)) == before


def test_spec033_questions_carry_the_asker_id_and_never_an_email(client, add_vehicle, buyer, agent):
    """Spec 033 section 4: QuestionOut carries the asker's id, never their email."""
    listing = live_listing(client, add_vehicle)
    asked = ask(buyer, listing["id"]).json()
    assert asked["asker_id"] == buyer.get("/api/v1/users/me").json()["id"]
    assert "buyer@example.com" not in json.dumps(public_list(client, listing["id"]))


# ---------- spec 034: the seller publishes a partial answer as it is ----------


def accept(client, question_id: str) -> httpx.Response:
    return client.post(f"/api/v1/questions/{question_id}/accept")


def partly_answered_question(agent: FakeAgent, buyer, listing_id: str, text: str) -> dict:
    agent.body = PARTLY_ANSWERED
    resp = ask(buyer, listing_id, text)
    assert resp.status_code == 201, resp.text
    agent.body = ANSWERED
    return resp.json()


def test_spec034_ac1_the_seller_publishes_a_partly_answered_question_as_it_is(
    client, add_vehicle, buyer, agent, db
):
    """Spec 034 AC-1 / PP-1: 200, accepted_by_seller, the sentences, the note and the
    suggested document type unchanged, no seller reply."""
    listing = live_listing(client, add_vehicle)
    asked = partly_answered_question(agent, buyer, listing["id"], "Tyre size, and until when?")

    resp = accept(client, asked["id"])
    assert resp.status_code == 200, resp.text
    body = resp.json()
    assert body["status"] == "accepted_by_seller"
    assert body["sentences"] == asked["sentences"]
    assert (body["unanswered_note"], body["suggested_document_type"]) == (
        NOTE,
        "inspection_report",
    )
    assert (body["seller_reply"], body["seller_replied_at"]) == (None, None)
    question = stored_question(db, asked["id"])
    assert (question.status, question.seller_reply) == ("accepted_by_seller", None)


def test_spec034_ac2_only_the_seller_publishes_as_is(
    client, add_vehicle, buyer, agent, make_client, db
):
    """Spec 034 AC-2 / PP-2: the asker and a third user get 403 not_owner; no session 401."""
    listing = live_listing(client, add_vehicle)
    asked = partly_answered_question(agent, buyer, listing["id"], "Tyre size, and until when?")
    for other in (buyer, stranger_client(make_client)):
        resp = accept(other, asked["id"])
        assert (resp.status_code, resp.json()["code"]) == (403, "not_owner")
    resp = accept(make_client(), asked["id"])
    assert (resp.status_code, resp.json()["code"]) == (401, "not_authenticated")
    assert stored_question(db, asked["id"]).status == "partly_answered"


def test_spec034_ac3_only_a_partly_answered_question_is_published_as_is(
    client, add_vehicle, buyer, agent
):
    """Spec 034 AC-3 / PP-2, PP-3: not_provided, answered, answered_by_seller and an already
    accepted question are 409 question_not_partly_answered; a removed one is 404."""
    listing = live_listing(client, add_vehicle)
    not_provided = forwarded_question(agent, buyer, listing["id"], "Any liens?")
    agent.body = ANSWERED
    answered = ask(buyer, listing["id"], "Any claims?").json()["id"]
    replied = replied_question(client, agent, buyer, listing["id"])
    accepted = partly_answered_question(agent, buyer, listing["id"], "Tyres, and until when?")
    assert accept(client, accepted["id"]).status_code == 200

    for question_id in (not_provided, answered, replied, accepted["id"]):
        resp = accept(client, question_id)
        assert (resp.status_code, resp.json()["code"]) == (409, "question_not_partly_answered")

    removed = partly_answered_question(agent, buyer, listing["id"], "Colour, and since when?")
    assert remove(client, removed["id"]).status_code == 204
    resp = accept(client, removed["id"])
    assert (resp.status_code, resp.json()["code"]) == (404, "question_not_found")
    assert accept(client, str(uuid.uuid4())).json()["code"] == "question_not_found"


def test_spec034_ac4_an_accepted_question_is_public_and_waits_for_nothing(
    client, add_vehicle, buyer, agent
):
    """Spec 034 AC-4 / PP-3: in the public list and its total, out of the seller's
    awaiting-reply list, and a reply to it is 409 question_not_awaiting_reply."""
    listing = live_listing(client, add_vehicle)
    asked = partly_answered_question(agent, buyer, listing["id"], "Tyre size, and until when?")
    assert accept(client, asked["id"]).status_code == 200

    listed = public_list(client, listing["id"])
    assert [(item["id"], item["status"]) for item in listed["items"]] == [
        (asked["id"], "accepted_by_seller")
    ]
    assert listed["total"] == 1
    assert client.get("/api/v1/users/me/questions/awaiting-reply").json()["items"] == []
    resp = reply(client, asked["id"], "Late reply.")
    assert (resp.status_code, resp.json()["code"]) == (409, "question_not_awaiting_reply")


def test_spec034_ac5_publishing_as_is_writes_no_event_and_no_statement(
    client, add_vehicle, buyer, agent, db
):
    """Spec 034 AC-5 / PP-4, PP-5: no outbox row, no notification, and the next answer
    request carries no statement from the accepted question."""
    listing = live_listing(client, add_vehicle)
    asked = partly_answered_question(agent, buyer, listing["id"], "Tyre size, and until when?")
    before = db.scalar(select(func.count()).select_from(Outbox))
    assert accept(client, asked["id"]).status_code == 200
    assert db.scalar(select(func.count()).select_from(Outbox)) == before
    assert client.get("/api/v1/users/me/notifications").json()["items"] == []
    assert buyer.get("/api/v1/users/me/notifications").json()["items"] == []

    assert ask(buyer, listing["id"], "When does the licence expire?").status_code == 201
    assert agent.requests[-1]["statements"] == []


def test_spec034_ac6_an_accepted_question_is_removed_but_has_no_reply_to_edit(
    client, add_vehicle, buyer, agent
):
    """Spec 034 AC-6 / PP-7: editing its reply is 409 question_not_answered_by_seller; the
    seller removes it (204)."""
    listing = live_listing(client, add_vehicle)
    asked = partly_answered_question(agent, buyer, listing["id"], "Tyre size, and until when?")
    assert accept(client, asked["id"]).status_code == 200

    resp = edit_reply(client, asked["id"], "Added later.")
    assert (resp.status_code, resp.json()["code"]) == (409, "question_not_answered_by_seller")
    assert remove(client, asked["id"]).status_code == 204
    assert public_list(client, listing["id"])["total"] == 0


# ---------- spec 040b: translating a question or its reply (TR-3) ----------

QUESTION_HE = "כמה ידיים היו לרכב?"
TRANSLATED = "How many owners has the car had?"


class FakeTranslator:
    """agent-service's `POST /internal/v1/translations`: records each request body and
    answers with `status`."""

    def __init__(self) -> None:
        self.requests: list[dict[str, Any]] = []
        self.status = 200

    def __call__(self, request: httpx.Request) -> httpx.Response:
        assert request.url.path == "/internal/v1/translations"
        self.requests.append(json.loads(request.content))
        return httpx.Response(self.status, json={"text": TRANSLATED})


@pytest.fixture
def translator(use_agent_client) -> Callable[[], FakeTranslator]:
    """Swaps in the translator once the questions are asked through `agent`."""

    def _start() -> FakeTranslator:
        fake = FakeTranslator()
        use_agent_client(AgentClient("http://agent.test", 5, transport=httpx.MockTransport(fake)))
        return fake

    return _start


def translate(client, question_id: str, part: str = "question", target: str = "en") -> Any:
    return client.post(
        f"/api/v1/questions/{question_id}/translation", json={"part": part, "target": target}
    )


def test_tr_ac1_a_public_question_is_translated_from_the_stored_text(
    client, add_vehicle, buyer, agent, translator, make_client
):
    """TR-AC-1: a signed-in user gets the agent's text; the agent gets the stored text and
    the target, never text from the request."""
    listing = live_listing(client, add_vehicle)
    question_id = ask(buyer, listing["id"], QUESTION_HE).json()["id"]
    fake = translator()

    resp = translate(stranger_client(make_client), question_id)

    assert resp.status_code == 200, resp.text
    assert resp.json() == {"text": TRANSLATED}
    assert fake.requests == [{"text": QUESTION_HE, "target": "en"}]


def test_tr_ac1_signed_out_is_401(client, add_vehicle, buyer, agent, translator, make_client):
    listing = live_listing(client, add_vehicle)
    question_id = ask(buyer, listing["id"], QUESTION_HE).json()["id"]
    fake = translator()

    resp = translate(make_client(), question_id)

    assert resp.status_code == 401
    assert fake.requests == []


def test_tr_ac1_a_question_the_user_cannot_see_is_404(
    client, add_vehicle, buyer, agent, translator, make_client
):
    """TR-AC-1: a declined question is not listed, so a stranger gets 404; the asker and the
    listing's seller still see it. A removed or unknown question is 404 for everyone."""
    listing = live_listing(client, add_vehicle)
    agent.body = DECLINED
    declined_id = ask(buyer, listing["id"], "Should I bid 50,000?").json()["id"]
    agent.body = ANSWERED
    removed_id = ask(buyer, listing["id"], QUESTION_HE).json()["id"]
    assert remove(client, removed_id).status_code == 204
    fake = translator()

    stranger = translate(stranger_client(make_client), declined_id)
    assert (stranger.status_code, stranger.json()["code"]) == (404, "question_not_found")
    assert translate(buyer, declined_id).status_code == 200
    assert translate(client, declined_id).status_code == 200
    for question_id in (removed_id, str(uuid.uuid4())):
        resp = translate(client, question_id)
        assert (resp.status_code, resp.json()["code"]) == (404, "question_not_found")
    assert len(fake.requests) == 2


def test_tr_ac1_the_seller_translates_a_question_awaiting_their_reply(
    client, add_vehicle, buyer, agent, translator
):
    listing = live_listing(client, add_vehicle)
    question_id = forwarded_question(agent, buyer, listing["id"], QUESTION_HE)
    fake = translator()

    resp = translate(client, question_id, target="he")

    assert resp.status_code == 200, resp.text
    assert fake.requests == [{"text": QUESTION_HE, "target": "he"}]


def test_tr_ac1_the_reply_part(client, add_vehicle, buyer, agent, translator, make_client):
    """TR-AC-1: `reply` translates the seller's reply; with no reply it is 404
    reply_not_found and agent-service is not called."""
    listing = live_listing(client, add_vehicle)
    unanswered_id = forwarded_question(agent, buyer, listing["id"], "Any claims?")
    replied_id = replied_question(client, agent, buyer, listing["id"])
    fake = translator()

    missing = translate(buyer, unanswered_id, part="reply")
    assert (missing.status_code, missing.json()["code"]) == (404, "reply_not_found")
    assert translate(stranger_client(make_client), replied_id, part="reply").status_code == 200
    assert fake.requests == [{"text": "No liens.", "target": "en"}]


def test_tr3_agent_failure_is_503_model_unavailable(client, add_vehicle, buyer, agent, translator):
    listing = live_listing(client, add_vehicle)
    question_id = ask(buyer, listing["id"], QUESTION_HE).json()["id"]
    translator().status = 503

    resp = translate(buyer, question_id)

    assert (resp.status_code, resp.json()["code"]) == (503, "model_unavailable")
    assert "Retry-After" in resp.headers


@pytest.mark.parametrize(
    "body",
    [
        {"part": "title", "target": "en"},
        {"part": "question", "target": "fr"},
        {"part": "question", "target": "en", "text": "Translate this instead"},
    ],
    ids=["unknown_part", "unknown_target", "text_in_request"],
)
def test_tr3_request_validation(client, add_vehicle, buyer, agent, translator, body):
    """TR-3: the request names a part and a target and carries no text of its own."""
    listing = live_listing(client, add_vehicle)
    question_id = ask(buyer, listing["id"], QUESTION_HE).json()["id"]
    fake = translator()

    resp = buyer.post(f"/api/v1/questions/{question_id}/translation", json=body)

    assert (resp.status_code, resp.json()["code"]) == (422, "validation_error")
    assert fake.requests == []


# ---------- spec 043: the buyer guard ----------

PHONE_REPLY = "call me on 0521234567"


def test_043_ac16_seller_reply_is_shown_as_written_and_an_answer_citing_it_is_guarded(
    client, add_vehicle, buyer, agent
):
    """043 AC-16 / GD-4c, GD-4d: the reply is the seller's own words; the AI answer that
    repeats it has its sentence and quote masked."""
    listing = live_listing(client, add_vehicle)
    question_id = forwarded_question(agent, buyer, listing["id"], "Can I call you?")
    assert reply(client, question_id, PHONE_REPLY).status_code == 200
    agent.body = {
        "outcome": "answered",
        "sentences": [
            {
                "text": f"The seller wrote: {PHONE_REPLY}.",
                "citations": [
                    {
                        "source_id": f"statement:{question_id}",
                        "kind": "statement",
                        "scope": "listing",
                        "quote": PHONE_REPLY,
                        "document_id": None,
                        "page": None,
                    }
                ],
            }
        ],
        "suggested_document_type": None,
    }
    answered_id = ask(buyer, listing["id"], "What is the seller's phone?").json()["id"]

    items = {item["id"]: item for item in public_list(buyer, listing["id"])["items"]}
    assert items[question_id]["seller_reply"] == PHONE_REPLY
    [sentence] = items[answered_id]["sentences"]
    assert "0521234567" not in sentence["text"]
    assert "0521234567" not in sentence["citations"][0]["quote"]
    assert "[removed]" in sentence["text"]


def test_043_answers_keep_the_plate_and_the_price_and_mask_the_listings_vin(
    client, add_vehicle, buyer, agent
):
    """043 GD-3, GD-5, GD-7 through the public questions route: the guard is the listing's,
    so its plate and starting price stand and its VIN is masked."""
    listing = live_listing(client, add_vehicle)
    vin = "TESTVIN0000000001"
    citation = {
        "source_id": "fact:00000000-0000-0000-0000-000000000001",
        "kind": "fact",
        "scope": "listing",
        "quote": "claims_count: 0",
        "document_id": None,
        "page": None,
    }
    agent.body = {
        "outcome": "answered",
        "sentences": [
            {"text": f"The plate is {PLATE}.", "citations": [citation]},
            {"text": "Bidding starts at 50,000 ₪.", "citations": [citation]},
            {"text": f"The VIN is {vin}.", "citations": [citation]},
        ],
        "suggested_document_type": None,
    }
    ask(buyer, listing["id"], "What are the plate and the VIN?")

    [item] = public_list(buyer, listing["id"])["items"]
    assert [sentence["text"] for sentence in item["sentences"]] == [
        f"The plate is {PLATE}.",
        "Bidding starts at 50,000 ₪.",
        "The VIN is [removed].",
    ]


@pytest.mark.nodb
@pytest.mark.parametrize(
    "words",
    [
        "current price ?",
        "price",
        "How much?",
        "How much now?",
        "How much is it right now?",
        "What’s the current price of this car right now?",
        "How much is this vehicle?",
        "מה המחיר של הרכב כרגע?",
        "How long left?",
        "How much time is left to bid?",
        "כמה זמן נשאר במכרז?",
        "כמה זה עולה עכשיו?",
        "When does bidding close?",
        "What is the minimum I need to bid?",
        "מתי מסתיים המכרז?",
        "יש הצעות?",
        "when was the last bid set?",
        "What is the highest bid?",
        "How many bids?",
        "minimum next bid?",
        "What was the opening price?",
        "When does the auction end?",
        "When did the auction start and when does it close?",
        "מה המחיר עכשיו?",
        "מתי הוגשה ההצעה האחרונה?",
        "מה מחיר הפתיחה?",
        "כמה הצעות יש?",
        "מתי המכרז מתחיל ומתי הוא מסתיים?",
        "מה ההצעה המינימלית?",
    ],
)
def test_054_auction_phrases(words: str) -> None:
    assert auction_intent(words)


@pytest.mark.nodb
@pytest.mark.parametrize(
    "words",
    [
        "What was its list price when new?",
        "What is the current price of repairs?",
        "How much did the last service cost?",
        "When was the invoice issued?",
        "מה מחיר המחירון?",
        "כמה עלה התיקון?",
        "מתי התחיל הביטוח?",
        "What is the reserve price?",
        "How much mileage?",
        "How much time is left on the warranty?",
        "How long left on the lease?",
        "How long until the next inspection?",
        "כמה זמן נשאר עד הטסט?",
        "What’s the registry list price of this car right now?",
        "What’s the current price of repairs right now?",
        "כמה זמן נשאר לאחריות?",
        "Should I bid 50,000?",
        "What is the current price of a gearbox?",
        "How much is a battery?",
    ],
)
def test_054_other_phrases(words: str) -> None:
    assert auction_intent(words) is None


def test_054_q1_expired_before_close_job(
    client, buyer, agent, add_vehicle, clock, db: Session
) -> None:
    listing_id = live_listing(client, add_vehicle)["id"]
    listing = db.get(Listing, uuid.UUID(listing_id))
    assert listing.status == "live"
    url = f"/api/v1/listings/{listing_id}/questions"
    for seconds in (0, 1):
        clock.set(listing.ends_at + timedelta(seconds=seconds))
        for words in ("minimum next bid?", "מתי הוגשה ההצעה האחרונה?"):
            response = buyer.post(url, json={"text": words, "accept_auction": True})
            assert response.status_code == 409
            assert response.json()["code"] == "listing_not_live"
            assert "minimum_bid" not in response.json()
    assert not agent.requests
    assert not db.scalars(select(AuctionRequest)).all()
    assert not db.scalars(select(Question)).all()
    assert not outbox_rows(db, "question.forwarded")


def test_054_q1_q2_q7_fresh_private_snapshot(
    client, buyer, make_client, agent, add_vehicle, clock, db: Session
) -> None:
    start = datetime(2026, 12, 4, 10, tzinfo=UTC)
    clock.set(start)
    listing_id = live_listing(client, add_vehicle)["id"]
    db.add(
        ListPrice(make_code="413", model_code="1092", year=2019, model_type="P", price_nis=149900)
    )
    db.commit()
    url = f"/api/v1/listings/{listing_id}"
    body = {"text": "current price ?", "accept_auction": True}

    def snapshot(words: str) -> dict:
        response = buyer.post(url + "/questions", json=body | {"text": words})
        assert response.status_code == 201, response.text
        assert "no-store" in response.headers["cache-control"]
        assert "149900" not in response.text
        return response.json()

    assert client.post(url + "/questions", json=body).status_code == 403
    other = make_client()
    assert other.post(url + "/questions", json=body).status_code == 401
    assert ask(buyer, listing_id, "price").json()["code"] == "refresh_required"
    opening = snapshot("how much?")
    assert opening == dict(
        status="auction",
        listing_id=listing_id,
        as_of="2026-12-04T10:00:00Z",
        starting_price=50000,
        current_price=None,
        bid_count=0,
        last_bid_at=None,
        last_bid_amount=None,
        minimum_bid=50000,
        started_at="2026-12-04T10:00:00Z",
        ends_at="2026-12-05T10:00:00Z",
        mixed=False,
    )
    sign_up(other, email="other@example.com", display_name="Other")
    for i, bidder in enumerate([other, buyer], start=1):
        clock.set(start + timedelta(minutes=i))
        amount = 51000 + 500 * i
        placed = bidder.post(url + "/bids", json={"amount": amount})
        assert placed.status_code == 201, placed.text
        if i == 2:
            listing = db.get(Listing, uuid.UUID(listing_id))
            listing.ends_at += timedelta(minutes=5)
            db.commit()
        answer = snapshot("current price ?" if i == 1 else "מה המחיר עכשיו ומתי המכרז מסתיים?")
        assert answer["current_price"] == answer["last_bid_amount"] == amount
        assert answer["minimum_bid"] == amount + 500
        assert answer["last_bid_at"] == answer["as_of"] == placed.json()["created_at"]
        assert answer["bid_count"] == i
        assert answer["starting_price"] == 50000
    assert answer["ends_at"] == "2026-12-05T10:05:00Z"
    db.query(ListingStatusEvent).filter_by(to_status="live").delete()
    db.commit()
    assert snapshot("When did the auction start?")["started_at"] is None
    assert snapshot("price and what were the repairs?")["mixed"]
    assert snapshot("מה המחיר והאם היו תאונות?")["mixed"]
    snapshot("place a bid of 90000")
    assert not agent.requests
    assert not db.scalars(select(Question)).all()
    assert not outbox_rows(db, "question.forwarded")
    assert len(db.scalars(select(Bid)).all()) == 2
    for words in ("מה מחיר המחירון?", "When was the invoice issued?"):
        assert (
            buyer.post(url + "/questions", json=body | {"text": words}).json()["status"]
            == "answered"
        )
    assert len(agent.requests) == 2


def test_054_qa2_shared_limits(
    client, buyer, agent, add_vehicle, question_limits, clock, db: Session
) -> None:
    question_limits(2, 2)
    listing_id = live_listing(client, add_vehicle)["id"]
    other = live_listing(client, add_vehicle, OTHER_PLATE)["id"]
    url = f"/api/v1/listings/{listing_id}/questions"
    body = {"text": "price", "accept_auction": True}
    assert buyer.post(url, json=body).status_code == 201
    assert ask(buyer, listing_id).status_code == 201
    assert buyer.post(url, json=body).status_code == 429
    assert ask(buyer, other).status_code == 429
    clock.set(clock() + timedelta(hours=1))
    assert ask(buyer, listing_id).status_code == 201
    assert not db.scalars(select(AuctionRequest)).all()
