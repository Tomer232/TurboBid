"""Facts, evaluate and what a listing shows: spec 006a AC-1 to AC-5, AC-14, AC-18 to AC-22."""

from __future__ import annotations

import json
import time
import uuid
from datetime import UTC, date, datetime
from functools import partial

import pytest
from listing import listing_card
from listing.answer_context import answer_request, buyer_visible_facts
from listing.badge_rules import BadgeResult, Coverage
from listing.colour_checks import load_colour_evidence
from listing.evaluation import store_badges
from listing.facts import TRANSCRIPTION_REQUESTED
from listing.models import (
    Badge,
    Document,
    Fact,
    LicensedGarage,
    Listing,
    ListPrice,
    Mileage,
    ModelSpec,
    Outbox,
    Ownership,
    Question,
)
from listing.registry_sources import SAFETY_FLAGS
from listing.request_transcripts import main as request_transcripts_main
from listing.request_transcripts import request_transcripts
from listing_testkit import (
    add_document,
    create_listing,
    pdf_bytes,
    sign_up,
    transition,
)
from sqlalchemy import delete, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

NOW = datetime(2026, 12, 3, 9, 0, tzinfo=UTC)
PLATE = "1234567"
VIN = "TESTVIN0000000001"


@pytest.fixture(autouse=True)
def _fixed_clock(clock):
    clock.set(NOW)
    return clock


def add_registry_history(engine, plate: str = PLATE) -> None:
    """A mileage row and one owner period, as the registry holds for cars since 2017."""
    with Session(engine) as session:
        session.add(
            Mileage(
                plate=plate,
                last_test_km=80000,
                never_tested=False,
                first_registered=date(2019, 4, 1),
                structural_change=False,
                lpg_added=False,
                colour_changed=False,
                tyre_changed=False,
            )
        )
        session.add(Ownership(plate=plate, start_month="2019-04", owner_type="private"))
        session.commit()


def draft(client, add_vehicle, engine, documents: int = 0, plate: str = PLATE, **body) -> tuple:
    """A draft listing of a car with registry history and `documents` uploaded PDFs."""
    add_vehicle(plate)
    add_registry_history(engine, plate)
    listing_id = create_listing(client, plate, **body)["id"]
    document_ids = []
    for seed in range(documents):
        resp = add_document(client, listing_id, pdf_bytes(seed=seed + int(plate)))
        assert resp.status_code == 201, resp.text
        document_ids.append(resp.json()["id"])
    return listing_id, document_ids


def submit(client, listing_id: str) -> None:
    resp = client.post(f"/api/v1/listings/{listing_id}/submit")
    assert resp.status_code == 202, resp.text


def field(name: str, value, status: str = "verified", page: int = 1) -> dict:
    return {
        "name": name,
        "value": value,
        "quote": f"{name}: {value}",
        "page": page,
        "status": status,
    }


def reading(document_id: str, document_type: str, fields: list[dict], **extra) -> dict:
    body = {
        "document_id": document_id,
        "outcome": "read",
        "document_type": document_type,
        "read_method": "text",
        "issue_date": "2026-11-30",
        "issuer": "Clearing center",
        "fields": fields,
    }
    return body | extra


def put_reading(client, body: dict):
    return client.put(f"/internal/v1/documents/{body['document_id']}/reading", json=body)


def evaluate(client, listing_id: str):
    return client.post(f"/internal/v1/listings/{listing_id}/evaluate")


def facts_of(engine, listing_id: str, source: str | None = None) -> list[Fact]:
    with Session(engine) as session:
        query = select(Fact).where(Fact.listing_id == uuid.UUID(listing_id))
        if source is not None:
            query = query.where(Fact.source == source)
        return list(session.scalars(query))


# ---------- facts (F-1 to F-5) ----------


def test_ac1_submit_stores_registry_and_seller_facts(client, add_vehicle, engine):
    """AC-1 / F-1 / F-2: the card as registry facts with its data date, and the mileage."""
    sign_up(client)
    listing_id, _ = draft(client, add_vehicle, engine)
    submit(client, listing_id)
    registry = {f.name: f for f in facts_of(engine, listing_id, "registry")}
    assert {name: f.value for name, f in registry.items()} == {
        "lookup_outcome": "ok",
        "plate": PLATE,
        "vin": VIN,
        "make": "טויוטה יפן",
        "model": "ZRE211L",
        "commercial_name": "COROLLA",
        "trim": "SUN",
        "year": 2019,
        "colour": "לבן",
        "fuel": "petrol",
        "owner_type": "private",
        "owner_count": 1,
        "last_owner_since": "2019-04",
        "first_registration": "2019-04",
        "last_test_date": "2025-05-10",
        "test_valid_until": "2026-05-09",
        "last_test_km": 80000,
        "never_tested": False,
        "flag.structural_change": False,
        "flag.lpg_added": False,
        "flag.colour_changed": False,
        "flag.tyre_changed": False,
    }
    assert {f.as_of for f in registry.values()} == {date(2026, 12, 1)}
    assert {f.status for f in registry.values()} == {"verified"}
    [seller] = facts_of(engine, listing_id, "seller")
    assert (seller.name, seller.value, seller.as_of) == ("mileage", 85000, NOW.date())


def add_model_spec(engine, **overrides) -> None:
    """The spec sheet row of the default car (make 413, model 1092, 2019, type P)."""
    row = {
        "make_code": "413",
        "model_code": "1092",
        "year": 2019,
        "model_type": "P",
        "horsepower": 132,
        "engine_cc": 1598,
        "gearbox": "automatic",
        "body_type_he": "סדאן",
        "safety": {},
        "extra": {"mispar_moshavim": "5"},
    }
    with Session(engine) as session:
        session.add(ModelSpec(**(row | overrides)))
        session.commit()


SPEC_030_FACTS = {
    "fuel": "petrol",
    "trim": "SUN",
    "engine_model": "2ZR",
    "gearbox": "automatic",
    "body_type": "סדאן",
    "horsepower": 132,
    "engine_cc": 1598,
    "seats": 5,
}


