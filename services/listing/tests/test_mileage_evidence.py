"""Mileage evidence through evaluate: spec 022 MU-1 to MU-6 (AC-1 to AC-5, AC-9, AC-11),
which replaced spec 019's block, and spec 019 ME-6 and MM-1 (019 AC-8, AC-17)."""

from __future__ import annotations

import uuid
from datetime import UTC, date, datetime

import pytest
from listing.models import Badge, Listing, Mileage, Ownership
from listing_testkit import add_document, create_listing, pdf_bytes, sign_up, transition
from sqlalchemy import select, update
from sqlalchemy.orm import Session

NOW = datetime(2026, 12, 3, 9, 0, tzinfo=UTC)
PLATE = "1234567"
VIN = "TESTVIN0000000001"
MILEAGE_NUDGES = ["garage_invoice", "inspection_report"]
UNVERIFIED = "history.mileage_unverified"


@pytest.fixture(autouse=True)
def _fixed_clock(clock):
    clock.set(NOW)
    return clock


def add_mileage_row(engine, never_tested: bool) -> None:
    """The registry's mileage row and one owner: no reading for a never-tested car (G-7.d).
    A tested car's reading is below the typed 31,000 km, which spec 021 LS-8 requires."""
    with Session(engine) as session:
        session.add(
            Mileage(
                plate=PLATE,
                last_test_km=None if never_tested else 30000,
                never_tested=never_tested,
                first_registered=date(2024, 3, 1),
                structural_change=False,
                lpg_added=False,
                colour_changed=False,
                tyre_changed=False,
            )
        )
        session.add(Ownership(plate=PLATE, start_month="2024-03", owner_type="private"))
        session.commit()


def submitted(
    client, add_vehicle, engine, documents: int = 0, never_tested: bool | None = True
) -> tuple[str, list[str]]:
    """A `checking` listing with `documents` uploaded files. `never_tested=None` gives a car
    with no mileage row at all."""
    sign_up(client)
    add_vehicle(PLATE)
    if never_tested is not None:
        add_mileage_row(engine, never_tested)
    listing_id = create_listing(client, PLATE, mileage=31000)["id"]
    document_ids = []
    for seed in range(documents):
        resp = add_document(client, listing_id, pdf_bytes(seed=seed + 1))
        assert resp.status_code == 201, resp.text
        document_ids.append(resp.json()["id"])
    assert client.post(f"/api/v1/listings/{listing_id}/submit").status_code == 202
    return listing_id, document_ids


def field(name: str, value, status: str = "verified") -> dict:
    return {"name": name, "value": value, "quote": f"{name}: {value}", "page": 1, "status": status}


def put_reading(client, document_id: str, document_type: str, fields: list[dict]) -> dict:
    """A read document. A dashboard photo carries no date, so it is dated by its upload."""
    photo = document_type == "odometer_photo"
    body = {
        "document_id": document_id,
        "outcome": "read",
        "document_type": document_type,
        "read_method": "image" if photo else "text",
        "issue_date": None if photo else "2026-11-30",
        "issuer": "Garage",
        "fields": fields,
    }
    resp = client.put(f"/internal/v1/documents/{document_id}/reading", json=body)
    assert resp.status_code == 200, resp.text
    return resp.json()


def evaluate(client, listing_id: str) -> dict:
    resp = client.post(f"/internal/v1/listings/{listing_id}/evaluate")
    assert resp.status_code == 200, resp.text
    return resp.json()


def mileage_label(engine, listing_id: str) -> str | None:
    with Session(engine) as session:
        return session.get(Listing, uuid.UUID(listing_id)).mileage_label


def history(result: dict) -> dict:
    return next(b for b in result["badges"] if b["badge"] == "history")


def history_rule_ids(result: dict) -> list[str]:
    return [reason["rule_id"] for reason in history(result)["reasons"]]


# ---------- no mileage source: goes live with History yellow (spec 022 MU-1 to MU-6) ----------


