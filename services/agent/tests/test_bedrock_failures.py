"""Bedrock throttled or down: NF-2, NF-3 (AC-16)."""

from __future__ import annotations

import uuid

from agent.models import Chunk
from agent_testkit import document_body, put_document, throttling_error
from botocore.exceptions import ClientError, EndpointConnectionError
from sqlalchemy import select
from sqlalchemy.orm import Session


def document_rows(engine, document_id: uuid.UUID) -> list[tuple[uuid.UUID, str]]:
    with Session(engine) as s:
        return [
            (c.id, c.text)
            for c in s.scalars(
                select(Chunk).where(Chunk.document_id == document_id).order_by(Chunk.position)
            )
        ]


def test_ac16_throttled_twice_then_succeeds(client, engine, bedrock):
    """AC-16 / NF-2: two throttled answers are retried and the request succeeds."""
    bedrock.failures = [throttling_error(), throttling_error()]
    document_id = uuid.uuid4()

    result = put_document(client, document_id, document_body(uuid.uuid4(), ["Clutch replaced."]))

    assert result == {"chunks": 1, "embedded": 1}
    assert len(bedrock.calls) == 3
    assert len(document_rows(engine, document_id)) == 1


def test_ac16_failing_every_attempt_is_503_and_changes_nothing(client, engine, bedrock):
    """AC-16 / NF-3: after 3 retries the answer is 503 embedding_unavailable with Retry-After,
    and a document that had chunks before still has exactly those."""
    document_id, listing_id = uuid.uuid4(), uuid.uuid4()
    put_document(client, document_id, document_body(listing_id, ["Old page one.", "Old two."]))
    before = document_rows(engine, document_id)
    bedrock.calls.clear()
    bedrock.fail_always = throttling_error()

    resp = client.put(
        f"/internal/v1/chunks/documents/{document_id}",
        json=document_body(listing_id, ["Old page one.", "A new page two."]),
    )

    assert resp.status_code == 503
    assert resp.headers["content-type"].startswith("application/problem+json")
    assert resp.json()["code"] == "embedding_unavailable"
    assert int(resp.headers["retry-after"]) > 0
    assert len(bedrock.calls) == 4  # the first attempt and 3 retries
    assert document_rows(engine, document_id) == before


def test_ac16_search_and_card_answer_503_when_bedrock_is_down(client, bedrock):
    """NF-3: the read path answers the same 503; 5xx and connection errors are retried too."""
    listing_id = uuid.uuid4()
    put_document(client, uuid.uuid4(), document_body(listing_id, ["Clutch replaced."]))
    server_error = ClientError(
        {"Error": {"Code": "InternalServerException"}, "ResponseMetadata": {"HTTPStatusCode": 500}},
        "InvokeModel",
    )
    bedrock.failures = [server_error, EndpointConnectionError(endpoint_url="https://bedrock")]
    resp = client.post(
        "/internal/v1/retrieval/search", json={"query": "clutch", "listing_id": str(listing_id)}
    )
    assert resp.status_code == 200

    bedrock.fail_always = server_error
    for resp in (
        client.post(
            "/internal/v1/retrieval/search", json={"query": "clutch", "listing_id": str(listing_id)}
        ),
        client.put(f"/internal/v1/chunks/listing-cards/{listing_id}", json={"text": "A card"}),
    ):
        assert resp.status_code == 503
        assert resp.json()["code"] == "embedding_unavailable"
        assert "retry-after" in resp.headers