def test_spec030_ac1_submit_stores_the_values_the_page_shows(client, add_vehicle, engine):
    """Spec 030 AC-1 / F-2 (amended): all eight values of a full card become verified
    registry facts with the card's data date."""
    sign_up(client)
    add_model_spec(engine)
    listing_id, _ = draft(client, partial(add_vehicle, engine_model="2ZR"), engine)
    submit(client, listing_id)
    registry = {f.name: f for f in facts_of(engine, listing_id, "registry")}
    assert {name: registry[name].value for name in SPEC_030_FACTS} == SPEC_030_FACTS
    added = [registry[name] for name in SPEC_030_FACTS]
    assert {(f.status, f.as_of) for f in added} == {("verified", date(2026, 12, 1))}


def test_spec030_ac1_a_value_the_card_lacks_stores_no_row(client, add_vehicle, engine):
    """Spec 030 AC-1: no horsepower on the spec sheet, no seat count that is a number and no
    engine model on the card: no row for any of them, not a null one."""
    sign_up(client)
    add_model_spec(engine, horsepower=None, extra={"mispar_moshavim": "unknown"})
    listing_id, _ = draft(client, add_vehicle, engine)
    submit(client, listing_id)
    names = {f.name for f in facts_of(engine, listing_id, "registry")}
    assert {"fuel", "trim", "gearbox", "body_type", "engine_cc"} <= names
    assert not {"horsepower", "seats", "engine_model"} & names


@pytest.mark.parametrize(
    ("raw", "expected"),
    [("היברידי רגיל", "hybrid"), ("PLUG IN", "plug_in_hybrid"), ("רכב חשמלי", None), (None, None)],
)
def test_spec036_ac3_submit_stores_verified_drive_technology(
    client, add_vehicle, engine, raw: str | None, expected: str | None
) -> None:
    """HD-4, F-2, C-1: a known enum is a verified registry fact with the card's date."""
    sign_up(client)
    add_model_spec(engine, drive_technology_he=raw)
    listing_id, _ = draft(client, add_vehicle, engine)
    submit(client, listing_id)
    drive = [f for f in facts_of(engine, listing_id) if f.name == "drive_technology"]
    if expected is None:
        assert drive == []
    else:
        [fact] = drive
        assert (fact.source, fact.value, fact.status, fact.as_of) == (
            "registry",
            expected,
            "verified",
            date(2026, 12, 1),
        )


def add_list_price(engine) -> None:
    """The importer list price row of the default car."""
    with Session(engine) as session:
        session.add(
            ListPrice(
                make_code="413",
                model_code="1092",
                year=2019,
                model_type="P",
                price_nis=302600,
                importer="יבואן בדוי בע״מ",
            )
        )
        session.commit()


EQUIPPED_SPEC = {
    "airbags": 6,
    "weight_kg": 1830,
    "safety": {
        "abs": True,
        "reverse_camera": True,
        "blind_spot_detection": True,
        "lane_keeping": False,
    },
}
SPEC_032_FACTS = {
    "list_price_nis": 302600,
    "importer": "יבואן בדוי בע״מ",
    "airbags": 6,
    "weight_kg": 1830,
    "safety.abs": True,
    "safety.blind_spot_detection": True,
    "safety.reverse_camera": True,
}


def test_spec032_ac1_submit_stores_the_list_price_and_equipment(client, add_vehicle, engine):
    """Spec 032 AC-1 / F-2 (amended): the list price, importer, airbags, weight and one
    `safety.<code>` fact per system the model has, as verified registry facts with the
    card's data date. A system the model lacks has no fact."""
    sign_up(client)
    add_model_spec(engine, **EQUIPPED_SPEC)
    add_list_price(engine)
    listing_id, _ = draft(client, add_vehicle, engine)
    submit(client, listing_id)
    registry = {f.name: f for f in facts_of(engine, listing_id, "registry")}
    assert {name: registry[name].value for name in SPEC_032_FACTS} == SPEC_032_FACTS
    assert "safety.lane_keeping" not in registry
    added = [registry[name] for name in SPEC_032_FACTS]
    assert {(f.status, f.as_of) for f in added} == {("verified", date(2026, 12, 1))}


def test_spec032_ac1_a_card_without_list_price_or_specs_stores_none(client, add_vehicle, engine):
    """Spec 032 AC-1: no list price row and no spec sheet row: none of the new facts."""
    sign_up(client)
    listing_id, _ = draft(client, add_vehicle, engine)
    submit(client, listing_id)
    names = {f.name for f in facts_of(engine, listing_id, "registry")}
    assert not {"list_price_nis", "importer", "airbags", "weight_kg"} & names
    assert not [name for name in names if name.startswith("safety.")]


@pytest.mark.parametrize("locale", listing_card.LOCALES)
def test_spec032_re5_every_new_fact_name_has_a_label(locale):
    """Spec 032 RE-5: the web catalogue labels each new fact name and every safety code."""
    path = listing_card.MESSAGES_DIR / "ui" / f"{locale}.json"
    fact_names = json.loads(path.read_text("utf-8"))["fact_names"]
    for name in ("list_price_nis", "importer", "airbags", "weight_kg"):
        assert fact_names[name].strip()
    assert set(fact_names["safety"]) == set(SAFETY_FLAGS)
    assert all(label.strip() for label in fact_names["safety"].values())


def test_ac1_spec036_ac3_retry_replaces_registry_and_seller_facts_and_keeps_document_facts(
    client, add_vehicle, engine
):
    """AC-1, spec 030 AC-2, spec 032 AC-2 and spec 036 AC-3 (F-2, C-1): retry replaces
    registry and seller facts, including the drive technology, and keeps document facts."""
    sign_up(client)
    add_model_spec(engine, **EQUIPPED_SPEC, drive_technology_he="היברידי רגיל")
    add_list_price(engine)
    listing_id, [document_id] = draft(client, add_vehicle, engine, documents=1)
    submit(client, listing_id)
    resp = put_reading(
        client, reading(document_id, "claims_report", [field("claims_period.1.claims_count", 0)])
    )
    assert resp.status_code == 200, resp.text
    first_registry = {f.id for f in facts_of(engine, listing_id, "registry")}
    assert transition(client, listing_id, "check_failed").status_code == 200
    assert (
        client.patch(f"/api/v1/listings/{listing_id}", json={"mileage": 90000}).status_code == 200
    )
    submit(client, listing_id)

    registry = facts_of(engine, listing_id, "registry")
    assert len(registry) == len(first_registry)
    assert not first_registry & {f.id for f in registry}
    names = [f.name for f in registry]
    assert all(
        names.count(name) == 1
        for name in (
            "fuel",
            "gearbox",
            "seats",
            "list_price_nis",
            "safety.reverse_camera",
            "drive_technology",
        )
    )
    assert [f.value for f in facts_of(engine, listing_id, "seller")] == [90000]
    [document_fact] = facts_of(engine, listing_id, "document")
    assert (document_fact.name, document_fact.value) == ("claims_period.1.claims_count", 0)


