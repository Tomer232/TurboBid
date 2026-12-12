"""Listing cards: R-5.a (AC-7)."""

from __future__ import annotations

import uuid

from agent.models import Chunk, ChunkKind
from agent_testkit import put_card
from sqlalchemy import select
from sqlalchemy.orm import Session


def test_ac7_card_replaced_and_same_text_not_embedded_again(client, engine, bedrock):
    """AC-7 / R-5.a, NF-6: two texts leave one card with the second; the same text again
    makes no embedding call."""
    listing_id = uuid.uuid4()
    assert put_card(client, listing_id, "טויוטה קורולה 2019, 85,000 ק״מ") == {"embedded": True}
    assert put_card(client, listing_id, "Toyota Corolla 2019, 86,000 km") == {"embedded": True}
    calls = len(bedrock.calls)

    assert put_card(client, listing_id, "Toyota Corolla 2019, 86,000 km") == {"embedded": False}

    assert len(bedrock.calls) == calls == 2
    with Session(engine) as s:
        cards = s.scalars(select(Chunk).where(Chunk.kind == ChunkKind.listing_card)).all()
    assert [(c.listing_id, c.text, c.embedded_text) for c in cards] == [
        (listing_id, "Toyota Corolla 2019, 86,000 km", "Toyota Corolla 2019, 86,000 km")
    ]


def test_r5_empty_card_text_refused(client):
    resp = client.put(f"/internal/v1/chunks/listing-cards/{uuid.uuid4()}", json={"text": ""})
    assert resp.status_code == 422
    assert resp.json()["code"] == "validation_error"


def test_051d_r5_reject_late_cards_and_skip_stale_similarity(client, bedrock) -> None:
    key = str(uuid.uuid4())
    url = f"/internal/v1/chunks/listing-cards/{key}"
    search = "/internal/v1/retrieval/listing-cards"
    body = {"query": "routine", "listing_ids": [key], "revisions": {key: 3}}
    assert client.put(url, json={"text": "routine", "evaluation_revision": 2}).json()["embedded"]
    assert client.post(search, json=body).json()["results"] == []
    for revision in (1, 2, 3):
        response = client.put(
            url,
            json={"text": "routine" if revision == 3 else "stale", "evaluation_revision": revision},
        )
        assert response.json() == {"embedded": False}
    assert client.put(url, json={"text": "legacy"}).json() == {"embedded": False}
    assert len(bedrock.calls) == 1
    assert client.post(search, json=body).json()["results"][0]["listing_id"] == key
