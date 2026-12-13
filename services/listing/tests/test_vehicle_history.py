"""051b B1–B5. Exercise the real listing, document and outbox transactions."""

from collections.abc import Callable, Iterator
from dataclasses import replace
from datetime import UTC, date, datetime, timedelta
from typing import Any
from uuid import UUID, uuid4

import pytest
from agent.tracing import Tracer
from agent_testkit import FakeLangfuse, FakeMessage
from disclosure_testkit import BASICS, claim, inputs
from document_flow_testkit import migrated_agent_database, running_agent
from fastapi import FastAPI
from fastapi.testclient import TestClient
from listing import history_store
from listing.answer_context import answer_request
from listing.disclosure import evaluate_disclosure
from listing.history_corrections import Correction, InvalidCorrection, correct_history
from listing.history_events import Event
from listing.listings import load_for_update
from listing.mcp_results import listing_detail
from listing.models import Badge, Fact, Listing, Outbox, Question, Vehicle
from listing.schemas import AnswerRequest, ListingDetailOut
from listing.vehicle_history import HistoryEvaluation, evaluate_history
from listing_testkit import (
    FakeClock,
    add_document,
    create_listing,
    dashboard_photo,
    pdf_bytes,
    sign_up,
    transition,
)
from sqlalchemy import select, text
from sqlalchemy.exc import OperationalError
from sqlalchemy.orm import Session

VIN = "X" * 17
NOW = datetime(2026, 12, 12, 9, tzinfo=UTC)
DAY = date(2022, 4, 2)
SCOPE = "service_visit.1.repair_scope"
REPAIR = {"vin": VIN, "service_visit.1.date": DAY.isoformat(), SCOPE: "significant"}


@pytest.fixture
def genuine(app: FastAPI, db: Session, clock: FakeClock) -> Iterator[None]:
    clock.set(NOW)
    original = app.state.settings
    settings = replace(original, history_origin="genuine", history_key_v1="k" * 32)
    app.state.settings = settings
    db.info["settings"] = settings
    yield
    app.state.settings = original


def reading(document: str, fields: dict, kind: str = "garage_invoice") -> dict:
    return {
        "document_id": document,
        "outcome": "read",
        "document_type": kind,
        "read_method": "text",
        "issue_date": "2026-12-01",
        "issuer": "Private workshop",
        "fields": [
            {
                "name": name,
                "value": value,
                "quote": f"private passage {value}",
                "page": 1,
                "status": "verified",
            }
            for name, value in fields.items()
        ],
    }


def submit(client: TestClient, plate: str, fields: dict | None = None) -> tuple[str, str]:
    sign_up(client)
    listing = create_listing(client, plate)["id"]
    document = add_document(client, listing, pdf_bytes(seed=1)).json()["id"] if fields else ""
    assert client.post(f"/api/v1/listings/{listing}/submit").status_code == 202
    if fields:
        url = f"/internal/v1/documents/{document}"
        assert client.put(
            url + "/reading?check_attempt=1", json=reading(document, fields)
        ).is_success
        assert client.put(url + "/check-status?check_attempt=1", json={"status": "done"}).is_success
    return listing, document


def current(db: Session, listing: str) -> HistoryEvaluation:
    result = evaluate_history(db, load_for_update(db, UUID(listing)), NOW)
    db.commit()
    return result


def recheck(
    client: TestClient, listing: str, document: str, fields: dict, kind: str = "garage_invoice"
) -> UUID:
    url = f"/internal/v1/listings/{listing}/documents/{document}/checks/1"
    run, revision = str(uuid4()), uuid4()
    assert client.post(url + "/start", json={"run": run}).is_success
    payload = {"run": run, "revision": str(revision), "reading": reading(document, fields, kind)}
    response = client.put(url + "/result", json=payload)
    assert response.is_success, response.text
    return revision


def traced_answer(prompt: AnswerRequest, s3: Any) -> str:
    """Inspect every mocked generation and trace, including the get_facts result."""
    recorder = FakeLangfuse()
    with running_agent(migrated_agent_database(), s3) as (agent, runtime):
        agent.app.state.bedrock.tracer = Tracer(recorder)
        runtime.replies = [
            FakeMessage(
                [{"type": "tool_use", "id": "call_1", "name": "get_facts", "input": {}}], "tool_use"
            ),
            {"outcome": "declined", "sentences": [], "suggested_document_type": None},
        ]
        response = agent.post("/internal/v1/answers", json=prompt.model_dump(mode="json"))
        assert response.is_success, response.text
        assert len(runtime.message_calls) == 2
    (trace,) = recorder.observations
    assert trace.children
    return repr(
        (
            runtime.message_calls,
            trace.started,
            trace.updates,
            [(item.started, item.updates) for item in trace.children],
        )
    )