def test_022_ac1_never_tested_without_documents_is_not_blocked(client, add_vehicle, engine):
    """AC-1 / MU-1 / MU-2 / MU-5: History yellow, the typed mileage in the reason."""
    listing_id, _ = submitted(client, add_vehicle, engine)
    result = evaluate(client, listing_id)
    assert result["blocked"] is None
    assert history(result)["colour"] == "yellow"
    reason = next(r for r in history(result)["reasons"] if r["rule_id"] == UNVERIFIED)
    assert reason["params"] == {"mileage": 31000}
    assert "odometer_photo" in history(result)["nudges"]
    assert mileage_label(engine, listing_id) == "seller_reported"


def test_022_ac2_odometer_photo_stops_the_rule(client, add_vehicle, engine):
    """AC-2 / MU-5: a verified photo reading; the mileage is still the seller's own."""
    listing_id, [photo] = submitted(client, add_vehicle, engine, documents=1)
    put_reading(client, photo, "odometer_photo", [field("odometer", 31200)])
    result = evaluate(client, listing_id)
    assert result["blocked"] is None
    assert UNVERIFIED not in history_rule_ids(result)
    assert mileage_label(engine, listing_id) == "seller_reported"


def test_022_mu2_dated_garage_invoice_stops_the_rule_and_confirms_the_mileage(
    client, add_vehicle, engine
):
    """MU-2 / MU-5: any document type with a verified reading counts."""
    listing_id, [invoice] = submitted(client, add_vehicle, engine, documents=1)
    put_reading(client, invoice, "garage_invoice", [field("odometer", 29000)])
    assert UNVERIFIED not in history_rule_ids(evaluate(client, listing_id))
    assert mileage_label(engine, listing_id) == "confirmed_by_document"


@pytest.mark.parametrize("outcome", ["unreadable", "unverified", "other_car"])
def test_022_ac3_a_reading_that_does_not_count_leaves_the_rule_firing(
    client, add_vehicle, engine, outcome
):
    """AC-3 / MU-2: an unreadable document, an unverified reading, another car's document."""
    listing_id, [photo] = submitted(client, add_vehicle, engine, documents=1)
    if outcome == "unverified":
        put_reading(client, photo, "odometer_photo", [field("odometer", 31200, "unverified")])
    else:
        body = {"document_id": photo, "outcome": outcome}
        if outcome == "unreadable":
            body["unreadable_reason"] = "illegible"
        else:
            body["document_type"] = "odometer_photo"
        resp = client.put(f"/internal/v1/documents/{photo}/reading", json=body)
        assert resp.json() == {"status": outcome}
    result = evaluate(client, listing_id)
    assert result["blocked"] is None
    assert UNVERIFIED in history_rule_ids(result)


def test_022_ac4_tested_car_without_documents_has_no_such_reason(client, add_vehicle, engine):
    """AC-4 / MU-2: a car with a registry reading."""
    listing_id, _ = submitted(client, add_vehicle, engine, never_tested=False)
    assert UNVERIFIED not in history_rule_ids(evaluate(client, listing_id))
    assert mileage_label(engine, listing_id) == "registry"


def test_022_ac5_car_without_a_mileage_row_gets_the_reason(client, add_vehicle, engine):
    """AC-5 / MU-3: no mileage row at all, so `never_tested` is false; 019 ME-5 is gone."""
    listing_id, _ = submitted(client, add_vehicle, engine, never_tested=None)
    result = evaluate(client, listing_id)
    assert result["blocked"] is None
    assert UNVERIFIED in history_rule_ids(result)


def test_022_ac9_licence_block_still_stops_a_never_tested_listing(client, add_vehicle, engine):
    """AC-9 / MU-1: the licence block is the only block left, with its fields."""
    listing_id, [licence] = submitted(client, add_vehicle, engine, documents=1)
    put_reading(
        client,
        licence,
        "vehicle_licence",
        [field("plate", "12-345-67"), field("vin", "OTHERVIN000000009")],
    )
    assert evaluate(client, listing_id)["blocked"] == {
        "code": "licence_mismatch",
        "fields": [{"name": "vin", "registry": VIN, "licence": "OTHERVIN000000009"}],
    }