def test_ac2_second_reading_replaces_the_first(client, add_vehicle, engine, db):
    """AC-2 / F-3: only the second set of facts remains, and the row carries the reading."""
    sign_up(client)
    listing_id, [document_id] = draft(client, add_vehicle, engine, documents=1)
    first = reading(
        document_id,
        "claims_report",
        [field("claims_period.1.claims_count", 0), field("plate", PLATE)],
    )
    assert put_reading(client, first).json() == {"status": "read"}
    second = reading(
        document_id,
        "claims_report",
        [field("claims_period.1.claims_count", 1)],
        issue_date="2026-11-20",
        issuer="Claims clearing house",
        read_method="image",
    )
    assert put_reading(client, second).json() == {"status": "read"}
    assert [(f.name, f.value) for f in facts_of(engine, listing_id) if f.source == "document"] == [
        ("claims_period.1.claims_count", 1)
    ]
    row = db.get(Document, uuid.UUID(document_id))
    assert (row.document_type, row.read_method, row.issuer) == (
        "claims_report",
        "image",
        "Claims clearing house",
    )
    assert (row.issue_date, row.issue_date_found, row.status) == (date(2026, 11, 20), True, "read")


def test_ac2_reading_without_issue_date_uses_the_upload_date(client, add_vehicle, engine, db):
    """AC-2 / D-9: no issue date in the content: the upload date, marked as not found."""
    sign_up(client)
    _listing_id, [document_id] = draft(client, add_vehicle, engine, documents=1)
    body = reading(
        document_id, "claims_report", [field("claims_period.1.claims_count", 0)], issue_date=None
    )
    assert put_reading(client, body).status_code == 200
    row = db.get(Document, uuid.UUID(document_id))
    assert (row.issue_date, row.issue_date_found) == (NOW.date(), False)
    [fact] = db.scalars(select(Fact).where(Fact.document_id == row.id)).all()
    assert fact.as_of == NOW.date()


def test_f3_unreadable_and_other_car_readings_store_no_facts(client, add_vehicle, engine, db):
    sign_up(client)
    _listing_id, [first, second] = draft(client, add_vehicle, engine, documents=2)
    unreadable = {
        "document_id": first,
        "outcome": "unreadable",
        "read_method": "image",
        "unreadable_reason": "illegible",
    }
    assert put_reading(client, unreadable).json() == {"status": "unreadable"}
    other_car = {"document_id": second, "outcome": "other_car", "document_type": "claims_report"}
    assert put_reading(client, other_car).json() == {"status": "other_car"}
    assert db.scalars(select(Fact).where(Fact.source == "document")).all() == []
    assert db.get(Document, uuid.UUID(first)).unreadable_reason == "illegible"


def test_f3_reading_errors(client, add_vehicle, engine):
    sign_up(client)
    _listing_id, [document_id] = draft(client, add_vehicle, engine, documents=1)
    unknown = reading(str(uuid.uuid4()), "claims_report", [])
    resp = put_reading(client, unknown)
    assert (resp.status_code, resp.json()["code"]) == (404, "document_not_found")
    mismatch = reading(document_id, "claims_report", [])
    resp = client.put(f"/internal/v1/documents/{uuid.uuid4()}/reading", json=mismatch)
    assert (resp.status_code, resp.json()["code"]) == (422, "validation_error")
    no_type = {"document_id": document_id, "outcome": "read", "fields": []}
    assert put_reading(client, no_type).status_code == 422


def test_ac3_deleting_a_document_deletes_its_facts(client, add_vehicle, engine):
    """AC-3 / F-4 / D-15: the database removes the facts with the document."""
    sign_up(client)
    listing_id, [document_id] = draft(client, add_vehicle, engine, documents=1)
    put_reading(
        client, reading(document_id, "claims_report", [field("claims_period.1.claims_count", 0)])
    )
    assert facts_of(engine, listing_id, "document")
    resp = client.delete(f"/api/v1/listings/{listing_id}/documents/{document_id}")
    assert resp.status_code == 204
    assert facts_of(engine, listing_id, "document") == []


# ---------- block (E-2, C-2) and the live licence (F-5) ----------


def licence_fields(vin: str) -> list[dict]:
    return [field("plate", "12-345-67"), field("vin", vin), field("colour", "לבן")]


def test_ac4_licence_with_another_vin_blocks_and_writes_nothing(client, add_vehicle, engine, db):
    """AC-4: blocked with the field and both values; no badge stored."""
    sign_up(client)
    listing_id, [document_id] = draft(client, add_vehicle, engine, documents=1)
    submit(client, listing_id)
    put_reading(
        client, reading(document_id, "vehicle_licence", licence_fields("OTHERVIN000000009"))
    )
    resp = evaluate(client, listing_id)
    assert resp.status_code == 200, resp.text
    assert resp.json()["blocked"] == {
        "code": "licence_mismatch",
        "fields": [{"name": "vin", "registry": VIN, "licence": "OTHERVIN000000009"}],
    }
    assert db.scalars(select(Badge)).all() == []


def test_ac4_vin_differing_only_by_case_spaces_or_dashes_does_not_block(
    client, add_vehicle, engine
):
    sign_up(client)
    listing_id, [document_id] = draft(client, add_vehicle, engine, documents=1)
    submit(client, listing_id)
    put_reading(
        client, reading(document_id, "vehicle_licence", licence_fields("testvin-0000 000001"))
    )
    body = evaluate(client, listing_id).json()
    assert body["blocked"] is None
    assert [b["badge"] for b in body["badges"]] == ["seller", "car"]


