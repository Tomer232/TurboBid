"""Langfuse tracing: NF-29, NF-20 (AC-17). AC-4 and AC-8 also run without a working
Langfuse (WITHOUT_WORKING_LANGFUSE in test_documents.py and test_retrieval.py)."""

from __future__ import annotations

import uuid

import pytest
from agent.settings import Settings
from agent.tracing import Tracer, tracer_from_settings
from agent_testkit import AWS_REGION, FakeLangfuse, document_body, put_document


def test_ac17_one_trace_per_embedding_call_with_ids(client, bedrock, install_bedrock):
    """AC-17 / NF-29: a document store traces each embedding call with model, token count,
    the document id and the listing id; a search traces the listing id."""
    langfuse = FakeLangfuse()
    install_bedrock(bedrock, Tracer(langfuse))
    document_id, listing_id = uuid.uuid4(), uuid.uuid4()

    result = put_document(
        client, document_id, document_body(listing_id, ["Clutch replaced.", "Oil.", "Tyres."])
    )

    assert len(langfuse.observations) == result["embedded"] == len(bedrock.calls) == 3
    for observation in langfuse.observations:
        assert observation.started["as_type"] == "embedding"
        assert observation.started["model"] == "amazon.titan-embed-text-v2:0"
        assert observation.started["metadata"] == {
            "listing_id": str(listing_id),
            "document_id": str(document_id),
        }
        assert any("input" in u.get("usage_details", {}) for u in observation.updates)
        assert observation.ended

    langfuse.observations.clear()
    client.post(
        "/internal/v1/retrieval/search", json={"query": "clutch", "listing_id": str(listing_id)}
    )
    (search_trace,) = langfuse.observations
    assert search_trace.started["metadata"] == {"listing_id": str(listing_id)}


@pytest.mark.nodb
def test_nf29_tracing_off_without_keys():
    """NF-29: Langfuse keys come from settings; without them nothing is sent."""
    tracer = tracer_from_settings(Settings(database_url="unused", aws_region=AWS_REGION))
    assert tracer.start("embedding", model_id="m", metadata={}) is None
    tracer.flush()