@pytest.mark.usefixtures("genuine")
def test_b1_ac7_c21_three_owners_no_private_evidence(
    db: Session, add_vehicle: Callable, make_client: Callable, aws: Any, app: FastAPI
) -> None:
    app.state.settings = replace(app.state.settings, disclosure_publication="live")
    db.info["settings"] = app.state.settings
    clients = [make_client() for _ in range(3)]
    for plate in ("1111111", "2222222", "3333333"):
        add_vehicle(plate, vin=VIN)
    a, document = submit(clients[0], "1111111", REPAIR)
    assert current(db, a).earlier == ()
    assert not db.scalar(text("SELECT count(*) FROM listing.history_events"))
    db.commit()
    assert transition(clients[0], a, "live").is_success
    assert current(db, a).earlier == ()
    b, _ = submit(clients[1], "2222222")
    assert transition(clients[1], b, "live").is_success
    c, _ = submit(clients[2], "3333333")
    assert transition(clients[2], c, "live").is_success
    result = current(db, c)
    assert result.earlier == (Event(DAY, "repair", "significant"),)
    assert result.revision == 1 and result.disclosure.seller.level is None
    assert result.disclosure.car.reasons[0].fact_ids == ()
    evidence = {
        "vehicle_licence": {
            "vin": VIN,
            "plate": "3333333",
            "model": "ZRE211L",
            "ownership_date": "2024-07-15",
            "validity_date": "2026-05-09",
        },
        "odometer_photo": {"odometer": 85000},
        "claims_report": {
            "claims_period.1.from": "2024-07-15",
            "claims_period.1.to": "2026-12-01",
            "claims_period.1.claims_count": 0,
            "claims_period.1.basis": "official_report",
        },
        "garage_invoice": {"service_visit.1.date": "2026-02-01", "service_visit.1.kind": "routine"},
    }
    for index, (kind, fields) in enumerate(evidence.items()):
        data = dashboard_photo(NOW) if kind == "odometer_photo" else pdf_bytes(seed=10 + index)
        upload = add_document(clients[2], c, data).json()["id"]
        recheck(clients[2], c, upload, fields, kind)
    scored = current(db, c).disclosure
    assert scored.seller.level == 3 and scored.car.colour == "yellow"
    assert scored.car.reasons[0].params["repair_date"] == DAY.isoformat()
    detail = clients[0].get(f"/api/v1/listings/{c}")
    assert detail.is_success
    mcp = listing_detail(
        ListingDetailOut.model_validate(detail.json()), "en", "https://example.test"
    )
    prompt = answer_request(
        db,
        db.get(Listing, UUID(c)),
        Question(id=uuid4(), text="Any incidents?", language="en"),
        stale_days=3,
    )
    card = clients[2].post(f"/internal/v1/listings/{c}/evaluate").json()["card_text"]
    trace = traced_answer(prompt, aws.s3)
    seller, car = detail.json()["badges"]
    assert seller["seller_level"] == 3 and car["seller_level"] is None
    assert car["colour"] == "yellow"
    reason = car["reasons"][0]
    assert reason["fact_ids"] == [] and reason["source_categories"] == ["vehicle_history"]
    assert reason["params"]["date"] == DAY.isoformat()
    assert "Vehicle history" in card and "Vehicle history" in trace
    assert "claims_report" not in detail.text and "claims_report" not in card
    assert mcp["badges"][0]["seller_level"] == 3
    assert "Vehicle history" in mcp["badges"][1]["reasons"][0]["text"]
    for private in (a, b, document, "private passage significant", VIN):
        assert private not in detail.text and private not in repr(result)
        assert private not in repr(mcp) and private not in prompt.model_dump_json()
        assert private not in card and private not in trace
    assert db.scalar(text("SELECT count(*) FROM listing.history_support")) == 1


@pytest.mark.usefixtures("genuine")
@pytest.mark.parametrize("vin", ["Y" * 17, None, VIN[-6:]])
def test_b2_same_plate_new_or_incomplete_vin(
    db: Session, make_client: Callable, add_vehicle: Callable, clock: FakeClock, vin: str | None
) -> None:
    client = make_client()
    add_vehicle(vin=VIN)
    old, _ = submit(client, "1234567", REPAIR)
    assert transition(client, old, "live").is_success
    clock.set(NOW + timedelta(days=2))
    assert client.post(f"/internal/v1/listings/{old}/close").is_success
    db.get(Vehicle, "1234567").vin = vin
    db.commit()
    buyer = make_client()
    new, _ = submit(buyer, "1234567")
    assert transition(buyer, new, "live").is_success
    assert current(db, new).earlier == ()
    assert db.scalar(text("SELECT count(*) FROM listing.history_events")) == 1