@pytest.mark.parametrize("vin_present", [True, False])
def test_041_wc1_ac1_unconfirmed_licence_blocks(client, add_vehicle, engine, vin_present: bool):
    sign_up(client)
    listing_id, [document_id] = draft(client, add_vehicle, engine, documents=1)
    submit(client, listing_id)
    fields = [field("plate", "7654321", "unverified"), field("colour", "כחול")]
    if vin_present:
        fields.append(field("vin", "OTHERVIN000000009", "unverified"))
    stored = put_reading(client, reading(document_id, "vehicle_licence", fields))
    assert stored.json() == {"status": "unreadable"}
    for attempt in range(2):
        blocked = evaluate(client, listing_id).json()["blocked"]
        assert blocked == {"code": "licence_unconfirmed", "fields": []}
        assert transition(client, listing_id, "live").status_code == 409
        assert transition(client, listing_id, "check_failed", blocked["code"]).status_code == 200
        seller = client.get(f"/api/v1/listings/{listing_id}").json()
        assert seller["status"] == "check_failed"
        assert seller["status_reason"]["code"] == "licence_unconfirmed"
        assert seller["colour_check"]["licence"]["label"] is None
        [licence] = seller["documents"]
        assert licence["licence_issue"] == {"code": "licence_unconfirmed", "plate": None}
        assert licence["facts"] == facts_of(engine, listing_id, "document") == []
        if attempt == 0:
            submit(client, listing_id)


def test_041_wc2_ac2_mismatched_licence_is_quarantined_until_deleted(
    client, add_vehicle, engine, db
):
    sign_up(client)
    listing_id, [document_id] = draft(client, add_vehicle, engine, documents=1)
    submit(client, listing_id)
    fields = [field("plate", "7654321"), field("vin", VIN), field("colour", "כחול")]
    stored = put_reading(client, reading(document_id, "vehicle_licence", fields))
    assert stored.json() == {"status": "other_car"}
    blocked = evaluate(client, listing_id).json()["blocked"]
    assert blocked == {
        "code": "licence_mismatch",
        "fields": [{"name": "plate", "registry": PLATE, "licence": "7654321"}],
    }
    assert transition(client, listing_id, "check_failed", blocked["code"]).status_code == 200
    path = f"/api/v1/listings/{listing_id}"
    seller = client.get(path).json()
    assert seller["colour_check"]["licence"]["label"] is None
    assert facts_of(engine, listing_id, "document") == []
    [licence] = seller["documents"]
    assert licence["licence_issue"] == {"code": "licence_mismatch", "plate": "7654321"}
    assert licence["facts"] == []

    listing = db.get(Listing, uuid.UUID(listing_id))
    question = Question(id=uuid.uuid4(), text="What colour is the car?", language="en")
    answer = answer_request(db, listing, question)
    assert answer.listing.document_revisions == {}
    assert all(fact.document_id is None for fact in answer.facts)
    _, inputs = load_colour_evidence(db, listing.id, NOW.date())
    assert not inputs.documents
    assert all(fact.document_id is None for fact in inputs.facts)

    submit(client, listing_id)
    late_reading = reading(document_id, "vehicle_licence", [field("plate", PLATE)])
    assert put_reading(client, late_reading).json() == {"status": "other_car"}
    assert evaluate(client, listing_id).json()["blocked"] == blocked
    assert transition(client, listing_id, "check_failed", blocked["code"]).status_code == 200
    assert client.delete(f"{path}/documents/{document_id}").status_code == 204
    submit(client, listing_id)
    result = evaluate(client, listing_id).json()
    assert result["blocked"] is None
    assert [badge["badge"] for badge in result["badges"]] == ["seller", "car"]


@pytest.mark.parametrize(("name", "value"), [("plate", PLATE), ("vin", VIN)])
def test_041_wc1_one_verified_matching_identifier_is_enough(
    client, add_vehicle, engine, name: str, value: str
):
    sign_up(client)
    listing_id, [document_id] = draft(client, add_vehicle, engine, documents=1)
    submit(client, listing_id)
    assert put_reading(
        client, reading(document_id, "vehicle_licence", [field(name, value)])
    ).json() == {"status": "read"}
    assert evaluate(client, listing_id).json()["blocked"] is None


def test_ac5_contradicting_licence_on_a_live_listing_is_another_cars(client, add_vehicle, engine):
    """AC-5 / F-5: stored as other_car with no facts; evaluate is not blocked."""
    sign_up(client)
    listing_id, [document_id] = draft(client, add_vehicle, engine, documents=1)
    submit(client, listing_id)
    assert transition(client, listing_id, "live").status_code == 200
    body = reading(document_id, "vehicle_licence", licence_fields("OTHERVIN000000009"))
    assert put_reading(client, body).json() == {"status": "other_car"}
    assert facts_of(engine, listing_id, "document") == []
    result = evaluate(client, listing_id).json()
    assert result["blocked"] is None
    identity = result["badges"][0]
    assert "seller.no_licence" in {r["rule_id"] for r in identity["reasons"]}


# ---------- evaluate (E-1, B-5) ----------


def test_ac14_badge_without_a_reason_is_refused_in_code_and_by_the_database(
    client, add_vehicle, engine
):
    """AC-14 / C-9 / B-5."""
    sign_up(client)
    listing_id, _ = draft(client, add_vehicle, engine)
    empty = BadgeResult("seller", "yellow", (), Coverage(1, 2, ("vehicle_licence",)), ())
    with Session(engine) as session, pytest.raises(ValueError, match="no colour reason"):
        store_badges(session, uuid.UUID(listing_id), [empty], NOW)
    with Session(engine) as session, pytest.raises(IntegrityError, match="reasons_not_empty"):
        session.add(
            Badge(
                listing_id=uuid.UUID(listing_id),
                badge="seller",
                colour="yellow",
                reasons=[],
                coverage={},
                nudges=[],
                evaluated_at=NOW,
            )
        )
        session.commit()


