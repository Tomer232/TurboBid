"""Spec 063B: the model catalog facts a question is sent with, and what is stored of them.

B1 same-name variants (P and M) with a positive, a negative and a missing roof flag, the exact
key and stable ids, persisted readback and citations that survive a catalog refresh, and no
seller contact for an answered question. B3 the access matrix for the catalog path. Catalog
rows are made up and go through the real loader (catalog_evidence_testkit); agent-service is
the scripted fake at the HTTP boundary.
"""

from __future__ import annotations

import uuid
from typing import Any

import httpx
import pytest
from catalog_evidence_testkit import car_card, complete_row, copy_listing, source_header
from listing.agent_client import AgentClient
from listing.catalog_facts import (
    CATALOG_FACT_NAMESPACE,
    LISTED_TOPICS,
    listed_catalog_keys,
    listed_topic,
    question_catalog_keys,
)
from listing.models import Fact, Listing, Outbox, Question
from listing.schemas import ContextCatalog
from listing_testkit import make_live, sign_up
from registry_testkit import load
from sqlalchemy import select
from sqlalchemy.orm import Session
from tb_common.vehicle_catalog import vehicle_catalog
from test_questions import FakeAgent

ROOF = "catalog.halon_bagg_ind"
ROOF_EN = "The registry lists Sunroof (roof window) for this model and year."
PRIVATE_P, COMMERCIAL_M = "7101", "7102"


@pytest.fixture
def agent(app) -> Any:
    fake = FakeAgent()
    original = app.state.agent_client
    app.state.agent_client = AgentClient(
        "http://agent.test", 5, transport=httpx.MockTransport(fake)
    )
    yield fake
    app.state.agent_client = original


@pytest.fixture
def template(client, add_vehicle) -> str:
    sign_up(client, display_name="Seller")
    add_vehicle("1234567")
    return make_live(client, "1234567")["id"]


@pytest.fixture
def buyer(make_client) -> httpx.Client:
    buyer_client = make_client()
    sign_up(buyer_client, email="buyer-063b@example.com", display_name="Buyer")
    return buyer_client


def load_catalog(engine, registry_files, rows: list[dict[str, str]]) -> None:
    registry_files.replace("model_specs", rows, header=source_header())
    load(engine, registry_files, ["model_specs"])


def roof_rows(private: str, commercial: str) -> list[dict[str, str]]:
    """Two keys with the same make, model code, year and commercial name, apart only in the
    vehicle type, with different roof flags."""
    return [
        complete_row(PRIVATE_P, halon_bagg_ind=private, sug_degem="P"),
        complete_row(COMMERCIAL_M, halon_bagg_ind=commercial, sug_degem="M"),
    ]


def listing_for(engine, template: str, model_code: str, model_type: str) -> str:
    return str(copy_listing(engine, template, car_card(model_code, model_type=model_type)))


def ask(client, listing_id: str, text: str) -> httpx.Response:
    return client.post(f"/api/v1/listings/{listing_id}/questions", json={"text": text})


def sent_facts(agent: FakeAgent, name: str) -> list[dict[str, Any]]:
    return [fact for fact in agent.requests[-1]["facts"] if fact["name"] == name]


def cited_answer(fact_id: str, quote: str = ROOF_EN) -> dict[str, Any]:
    citation = {
        "source_id": f"fact:{fact_id}",
        "kind": "fact",
        "scope": "model",
        "quote": quote,
        "document_id": None,
        "page": None,
    }
    return {
        "outcome": "answered",
        "sentences": [{"text": quote, "citations": [citation]}],
        "suggested_document_type": None,
    }


# ---------- B1 ----------


@pytest.mark.parametrize(
    ("private", "commercial", "expected_p", "expected_m"),
    [("1", "0", True, False), ("0", "1", False, True), ("", "1", None, True)],
    ids=["p_positive", "p_negative", "p_missing"],
)
def test_b1_same_name_variants_send_their_own_roof_flag(
    client,
    engine,
    registry_files,
    template,
    buyer,
    agent,
    private,
    commercial,
    expected_p,
    expected_m,
):
    load_catalog(engine, registry_files, roof_rows(private, commercial))
    for model_code, model_type, expected in (
        (PRIVATE_P, "P", expected_p),
        (COMMERCIAL_M, "M", expected_m),
    ):
        listing_id = listing_for(engine, template, model_code, model_type)

        assert ask(buyer, listing_id, "Does this Polo GTI have a sunroof?").status_code == 201

        roof = sent_facts(agent, ROOF)
        if expected is None:
            assert roof == []
            continue
        (fact,) = roof
        assert fact["value"] is expected
        assert fact["source"] == "registry"
        assert fact["catalog"]["source_field"] == "halon_bagg_ind"
        assert fact["catalog"]["explicit"] is True
        assert fact["catalog"]["revision"] == vehicle_catalog().revision


