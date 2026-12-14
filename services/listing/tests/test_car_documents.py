"""Spec 047: buyers and the assistant see car documents only (SC-1 to SC-4, AC-1 to AC-6).

agent-service is not called: the answer request is built directly (NF-34). Postgres is real.
"""

from __future__ import annotations

import json
import uuid

import pytest
from car_documents_testkit import add_car_and_check_only_documents
from find_testkit import live_car
from listing.answer_context import answer_request
from listing.models import CAR_DOCUMENT_TYPES, Badge, DocumentType, Listing, Question
from listing_testkit import sign_up
from sqlalchemy import select
from sqlalchemy.orm import Session

PLATE = "1000047"
CHECK_ONLY_TYPES = {"insurance_policy", "claims_report", "other"}


@pytest.fixture
def listing_id(client, engine, add_vehicle) -> str:
    sign_up(client, display_name="Seller")
    return live_car(client, engine, add_vehicle, PLATE, badges={"seller": "green", "car": "green"})


def test_ac1_the_answer_request_holds_car_documents_only(listing_id: str, db: Session) -> None:
    """047 AC-1 / SC-2: the invoice's facts and revision only; registry facts, badges and
    statements are sent as before."""
    evidence = add_car_and_check_only_documents(db, listing_id)
    listing = db.get(Listing, uuid.UUID(listing_id))
    question = Question(id=uuid.uuid4(), text="Was it serviced?", language="en")

    sent = answer_request(db, listing, question, stale_days=3).model_dump(mode="json")

    assert sent["listing"]["document_revisions"] == {evidence.invoice: None}
    document_facts = [fact for fact in sent["facts"] if fact["source"] == "document"]
    assert document_facts == [
        {
            "id": evidence.invoice_fact,
            "source": "document",
            "name": "service_visit.1.odometer",
            "value": 82000,
            "as_of": "2026-11-30",
            "document_id": evidence.invoice,
            "document_type": "garage_invoice",
            "quote": "Odometer 82000",
            "page": 1,
        }
    ]
    assert "registry" in {fact["source"] for fact in sent["facts"]}
    assert [badge["badge"] for badge in sent["badges"]] == ["seller", "car"]
    car = sent["badges"][1]
    assert [reason["rule_id"] for reason in car["reasons"]] == [
        "car.claims_found",
        "car.not_enough_shown",
    ]
    assert sent["statements"] == []
    flat = json.dumps(sent)
    assert not [hidden for hidden in evidence.hidden_ids if hidden in flat]
    assert not [quote for quote in evidence.hidden_quotes if quote in flat]


def test_ac3_buyers_see_the_invoice_and_the_seller_sees_all_four(
    client, make_client, listing_id: str, db: Session
) -> None:
    """047 AC-3 / SC-3: a signed-out and a signed-in buyer read one document, the invoice,
    and no id or quote of the other three anywhere; the seller reads all four."""
    evidence = add_car_and_check_only_documents(db, listing_id)
    signed_in = make_client()
    sign_up(signed_in, email="buyer@example.com", display_name="Buyer")

    for buyer in (make_client(), signed_in):
        response = buyer.get(f"/api/v1/listings/{listing_id}")
        assert response.status_code == 200, response.text
        assert [document["id"] for document in response.json()["documents"]] == [evidence.invoice]
        assert not [hidden for hidden in evidence.hidden_ids if hidden in response.text]
        assert not [quote for quote in evidence.hidden_quotes if quote in response.text]

    seller = client.get(f"/api/v1/listings/{listing_id}").json()
    assert {document["document_type"] for document in seller["documents"]} == {
        "garage_invoice",
        *CHECK_ONLY_TYPES,
    }


def test_ac5_reasons_stay_without_their_check_only_sources(
    client, make_client, listing_id: str, db: Session
) -> None:
    """047 AC-5 / SC-4: the buyer keeps every reason with its params, minus the claims
    report's id and facts; colours and coverage are the stored ones; the seller's view keeps
    every source."""
    evidence = add_car_and_check_only_documents(db, listing_id)
    stored = {
        badge.badge: (badge.colour, badge.coverage)
        for badge in db.scalars(select(Badge).where(Badge.listing_id == uuid.UUID(listing_id)))
    }

    public = make_client().get(f"/api/v1/listings/{listing_id}").json()

    seller_badge, car = public["badges"]
    assert seller_badge["reasons"][0]["fact_ids"] == [evidence.invoice_fact]
    assert [(reason["rule_id"], reason["fact_ids"]) for reason in car["reasons"]] == [
        ("car.claims_found", []),
        ("car.not_enough_shown", []),
    ]
    assert car["reasons"][0]["params"] == {
        "document_type": "claims_report",
        "issue_date": "2026-11-30",
    }
    assert car["reasons"][1]["params"] == {"from": "2024-01-01", "to": "2026-11-30"}
    assert {badge["badge"]: (badge["colour"], badge["coverage"]) for badge in public["badges"]} == (
        stored
    )
    seller_car = client.get(f"/api/v1/listings/{listing_id}").json()["badges"][1]
    assert seller_car["reasons"][0]["params"]["document_id"] in evidence.hidden_ids
    assert seller_car["reasons"][0]["fact_ids"]


@pytest.mark.nodb
@pytest.mark.parametrize("document_type", list(DocumentType))
def test_ac6_every_document_type_is_one_kind(document_type: DocumentType) -> None:
    """047 AC-6 / SC-1: each type is a car document or check-only. A new type fails here
    until it is placed in one of the two lists."""
    is_car = document_type in CAR_DOCUMENT_TYPES
    is_check_only = document_type.value in CHECK_ONLY_TYPES
    assert is_car != is_check_only