def test_ac18_card_text_holds_the_car_and_every_badge_and_is_stable(client, add_vehicle, engine):
    """AC-18 / K-1: make and model in Hebrew and English, year, mileage, each badge colour."""
    sign_up(client)
    listing_id, _ = draft(client, add_vehicle, engine)
    submit(client, listing_id)
    first = evaluate(client, listing_id).json()
    text = first["card_text"]
    for expected in ("Toyota", "COROLLA", "טויוטה יפן", "ZRE211L", "2019", "85000 km", "50000 NIS"):
        assert expected in text
    assert (
        "\u05e9\u05e7\u05d9\u05e4\u05d5\u05ea / Seller: \u05e6\u05d4\u05d5\u05d1 / Yellow." in text
    )
    assert "\u05d4\u05e8\u05db\u05d1 / Car: \u05d0\u05e4\u05d5\u05e8 / Grey." in text
    assert evaluate(client, listing_id).json()["card_text"] == text
    assert first["model"] == {"make_code": "413", "model_code": "1092", "year": 2019}


@pytest.mark.nodb
def test_spec036_ac7_conventional_card_has_its_original_text() -> None:
    """HD-7, R-5: a conventional car produces the same bytes as before."""
    inputs = listing_card.CardInputs(
        car={
            "fuel": "petrol",
            "fuel_he": "בנזין",
            "specs": {"drive_technology_he": "הנעה רגילה"},
        },
        seats=None,
        mileage=85000,
        mileage_label="registry",
        price=50000,
        badges=(),
    )
    assert listing_card.render_card(inputs) == (
        "Fuel: petrol (בנזין).\nMileage: 85000 km (registry).\nPrice: 50000 NIS."
    )


def test_spec036_ac7_ac9_hybrid_card_rebuild_and_badges(client, add_vehicle, engine, db) -> None:
    """HD-7, R-5 and RA-5: rebuild with both labels and keep the badge evaluation."""
    sign_up(client)
    add_model_spec(engine, drive_technology_he="PLUG IN")
    listing_id, _ = draft(client, add_vehicle, engine)
    submit(client, listing_id)
    with_fact = evaluate(client, listing_id).json()

    db.execute(delete(Fact).where(Fact.listing_id == listing_id, Fact.name == "drive_technology"))
    db.commit()
    without_fact = evaluate(client, listing_id).json()
    assert "Drive: היברידי נטען / Plug-in hybrid." in with_fact["card_text"]
    assert with_fact == without_fact


def test_ac20_draft_is_not_evaluable(client, add_vehicle, engine):
    """AC-20: draft gives 409 listing_not_evaluable."""
    sign_up(client)
    listing_id, _ = draft(client, add_vehicle, engine)
    resp = evaluate(client, listing_id)
    assert (resp.status_code, resp.json()["code"]) == (409, "listing_not_evaluable")
    resp = evaluate(client, str(uuid.uuid4()))
    assert (resp.status_code, resp.json()["code"]) == (404, "listing_not_found")


def test_ac20_evaluating_twice_gives_equal_badges(client, add_vehicle, engine, db):
    """AC-20 / NF-6: evaluate is safe to repeat."""
    sign_up(client)
    listing_id, [document_id] = draft(client, add_vehicle, engine, documents=1)
    submit(client, listing_id)
    report_fields = [
        field("claims_period.1.from", "2023-12-03"),
        field("claims_period.1.to", "2026-11-30"),
        field("claims_period.1.claims_count", 0),
        field("claims_period.1.basis", "official_report"),
    ]
    put_reading(client, reading(document_id, "claims_report", report_fields))
    first = evaluate(client, listing_id).json()
    second = evaluate(client, listing_id).json()
    assert first == second
    assert first["badges"][1]["colour"] == "green"
    listing = db.get(Listing, uuid.UUID(listing_id))
    assert listing.mileage_label == "registry"
    assert listing.rank_key > 0


# ---------- what the listing shows (V-1 to V-3, AC-19) ----------


def live_with_evidence(client, add_vehicle, engine) -> tuple[str, list[str]]:
    listing_id, documents = draft(client, add_vehicle, engine, documents=2)
    submit(client, listing_id)
    claims = reading(
        documents[0],
        "claims_report",
        [
            field("claims_period.1.claims_count", 0),
            field("plate", "9999999", status="unverified", page=2),
        ],
    )
    put_reading(client, claims)
    unreadable = {
        "document_id": documents[1],
        "outcome": "unreadable",
        "unreadable_reason": "empty",
    }
    put_reading(client, unreadable)
    assert evaluate(client, listing_id).status_code == 200
    assert transition(client, listing_id, "live").status_code == 200
    return listing_id, documents


def test_ac19_public_listing_shows_verified_evidence_only(client, make_client, add_vehicle, engine):
    """AC-19 / V-1 / D-12: no nudges, no file name, no unverified fact, no unreadable file."""
    sign_up(client)
    listing_id, documents = live_with_evidence(client, add_vehicle, engine)
    resp = make_client().get(f"/api/v1/listings/{listing_id}")
    assert resp.status_code == 200
    body = resp.json()
    assert [b["badge"] for b in body["badges"]] == ["seller", "car"]
    assert all("nudges" not in b and b["reasons"] and b["coverage"] for b in body["badges"])
    assert all(r["level"] == "colour" for b in body["badges"] for r in b["reasons"])
    [document] = body["documents"]
    assert document["id"] == documents[0]
    assert (document["document_type"], document["issue_date"]) == ("claims_report", "2026-11-30")
    assert document["issue_date_found"] is True
    assert [(f["name"], f["value"], f["quote"], f["page"]) for f in document["facts"]] == [
        ("claims_period.1.claims_count", 0, "claims_period.1.claims_count: 0", 1)
    ]
    assert body["registry_data_date"] == "2026-12-01"
    assert body["mileage_label"] == "registry"
    assert "original_filename" not in resp.text
    assert "rank_key" not in resp.text
    assert "s3_key" not in resp.text