def test_b1_the_catalog_fact_id_is_stable_and_follows_the_evidence(
    client, engine, registry_files, template, buyer, agent
):
    load_catalog(engine, registry_files, roof_rows("1", "0"))
    listing_id = listing_for(engine, template, PRIVATE_P, "P")
    other_id = listing_for(engine, template, PRIVATE_P, "P")

    ask(buyer, listing_id, "Does it have a sunroof?")
    first = sent_facts(agent, ROOF)[0]["id"]
    ask(buyer, listing_id, "Does it have a sunroof?")
    again = sent_facts(agent, ROOF)[0]["id"]
    ask(buyer, other_id, "Does it have a sunroof?")
    other_listing = sent_facts(agent, ROOF)[0]["id"]
    load_catalog(engine, registry_files, roof_rows("0", "0"))
    ask(buyer, listing_id, "Does it have a sunroof?")
    refreshed = sent_facts(agent, ROOF)[0]

    assert first == again
    assert other_listing != first
    assert refreshed["value"] is False and refreshed["id"] != first
    assert uuid.UUID(first).version == 5


def test_b1_answer_is_stored_as_cited_and_its_quote_survives_a_catalog_refresh(
    client, engine, registry_files, template, buyer, agent, db: Session
):
    """The stored quote names the registry and the model scope on its own; no fact row is
    written for it, and a later catalog value does not rewrite it. No seller event."""
    load_catalog(engine, registry_files, roof_rows("1", "0"))
    listing_id = listing_for(engine, template, PRIVATE_P, "P")
    agent.during_call = lambda: setattr(
        agent, "body", cited_answer(sent_facts(agent, ROOF)[0]["id"])
    )

    asked = ask(buyer, listing_id, "Does this Polo GTI have a sunroof?")
    load_catalog(engine, registry_files, roof_rows("0", "0"))
    listed = client.get(f"/api/v1/listings/{listing_id}/questions").json()["items"]

    assert asked.status_code == 201, asked.text
    assert asked.json()["status"] == "answered"
    (stored,) = listed
    (citation,) = stored["sentences"][0]["citations"]
    assert citation["quote"] == ROOF_EN
    assert citation["scope"] == "model"
    fact_id = uuid.UUID(citation["source_id"].removeprefix("fact:"))
    assert db.get(Fact, fact_id) is None
    assert db.scalars(select(Outbox).where(Outbox.event_type == "question.forwarded")).all() == []
    question = db.get(Question, uuid.UUID(stored["id"]))
    assert question.sentences[0]["citations"][0]["quote"] == ROOF_EN


def test_b1_a_question_naming_no_field_gets_the_compact_known_list(
    client, engine, registry_files, template, buyer, agent
):
    load_catalog(engine, registry_files, roof_rows("1", "0"))
    listing_id = listing_for(engine, template, PRIVATE_P, "P")

    ask(buyer, listing_id, "What driver assistance does it have?")

    catalog = [fact for fact in agent.requests[-1]["facts"] if "catalog" in fact]
    policies = {fact["catalog"]["policy"] for fact in catalog}
    assert sent_facts(agent, ROOF)[0]["value"] is True
    assert policies <= {"B", "N", "T"}
    assert not any(fact["catalog"]["explicit"] for fact in catalog)
    assert {fact["name"] for fact in catalog} >= {"safety.lane_keeping", "safety.abs"}


def test_b1_the_compact_list_is_grouped_by_topic_and_adds_nothing_to_each_fact(
    client, engine, registry_files, template, buyer, agent
):
    load_catalog(engine, registry_files, roof_rows("1", "0"))
    listing_id = listing_for(engine, template, PRIVATE_P, "P")

    ask(buyer, listing_id, "What driver assistance does it have?")

    catalog = [fact for fact in agent.requests[-1]["facts"] if "catalog" in fact]
    topics = [listed_topic(fact["name"]) for fact in catalog]
    assert topics == sorted(topics) and len(set(topics)) > 1
    assert all(set(fact["catalog"]) == set(ContextCatalog.model_fields) for fact in catalog)


def test_b1_every_topic_names_listed_fields_only_once():
    listed = set(listed_catalog_keys())
    named = [key for topic in LISTED_TOPICS for key in topic]
    assert len(named) == len(set(named)) and set(named) <= listed