def test_022_ac11_live_listing_whose_photo_is_removed_stays_live_with_the_reason(
    client, add_vehicle, engine
):
    """AC-11 / MU-6."""
    listing_id, [photo] = submitted(client, add_vehicle, engine, documents=1)
    put_reading(client, photo, "odometer_photo", [field("odometer", 31200)])
    assert UNVERIFIED not in history_rule_ids(evaluate(client, listing_id))
    assert transition(client, listing_id, "live").status_code == 200
    resp = client.delete(f"/api/v1/listings/{listing_id}/documents/{photo}")
    assert resp.status_code == 204, resp.text
    result = evaluate(client, listing_id)
    assert result["blocked"] is None
    assert UNVERIFIED in history_rule_ids(result)
    assert client.get(f"/api/v1/listings/{listing_id}").json()["status"] == "live"
    assert mileage_label(engine, listing_id) == "seller_reported"


def test_019_me4_the_registry_facts_stored_at_submit_decide(client, add_vehicle, engine):
    """ME-4: a first test that lands between submit and evaluate is judged as submitted."""
    listing_id, _ = submitted(client, add_vehicle, engine)
    with Session(engine) as session:
        session.execute(
            update(Mileage)
            .where(Mileage.plate == PLATE)
            .values(never_tested=False, last_test_km=31000)
        )
        session.commit()
    assert UNVERIFIED in history_rule_ids(evaluate(client, listing_id))


def test_nf6_the_result_is_the_same_when_repeated(client, add_vehicle, engine, db):
    """NF-6: the same facts give the same badges."""
    listing_id, _ = submitted(client, add_vehicle, engine)
    assert evaluate(client, listing_id) == evaluate(client, listing_id)
    assert len(db.scalars(select(Badge)).all()) == 3


# ---------- the seller's mileage nudges (019 ME-6) ----------


def live_listing(client, add_vehicle, engine, never_tested: bool, document_type: str | None):
    """A live listing; with `document_type`, one document reading 29,000 km."""
    documents = 1 if document_type else 0
    listing_id, document_ids = submitted(client, add_vehicle, engine, documents, never_tested)
    if document_type:
        put_reading(client, document_ids[0], document_type, [field("odometer", 29000)])
    assert evaluate(client, listing_id)["blocked"] is None
    assert transition(client, listing_id, "live").status_code == 200
    return listing_id


@pytest.mark.parametrize(
    ("never_tested", "document_type", "label", "nudges"),
    [
        (True, "odometer_photo", "seller_reported", MILEAGE_NUDGES),
        (True, "garage_invoice", "confirmed_by_document", []),
        (False, None, "registry", []),
    ],
)
def test_ac8_seller_sees_mileage_nudges_for_a_seller_reported_mileage(
    client, make_client, add_vehicle, engine, never_tested, document_type, label, nudges
):
    """AC-8 / ME-6 / NF-24: in the seller's view only."""
    listing_id = live_listing(client, add_vehicle, engine, never_tested, document_type)
    seller_view = client.get(f"/api/v1/listings/{listing_id}").json()
    assert seller_view["mileage_label"] == label
    assert seller_view["mileage_nudges"] == nudges
    public_view = make_client().get(f"/api/v1/listings/{listing_id}").json()
    assert "mileage_nudges" not in public_view


def test_ac17_photo_far_from_the_typed_mileage_is_stored_as_a_history_reason(
    client, add_vehicle, engine
):
    """AC-17 / MM-1 / MM-3 / MM-4 through evaluate: not blocked, History yellow."""
    listing_id, [photo] = submitted(client, add_vehicle, engine, documents=1)
    put_reading(client, photo, "odometer_photo", [field("odometer", 80000)])
    result = evaluate(client, listing_id)
    assert result["blocked"] is None
    assert history(result)["colour"] == "yellow"
    reason = next(
        r for r in history(result)["reasons"] if r["rule_id"] == "history.mileage_photo_mismatch"
    )
    assert reason["params"] == {"typed_km": 31000, "photo_km": 80000}
    assert "odometer_photo" in history(result)["nudges"]
