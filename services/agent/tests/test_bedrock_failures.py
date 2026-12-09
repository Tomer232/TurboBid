"""Bedrock throttled or down: NF-2, NF-3 (AC-16)."""

from __future__ import annotations

import uuid

from agent_testkit import seed_document_chunks
from botocore.exceptions import ClientError, EndpointConnectionError


def test_ac16_search_and_card_answer_503_when_bedrock_is_down(client, bedrock):
    """NF-3: the read path answers the same 503; 5xx and connection errors are retried too."""
    listing_id = uuid.uuid4()
    seed_document_chunks(client, uuid.uuid4(), listing_id, ["Clutch replaced."])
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