@pytest.mark.parametrize(
    ("kind", "name", "value", "status", "stored"),
    [
        ("garage_invoice", "vin_ending", "0000-1", "verified", "read"),
        ("garage_invoice", "vin_ending", "0000-9", "verified", "other_car"),
        ("other", "vin_ending", "0000-9", "unverified", "read"),
        ("other", "vin", "OTHERVIN000000009", "verified", "other_car"),
        ("insurance_policy", "colour", "red", "verified", "read"),
    ],
)
def test_037b_ac14_store_catalogue_readings_by_chassis(
    client, add_vehicle, engine, kind: str, name: str, value: str, status: str, stored: str
) -> None:
    sign_up(client)
    listing_id, [document_id] = draft(client, add_vehicle, engine, documents=1)
    submit(client, listing_id)
    facts = [field(name, value, status=status), field("equipment.1", "Synthetic equipment")]
    original_badges = evaluate(client, listing_id).json()["badges"]
    response = put_reading(client, reading(document_id, kind, facts, summary="Old reader summary"))
    assert response.json() == {"status": stored}
    assert len(facts_of(engine, listing_id, "document")) == (2 if stored == "read" else 0)
    seller_view = client.get(f"/api/v1/listings/{listing_id}").json()
    assert seller_view["documents"][0]["summary"] is None
    assert evaluate(client, listing_id).json()["badges"] == original_badges


@pytest.mark.parametrize("managed", [False, True], ids=["submission", "managed"])
def test_037b_sr1_internal_reading_accepts_large_catalogue_payloads(
    client, add_vehicle, engine, managed: bool
) -> None:
    sign_up(client)
    listing_id, documents = draft(client, add_vehicle, engine, documents=0 if managed else 1)
    submit(client, listing_id)
    if managed:
        assert transition(client, listing_id, "live").status_code == 200
        uploaded = add_document(client, listing_id, pdf_bytes())
        assert uploaded.status_code == 201, uploaded.text
        document_id = uploaded.json()["id"]
        path = f"/internal/v1/listings/{listing_id}/documents/{document_id}/checks/1"
        run = str(uuid.uuid4())
        assert client.post(path + "/start", json={"run": run}).status_code == 200
        path += "/result"
    else:
        [document_id] = documents
        path = f"/internal/v1/documents/{document_id}/reading"
    visit = {
        "date": "2026-11-29",
        "odometer": 82000,
        "garage_name": "Test garage",
        "garage_licence_number": "42",
        "work": "בדיקת רכב",
        "kind": "routine",
    }
    fields = [
        field(f"service_visit.{index}.{name}", value) | {"quote": str(value) + " " + "בדיקה " * 44}
        for index in range(1, 21)
        for name, value in visit.items()
    ]
    document = reading(document_id, "garage_invoice", fields)
    payload = (
        {"run": run, "revision": str(uuid.uuid4()), "reading": document} if managed else document
    )
    body = json.dumps(payload, ensure_ascii=False).encode()
    assert 64 * 1024 < len(body) < 512 * 1024
    headers = {"Content-Type": "application/json"}
    oversized = body.ljust(512 * 1024 + 1, b" ")
    refused = client.put(path, content=oversized, headers=headers)
    assert refused.status_code == 413
    assert refused.json()["code"] == "payload_too_large"
    accepted = client.put(path, content=body, headers=headers)
    assert accepted.status_code == 200, accepted.text
    assert len(facts_of(engine, listing_id, "document")) == len(fields)


def test_037b_ac22_registered_garage_added_to_public_and_seller_facts(
    client, make_client, add_vehicle, engine, db
) -> None:
    sign_up(client)
    listing_id, [document_id] = draft(client, add_vehicle, engine, documents=1)
    submit(client, listing_id)
    visits = [
        field("service_visit.1.date", "2026-11-30"),
        field("service_visit.1.garage_licence_number", "0042"),
        field("service_visit.2.date", "2026-03-01"),
        field("service_visit.2.garage_licence_number", "88"),
        field("service_visit.3.date", "2026-01-01"),
    ]
    assert put_reading(client, reading(document_id, "garage_invoice", visits)).status_code == 200
    first = evaluate(client, listing_id).json()["badges"]
    assert transition(client, listing_id, "live").status_code == 200
    db.add(LicensedGarage(licence_number=42, name="Test garage", trades_he=[]))
    db.commit()
    for viewer in (client, make_client()):
        listing = viewer.get(f"/api/v1/listings/{listing_id}").json()
        [document] = listing["documents"]
        facts = {fact["name"]: fact for fact in document["facts"]}
        assert facts["service_visit.1.garage_licence_number"]["garage_registered"] is True
        assert (
            facts["service_visit.1.garage_licence_number"]["registered_garage_name"]
            == "Test garage"
        )
        for fact in facts.values():
            if fact["name"] != "service_visit.1.garage_licence_number":
                assert "garage_registered" not in fact
                assert "registered_garage_name" not in fact
    assert evaluate(client, listing_id).json()["badges"] == first


def test_c12a_public_listing_names_registry_and_seller_facts_by_source(
    client, make_client, add_vehicle, engine
):
    """C-12.a, spec 033 CL-1: registry and seller facts with their source, date and stored
    value, so an answer citing one can show it; no document fact and (043 GD-5) no VIN."""
    sign_up(client)
    listing_id, _ = live_with_evidence(client, add_vehicle, engine)
    body = make_client().get(f"/api/v1/listings/{listing_id}").json()

    stored = {str(f.id): f for f in facts_of(engine, listing_id)}
    by_name = {(f["source"], f["name"]): f for f in body["facts"]}
    assert by_name[("seller", "mileage")]["as_of"] == NOW.date().isoformat()
    assert by_name[("registry", "last_test_km")]["as_of"] == "2026-12-01"
    assert {f["source"] for f in body["facts"]} == {"registry", "seller"}
    assert {f["id"] for f in body["facts"]} == {
        fact_id
        for fact_id, fact in stored.items()
        if fact.source != "document" and fact.name != "vin"
    }
    assert all(set(f) == {"id", "source", "name", "value", "as_of"} for f in body["facts"])
    assert all(f["value"] == stored[f["id"]].value for f in body["facts"])


