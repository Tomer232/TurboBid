"""Fact-only document chunks and deletion (037a CK-1 to CK-3, 004 R-2)."""

from __future__ import annotations

import uuid

import pytest
from agent.chunking import document_pieces
from agent.models import Chunk
from agent.schemas import DocumentReading, ReadField
from agent_testkit import WITHOUT_WORKING_LANGFUSE, put_card, seed_document_chunks
from fastapi.testclient import TestClient
from sqlalchemy import Engine, select
from sqlalchemy.orm import Session


@pytest.mark.nodb
def test_ck1_chunk_groups_and_first_field_page() -> None:
    fields = [
        ("plate", "1234567", "1234567", 1, "verified"),
        ("use", "private", "Private use", 1, "verified"),
        ("odometer", 123456, "123456 km", 1, "verified"),
        ("inspection.finding.brakes", "minor", "Brakes squeak", 2, "verified"),
        ("inspection.odometer", 123456, "123456 km", 1, "verified"),
        ("equipment.1", "Immobiliser", "Immobiliser", 3, "verified"),
        ("equipment.2", "ABS", "ABS", 1, "verified"),
        ("note.1", "Spare wheel present", "Spare wheel present", 4, "verified"),
        ("note.2", "Rear window scratched", "Rear window scratched", 5, "verified"),
        ("note.3", "Front window repaired", "Front window repaired", 6, "unverified"),
    ]
    reading = DocumentReading(
        document_id=uuid.uuid4(),
        outcome="read",
        document_type="insurance_policy",
        read_method="text",
        fields=[
            ReadField(name=name, value=value, quote=quote, page=page, status=status)
            for name, value, quote, page, status in fields
        ],
    )

    inspection, equipment, note_one, note_two = document_pieces(reading)

    assert [piece.page for piece in (inspection, equipment, note_one, note_two)] == [2, 3, 4, 5]
    assert "בלמים / Brakes" in inspection.text
    assert "123456 km" in inspection.text
    assert "Immobiliser" in equipment.text and "ABS" in equipment.text
    assert note_one.text == 'הערה על הרכב / Car note: Spare wheel present\n"Spare wheel present"'
    assert "Rear window scratched" in note_two.text
    assert equipment.embedded_text.startswith("Insurance policy / פוליסת ביטוח\n")


@WITHOUT_WORKING_LANGFUSE
def test_r2_only_changed_chunks_are_embedded(client, bedrock) -> None:
    document_id, listing_id = uuid.uuid4(), uuid.uuid4()
    seed_document_chunks(client, document_id, listing_id, ["Brakes replaced.", "Oil changed."])
    seed_document_chunks(client, document_id, listing_id, ["Brakes replaced.", "Filter changed."])

    assert len(bedrock.calls) == 3
    assert bedrock.calls[-1].endswith("Filter changed.")


def test_delete_removes_only_that_document(client: TestClient, engine: Engine) -> None:
    gone, kept, listing_id = uuid.uuid4(), uuid.uuid4(), uuid.uuid4()
    seed_document_chunks(client, gone, listing_id, ["Brakes replaced.", "Oil changed."])
    seed_document_chunks(client, kept, listing_id, ["Invoice for new brake pads."])
    put_card(client, listing_id, "Toyota Corolla 2019")

    assert client.delete(f"/internal/v1/chunks/documents/{gone}").status_code == 204
    assert client.delete(f"/internal/v1/chunks/documents/{gone}").status_code == 204
    with Session(engine) as db:
        assert set(db.scalars(select(Chunk.document_id))) == {None, kept}


def test_ac15_removed_put_path_returns_not_found(client: TestClient) -> None:
    response = client.put(
        f"/internal/v1/chunks/documents/{uuid.uuid4()}",
        json={"pages": [{"page": 1, "text": "Legacy page text"}]},
    )
    assert response.status_code == 404
    assert response.json()["code"] == "not_found"