@pytest.mark.usefixtures("genuine")
@pytest.mark.parametrize("case", ["unverified", "suffix", "blocked", "presentation", "unknown"])
def test_b2_nf37_quarantine(
    client: TestClient, db: Session, app: FastAPI, add_vehicle: Callable, case: str
) -> None:
    add_vehicle(vin=VIN)
    genuine_settings = app.state.settings
    if case in ("unknown", "presentation"):
        origin = "presentation" if case == "presentation" else None
        app.state.settings = replace(genuine_settings, history_origin=origin)
    fields = REPAIR if case != "suffix" else REPAIR | {"vin": VIN[-6:]}
    listing, document = submit(client, "1234567", fields)
    app.state.settings = genuine_settings
    if case == "unverified":
        db.scalar(
            select(Fact).where(Fact.document_id == UUID(document), Fact.name == SCOPE)
        ).status = "unverified"
        db.commit()
    if case == "blocked":
        body = reading(document, {"vin": "Y" * 17}, "vehicle_licence")
        assert client.put(f"/internal/v1/documents/{document}/reading", json=body).is_success
        assert transition(client, listing, "live").status_code == 409
    else:
        assert transition(client, listing, "live").is_success
    assert not db.scalar(text("SELECT count(*) FROM listing.history_events"))


@pytest.mark.usefixtures("genuine")
def test_b3_b4_rollback_withdrawal_and_retry(
    client: TestClient, db: Session, add_vehicle: Callable, monkeypatch: pytest.MonkeyPatch
) -> None:
    add_vehicle(vin=VIN)
    listing, document = submit(client, "1234567", REPAIR)

    def unavailable(session: Session, vehicle: UUID) -> None:
        raise OperationalError("history read", {}, RuntimeError())

    with monkeypatch.context() as patch:
        patch.setattr(history_store, "snapshot", unavailable)
        assert transition(client, listing, "live").status_code == 503
        assert db.get(Listing, UUID(listing)).status == "checking"
        assert not db.scalar(text("SELECT count(*) FROM listing.history_events"))
        db.commit()
    assert transition(client, listing, "live").is_success
    assert transition(client, listing, "live").is_success
    url = f"/internal/v1/listings/{listing}/evaluate"
    assert client.post(url).is_success
    original = db.get(Badge, (UUID(listing), "car")).evaluated_at
    db.commit()
    with monkeypatch.context() as patch:
        patch.setattr(history_store, "snapshot", unavailable)
        assert client.post(url).status_code == 503
    db.expire_all()
    assert db.get(Badge, (UUID(listing), "car")).evaluated_at == original
    db.commit()
    assert client.delete(f"/api/v1/listings/{listing}/documents/{document}").is_success
    assert current(db, listing).earlier == (Event(DAY, "repair", "significant"),)
    assert not db.scalar(text("SELECT count(*) FROM listing.history_corrections"))