def test_ac19_seller_sees_nudges_every_document_and_unverified_facts(client, add_vehicle, engine):
    """AC-19 / V-2 / NF-24."""
    sign_up(client)
    listing_id, documents = live_with_evidence(client, add_vehicle, engine)
    resp = client.get(f"/api/v1/listings/{listing_id}")
    body = resp.json()
    assert "rank_key" not in resp.text
    assert all("nudges" in b for b in body["badges"])
    assert body["badges"][1]["nudges"] == ["claims_report"]
    by_id = {d["id"]: d for d in body["documents"]}
    assert by_id[documents[1]]["status"] == "unreadable"
    assert by_id[documents[1]]["unreadable_reason"] == "empty"
    assert {(f["name"], f["status"]) for f in by_id[documents[0]]["facts"]} == {
        ("claims_period.1.claims_count", "verified"),
        ("plate", "unverified"),
    }
    assert by_id[documents[0]]["original_filename"] == "licence.pdf"


def test_c12a_seller_view_names_registry_and_seller_facts_by_source(client, add_vehicle, engine):
    """C-12.a in the seller view: the same registry and seller facts as the public view, so
    the web app can name each reason's source on the seller's page too (spec 010 AC-24)."""
    sign_up(client)
    listing_id, _ = live_with_evidence(client, add_vehicle, engine)
    body = client.get(f"/api/v1/listings/{listing_id}").json()

    assert all("nudges" in b for b in body["badges"])
    assert {f["id"] for f in body["facts"]} == {
        str(f.id) for f in facts_of(engine, listing_id) if f.source != "document"
    }
    assert all(set(f) == {"id", "source", "name", "value", "as_of"} for f in body["facts"])


def test_v3_listing_not_yet_evaluated_has_no_badges(client, add_vehicle, engine):
    sign_up(client)
    listing_id, _ = draft(client, add_vehicle, engine)
    body = client.get(f"/api/v1/listings/{listing_id}").json()
    assert body["badges"] == []
    assert body["documents"] == []
    assert body["mileage_label"] is None


def test_ac21_browse_follows_the_trust_rank(client, add_vehicle, engine):
    """AC-21 / C-16: same mechanism (rank_key, then ends_at); a red listing that ends
    sooner now comes after a listing without red."""
    sign_up(client)
    red_id, [claims_id] = draft(client, add_vehicle, engine, documents=1, duration="1h")
    yellow_id, _ = draft(client, add_vehicle, engine, plate="7654321", duration="24h")
    submit(client, red_id)
    submit(client, yellow_id)
    total_loss = [
        field("claims_period.1.claims_count", 1),
        field("claim.1.damage_type", "total_loss"),
    ]
    put_reading(client, reading(claims_id, "claims_report", total_loss))
    for listing_id in (red_id, yellow_id):
        assert transition(client, listing_id, "live").status_code == 200
    items = client.get("/api/v1/listings").json()["items"]
    assert [i["id"] for i in items] == [red_id, yellow_id]  # not evaluated: ending soonest
    for listing_id in (red_id, yellow_id):
        assert evaluate(client, listing_id).status_code == 200
    items = client.get("/api/v1/listings").json()["items"]
    assert [i["id"] for i in items] == [yellow_id, red_id]
    assert items[1]["badges"][1] == {"badge": "car", "colour": "red", "has_notice": False}


# ---------- internal reads for the worker ----------


def test_ac22_internal_listing_in_any_status(client, add_vehicle, engine):
    """AC-22: status, plate, (spec 016a) model key, (spec 017 CA-2) check attempt and
    (spec 043 TX-2) VIN of a draft; 404 for an unknown id."""
    sign_up(client)
    listing_id, _ = draft(client, add_vehicle, engine)
    resp = client.get(f"/internal/v1/listings/{listing_id}")
    assert resp.json() == {
        "id": listing_id,
        "status": "draft",
        "plate": PLATE,
        "model_key": {"make_code": "413", "model_code": "1092", "year": 2019},
        "check_attempt": 0,
        "vin": VIN,
    }
    resp = client.get(f"/internal/v1/listings/{uuid.uuid4()}")
    assert (resp.status_code, resp.json()["code"]) == (404, "listing_not_found")


def test_live_ids_lists_live_listings_only(client, add_vehicle, engine):
    sign_up(client)
    live_id, _ = draft(client, add_vehicle, engine)
    draft(client, add_vehicle, engine, plate="7654321")
    submit(client, live_id)
    transition(client, live_id, "live")
    assert client.get("/internal/v1/listings/live-ids").json() == {"listing_ids": [live_id]}


def test_internal_document_list_carries_type_and_status(client, add_vehicle, engine):
    sign_up(client)
    listing_id, [document_id] = draft(client, add_vehicle, engine, documents=1)
    put_reading(
        client, reading(document_id, "claims_report", [field("claims_period.1.claims_count", 0)])
    )
    [item] = client.get(f"/internal/v1/listings/{listing_id}/documents").json()["items"]
    assert (item["document_type"], item["status"]) == ("claims_report", "read")


def test_nf_evaluate_one_listing_under_200_ms(client, add_vehicle, engine) -> None:
    """037b performance: one evaluation under 200 ms."""
    sign_up(client)
    listing_id, documents = draft(client, add_vehicle, engine, documents=3)
    submit(client, listing_id)
    for document_id in documents:
        put_reading(
            client,
            reading(document_id, "claims_report", [field("claims_period.1.claims_count", 0)]),
        )
    timings = []
    for _ in range(3):
        started = time.perf_counter()
        assert evaluate(client, listing_id).status_code == 200
        timings.append(time.perf_counter() - started)
    assert min(timings) < 0.2


def test_037b_evaluate_200_live_listings_under_30_seconds(client, db: Session) -> None:
    """037b performance: the 200-listing pass includes IO and card rendering."""
    seller = sign_up(client)
    ids = [uuid.uuid4() for _ in range(200)]
    for index, listing_id in enumerate(ids):
        listing = Listing(
            id=listing_id,
            seller_id=uuid.UUID(seller["id"]),
            plate=f"{index:07d}",
            car={"year": 2020},
            mileage=30000,
            starting_price=50000,
            duration="24h",
            title_he="Synthetic listing",
            title_en="Synthetic listing",
            status="live",
        )
        db.add(listing)
    db.flush()
    for listing_id in ids:
        for name, value in (
            ("lookup_outcome", "ok"),
            ("last_owner_since", "2024-01"),
            ("last_test_km", 25000),
            ("last_test_date", "2025-08-01"),
        ):
            db.add(
                Fact(
                    id=uuid.uuid4(),
                    listing_id=listing_id,
                    source="registry",
                    name=name,
                    value=value,
                    status="verified",
                    as_of=NOW.date(),
                )
            )
    db.commit()
    started = time.perf_counter()
    for listing_id in ids:
        response = evaluate(client, str(listing_id))
        assert response.status_code == 200, response.text
        assert len(response.json()["badges"]) == 2
    elapsed = time.perf_counter() - started
    assert elapsed < 30, f"200 live listings took {elapsed:.2f}s"