def test_b1_a_report_field_is_sent_only_when_named(
    client, engine, registry_files, template, buyer, agent
):
    load_catalog(engine, registry_files, roof_rows("1", "0"))
    listing_id = listing_for(engine, template, PRIVATE_P, "P")

    ask(buyer, listing_id, "Is an alcolock installed?")
    named = sent_facts(agent, "catalog.alco_lock")
    ask(buyer, listing_id, "Any issues to know about?")
    unnamed = sent_facts(agent, "catalog.alco_lock")

    assert [fact["value"] for fact in named] == [True]
    assert named[0]["catalog"]["policy"] == "R"
    assert unnamed == []


def test_b1_a_stored_registry_fact_with_the_same_value_keeps_its_id(
    client, engine, registry_files, buyer, agent, db: Session, add_vehicle
):
    """A verified registry fact the catalog repeats is reused, not sent twice."""
    load_catalog(engine, registry_files, roof_rows("1", "0"))
    sign_up(client, display_name="Seller")
    add_vehicle("1234567")
    listing_id = make_live(client, "1234567")["id"]
    listing_uuid = uuid.UUID(listing_id)
    seats = db.scalar(select(Fact).where(Fact.listing_id == listing_uuid, Fact.name == "seats"))
    listing = db.get(Listing, listing_uuid)
    listing.car = {**car_card(PRIVATE_P), **{"seats": seats.value if seats else None}}
    listing.car_year = 2021
    if seats is None:
        db.add(
            Fact(
                id=uuid.uuid4(),
                listing_id=listing_uuid,
                source="registry",
                name="seats",
                value=5,
                status="verified",
                as_of=listing.created_at.date(),
            )
        )
    else:
        seats.value = 5
    db.commit()

    ask(buyer, listing_id, "How many seats does it have?")

    (sent,) = sent_facts(agent, "seats")
    stored = db.scalar(select(Fact).where(Fact.listing_id == listing_uuid, Fact.name == "seats"))
    assert sent["id"] == str(stored.id)
    assert sent["catalog"]["key"] == "seats"


def test_b1_paired_installation_sources_come_with_their_system():
    keys = question_catalog_keys("Who installed the lane warning?")
    assert "safety.lane_departure_warning" in keys
    assert "catalog.bakarat_stiya_menativ_makor_hatkana" in keys
    assert set(question_catalog_keys("Does it have an opening roof?")) >= {ROOF, "body_type"}
    assert question_catalog_keys("Does it have one?") == []
    assert CATALOG_FACT_NAMESPACE.version == 4


# ---------- B3: access on the catalog path ----------


def test_b3_guest_seller_and_closed_listing_never_reach_the_assistant(
    client, engine, registry_files, template, agent, make_client
):
    load_catalog(engine, registry_files, roof_rows("1", "0"))
    listing_id = listing_for(engine, template, PRIVATE_P, "P")

    guest = ask(make_client(), listing_id, "Does it have a sunroof?")
    seller = ask(client, listing_id, "Does it have a sunroof?")

    assert (guest.status_code, guest.json()["code"]) == (401, "not_authenticated")
    assert (seller.status_code, seller.json()["code"]) == (403, "own_listing")
    with Session(engine) as db:
        db.get(Listing, uuid.UUID(listing_id)).status = "closed"
        db.commit()
    buyer = make_client()
    sign_up(buyer, email="late-063b@example.com", display_name="Late")
    closed = ask(buyer, listing_id, "Does it have a sunroof?")
    assert (closed.status_code, closed.json()["code"]) == (409, "listing_not_live")
    assert agent.requests == []


@pytest.mark.parametrize(
    ("status", "body"),
    [(503, {"code": "ai_unavailable"}), (200, {"outcome": "answered"}), (200, {"nonsense": 1})],
    ids=["unavailable", "answered_without_sentences", "malformed"],
)
def test_b3_a_failed_or_malformed_answer_is_retryable_and_never_sent_to_the_seller(
    client, engine, registry_files, template, buyer, agent, db: Session, status, body
):
    load_catalog(engine, registry_files, roof_rows("1", "0"))
    listing_id = listing_for(engine, template, PRIVATE_P, "P")
    agent.status, agent.body = status, body

    resp = ask(buyer, listing_id, "Does it have a sunroof?")

    assert resp.status_code == 503, resp.text
    assert resp.json()["code"] == "ai_unavailable"
    assert resp.headers["Retry-After"]
    (question,) = db.scalars(
        select(Question).where(Question.listing_id == uuid.UUID(listing_id))
    ).all()
    assert question.status == "failed"
    assert db.scalars(select(Outbox).where(Outbox.event_type == "question.forwarded")).all() == []