@pytest.mark.usefixtures("genuine")
@pytest.mark.parametrize("duplicate", [False, True])
def test_b3_b5_ac14_validate_correction_and_keep_independent_support(
    client: TestClient, db: Session, add_vehicle: Callable, duplicate: bool, make_client: Callable
) -> None:
    add_vehicle(vin=VIN)
    listing, document = submit(client, "1234567", REPAIR)
    assert transition(client, listing, "live").is_success
    target = db.scalar(text("SELECT id FROM listing.history_events"))
    db.commit()
    other = make_client()
    add_vehicle("7654321", vin=VIN)
    resale, _ = submit(other, "7654321", REPAIR if duplicate else None)
    assert transition(other, resale, "live").is_success
    request = Correction(UUID(listing), target, 1, UUID(document), uuid4())
    with pytest.raises(InvalidCorrection):
        correct_history(db, request, NOW)
    db.rollback()
    assert client.post(f"/api/v1/listings/{listing}/documents/{document}/recheck").is_success
    corrected = REPAIR | {SCOPE: "serious_structural"}
    revision = recheck(client, listing, document, corrected)
    request = replace(request, corrected_revision=revision)
    with pytest.raises(InvalidCorrection):
        correct_history(db, request, NOW)
    db.rollback()
    proof = add_document(client, listing, pdf_bytes(seed=2)).json()["id"]
    recheck(client, listing, proof, corrected)
    for invalid in (
        replace(request, listing_id=UUID(resale)),
        replace(request, expected_revision=2),
    ):
        with pytest.raises(InvalidCorrection):
            correct_history(db, invalid, NOW)
        db.rollback()
    stale_reason = {
        "rule_id": "car.significant_damage",
        "level": "colour",
        "params": {"source": "vehicle_history", "repair_date": DAY.isoformat()},
        "fact_ids": [],
    }
    db.add(
        Badge(
            listing_id=UUID(resale),
            badge="car",
            colour="yellow",
            reasons=[stale_reason],
            coverage={"present": 0, "possible": 1, "missing": []},
            nudges=[],
            evaluated_at=NOW,
        )
    )
    old_answer = Question(
        id=uuid4(),
        listing_id=UUID(resale),
        asker_id=db.get(Listing, UUID(listing)).seller_id,
        text="Damage?",
        language="en",
        status="answered",
        sentences=[{"text": "stale", "citations": [{"source_id": "badge:car"}]}],
    )
    db.add(old_answer)
    db.flush()
    assert correct_history(db, request, NOW) == 3
    db.commit()
    db.expire_all()
    assert not old_answer.sentences
    assert db.get(Badge, (UUID(resale), "car")).colour == "grey"
    with pytest.raises(InvalidCorrection):
        correct_history(db, request, NOW)
    db.rollback()
    assert current(db, resale).disclosure.car.colour == "red"
    assert db.scalar(text("SELECT count(*) FROM listing.history_corrections")) == 1
    assert (
        db.scalar(text("SELECT count(*) FROM listing.history_events WHERE state='active'"))
        == 1 + duplicate
    )
    rows = list(db.scalars(select(Outbox).where(Outbox.event_type == "listing.history_changed")))
    assert sorted(row.payload["history_revision"] for row in rows) == [2, 3, 3]
    assert client.post(f"/internal/v1/listings/{listing}/evaluate").is_success
    assert current(db, listing).revision == 3


@pytest.mark.usefixtures("genuine")
def test_b5_invalidated_classification_never_republishes_from_stale_job(
    client: TestClient, db: Session, add_vehicle: Callable
) -> None:
    add_vehicle(vin=VIN)
    original = {
        "vin": VIN,
        "service_visit.1.date": DAY.isoformat(),
        "service_visit.1.kind": "routine",
    }
    listing, document = submit(client, "1234567", original)
    assert transition(client, listing, "live").is_success
    target = db.scalar(text("SELECT id FROM listing.history_events"))
    db.commit()
    assert client.post(f"/api/v1/listings/{listing}/documents/{document}/recheck").is_success
    corrected = original | {"service_visit.1.kind": "body_repair"}
    revision = recheck(client, listing, document, corrected)
    proof = add_document(client, listing, pdf_bytes(seed=3)).json()["id"]
    recheck(client, listing, proof, corrected)
    request = Correction(UUID(listing), target, 1, UUID(document), revision)
    assert correct_history(db, request, NOW) == 3
    db.commit()
    stale = client.put(
        f"/internal/v1/documents/{document}/reading?check_attempt=1",
        json=reading(document, original),
    )
    assert stale.status_code == 409
    assert client.delete(f"/api/v1/listings/{listing}/documents/{document}").is_success
    assert client.delete(f"/api/v1/listings/{listing}/documents/{proof}").is_success
    assert current(db, listing).earlier == (Event(DAY, "repair", "unspecified"),)
    assert db.scalar(text("SELECT reason FROM listing.history_corrections")) == "invalidated"


@pytest.mark.nodb
def test_c7_ac8_no_transfer_of_service_and_no_unlinked_downgrade() -> None:
    events = (
        Event(DAY, "mileage", 90000),
        Event(DAY, "repair", "cosmetic_only"),
        Event(date(2026, 1, 1), "service", "routine"),
    )
    result = evaluate_disclosure(inputs(*BASICS, claim(DAY.isoformat())), history=events)
    assert result.car.colour == "red"
    assert result.car.reasons[0].rule_id == "car.mileage_rollback"
    assert result.car.reasons[0].params["higher"]["source"] == "vehicle_history"
    assert result.car.reasons[1].rule_id == "car.claim_unresolved"
    assert "service" not in result.seller.earned
    assert result.seller.coverage.distinct_visits == 0