def test_037b_ac10_browse_badges_carry_derived_notice_flag(
    client, add_vehicle, engine, db: Session
) -> None:
    sign_up(client)
    listing_id, _ = draft(client, add_vehicle, engine)
    submit(client, listing_id)
    db.add(
        Fact(
            id=uuid.uuid4(),
            listing_id=listing_id,
            source="registry",
            name="original_use",
            value="leasing",
            status="verified",
            as_of=NOW.date(),
        )
    )
    db.commit()
    assert evaluate(client, listing_id).status_code == 200
    assert transition(client, listing_id, "live").status_code == 200
    [summary] = client.get("/api/v1/listings").json()["items"]
    assert summary["badges"] == [
        {"badge": "seller", "colour": "yellow", "has_notice": False},
        {"badge": "car", "colour": "grey", "has_notice": True},
    ]


# ---------- spec 043: transcription requests and the VIN ----------


def transcription_requests(db: Session) -> list[dict]:
    rows = db.scalars(select(Outbox).where(Outbox.event_type == TRANSCRIPTION_REQUESTED))
    return [row.payload for row in rows]


def test_043_ac1_a_read_document_requests_one_transcription(client, add_vehicle, engine, db):
    """043 AC-1 / TX-1: a read document emits one job; unreadable and other_car emit none."""
    sign_up(client)
    listing_id, [read, unreadable, other_car] = draft(client, add_vehicle, engine, documents=3)
    put_reading(client, reading(read, "vehicle_licence", [field("plate", PLATE)]))
    put_reading(client, {"document_id": unreadable, "outcome": "unreadable"})
    put_reading(client, {"document_id": other_car, "outcome": "other_car"})
    [payload] = transcription_requests(db)
    assert (payload["document_id"], payload["listing_id"]) == (read, listing_id)


def test_043_tx6_backfill_requests_every_read_document_of_the_listings(
    client, add_vehicle, engine, db, capsys
):
    """043 TX-6: one job per read document of the given listings, with no fact read again."""
    sign_up(client)
    listing_id, [first, second, unreadable] = draft(client, add_vehicle, engine, documents=3)
    put_reading(client, reading(first, "claims_report", []))
    put_reading(client, reading(second, "odometer_photo", []))
    put_reading(client, {"document_id": unreadable, "outcome": "unreadable"})
    db.execute(delete(Outbox))
    db.commit()
    facts_before = len(facts_of(engine, listing_id))

    jobs = request_transcripts(db, [uuid.UUID(listing_id), uuid.uuid4()], NOW)

    assert jobs == 2
    assert {payload["document_id"] for payload in transcription_requests(db)} == {first, second}
    assert len(facts_of(engine, listing_id)) == facts_before
    assert request_transcripts_main(["not-a-uuid"]) == 2
    assert "usage" in capsys.readouterr().err


def test_043_ac9_vin_facts_are_shown_to_the_seller_only(client, make_client, add_vehicle, engine):
    """043 AC-9 / GD-5: no `vin` or `vin_ending` fact in the public payload; the seller
    sees both."""
    sign_up(client)
    listing_id, [document_id] = draft(client, add_vehicle, engine, documents=1)
    submit(client, listing_id)
    fields = [
        field("vin", VIN),
        field("vin_ending", VIN[-5:]),
        field("claims_period.1.claims_count", 0),
    ]
    assert put_reading(client, reading(document_id, "claims_report", fields)).status_code == 200
    assert evaluate(client, listing_id).status_code == 200
    assert transition(client, listing_id, "live").status_code == 200

    public = make_client().get(f"/api/v1/listings/{listing_id}")
    [document] = public.json()["documents"]
    assert [fact["name"] for fact in document["facts"]] == ["claims_period.1.claims_count"]
    seller = client.get(f"/api/v1/listings/{listing_id}").json()
    assert {"vin", "vin_ending"} <= {fact["name"] for fact in seller["documents"][0]["facts"]}


def test_043_gd5_no_buyer_payload_holds_the_registry_vin(client, make_client, add_vehicle, engine):
    """043 GD-5 as decided in review: the public listing, the browse cards and the buyer's
    bids hold no `vin` key and no VIN string; the seller's own view keeps it."""
    sign_up(client)
    listing_id, _documents = live_with_evidence(client, add_vehicle, engine)
    buyer = make_client()
    sign_up(buyer, email="buyer@example.com", display_name="Buyer")
    assert buyer.post(f"/api/v1/listings/{listing_id}/bids", json={"amount": 60000}).is_success

    public = buyer.get(f"/api/v1/listings/{listing_id}")
    assert "vin" not in public.json()["car"]
    for response in (public, buyer.get("/api/v1/listings"), buyer.get("/api/v1/users/me/bids")):
        assert response.status_code == 200, response.text
        assert VIN not in response.text
    assert client.get(f"/api/v1/listings/{listing_id}").json()["car"]["vin"] == VIN


def test_043_answer_context_holds_no_vin_fact(client, add_vehicle, engine, db):
    """043 GD-5: the facts sent to the assistant leave the VIN out."""
    sign_up(client)
    listing_id, [document_id] = draft(client, add_vehicle, engine, documents=1)
    submit(client, listing_id)
    fields = [field("vin", VIN), field("vin_ending", VIN[-5:])]
    put_reading(client, reading(document_id, "claims_report", fields))
    names = {fact.name for fact in buyer_visible_facts(db, uuid.UUID(listing_id))}
    assert not names & {"vin", "vin_ending"}
