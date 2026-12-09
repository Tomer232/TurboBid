"""Embedding model changes and re-embedding: R-3.b, R-3.c (AC-15)."""

from __future__ import annotations

import uuid

import pytest
from agent.models import Chunk, CorpusEmbedding
from agent.reembed import reembed
from agent.tracing import Tracer
from agent_testkit import (
    FakeBedrockRuntime,
    FakeLangfuse,
    put_card,
    seed_document_chunks,
    stats_row,
)
from sqlalchemy import select
from sqlalchemy.orm import Session
from tb_common.errors import ProblemError

NEW_MODEL = "cohere.embed-v4:0"
KEY = {"make_code": "413", "model_code": "1092", "year": 2019}


class StopsAfter(FakeBedrockRuntime):
    """A runtime that is cut off (the process stopped) after `limit` successful calls."""

    def __init__(self, limit: int) -> None:
        super().__init__()
        self.limit = limit

    def invoke_model(self, **kwargs):
        if len(self.calls) == self.limit:
            raise KeyboardInterrupt
        return super().invoke_model(**kwargs)


def store_corpus(client, listing_service) -> uuid.UUID:
    listing_id = uuid.uuid4()
    seed_document_chunks(client, uuid.uuid4(), listing_id, ["Clutch replaced.", "Oil."])
    put_card(client, listing_id, "Toyota Corolla 2019")
    listing_service.add(stats_row(**KEY))
    assert client.put("/internal/v1/chunks/model-stats", json=KEY).status_code == 200
    return listing_id


def corpus(engine) -> tuple[dict[uuid.UUID, tuple[str, list[float]]], tuple[str, int]]:
    with Session(engine) as s:
        chunks = {c.id: (c.embedding_model_id, list(c.embedding)) for c in s.scalars(select(Chunk))}
        stored = s.get(CorpusEmbedding, 1)
        return chunks, (stored.model_id, stored.dimension)


def test_ac15_changed_model_refuses_writes_and_search_until_reembed(
    client, app, engine, install_bedrock, listing_service
):
    """AC-15 / R-3.b, R-3.c: after EMBEDDING_MODEL_ID changes, a search and each write
    answer 409 embedding_model_mismatch; reembed gives every chunk a new embedding and
    updates the stored pair; then search works."""
    listing_id = store_corpus(client, listing_service)
    before, pair = corpus(engine)
    assert pair == ("amazon.titan-embed-text-v2:0", 1024)
    runtime = FakeBedrockRuntime()
    bedrock = install_bedrock(runtime, model_id=NEW_MODEL)

    refused = [
        client.post(
            "/internal/v1/retrieval/search", json={"query": "clutch", "listing_id": str(listing_id)}
        ),
        client.post(
            "/internal/v1/retrieval/listing-cards",
            json={"query": "corolla", "listing_ids": [str(listing_id)]},
        ),
        client.put(f"/internal/v1/chunks/listing-cards/{listing_id}", json={"text": "New card"}),
        client.put("/internal/v1/chunks/model-stats", json=KEY),
        client.post("/internal/v1/chunks/model-stats/refresh"),
    ]
    for resp in refused:
        assert resp.status_code == 409, resp.text
        assert resp.json()["code"] == "embedding_model_mismatch"
    with pytest.raises(ProblemError) as exc:
        seed_document_chunks(client, uuid.uuid4(), listing_id, ["New note."])
    assert exc.value.code == "embedding_model_mismatch"
    assert runtime.calls == []

    assert reembed(app.state.sessionmaker, bedrock, Tracer(None)) == len(before)

    after, pair = corpus(engine)
    assert pair == (NEW_MODEL, 1024)
    assert set(after) == set(before)
    for chunk_id, (model_id, vector) in after.items():
        assert model_id == NEW_MODEL
        assert vector != before[chunk_id][1]
    assert set(runtime.models) == {NEW_MODEL}
    resp = client.post(
        "/internal/v1/retrieval/search", json={"query": "clutch", "listing_id": str(listing_id)}
    )
    assert resp.status_code == 200 and resp.json()["results"]


def test_ac15_interrupted_reembed_resumes_without_embedding_twice(
    client, app, engine, install_bedrock, listing_service
):
    """AC-15 / R-3.c: a run stopped halfway, run again, finishes; no chunk is embedded twice."""
    store_corpus(client, listing_service)
    total = len(corpus(engine)[0])
    assert total == 4

    stopped = StopsAfter(limit=2)
    try:
        reembed(app.state.sessionmaker, install_bedrock(stopped, model_id=NEW_MODEL), Tracer(None))
    except KeyboardInterrupt:
        pass
    else:
        raise AssertionError("the first run should have been cut off")
    assert corpus(engine)[1][0] != NEW_MODEL  # the pair changes only when every chunk is done

    resumed = FakeBedrockRuntime()
    reembed(app.state.sessionmaker, install_bedrock(resumed, model_id=NEW_MODEL), Tracer(None))

    assert len(stopped.calls) == 2 and len(resumed.calls) == total - 2
    assert not set(stopped.calls) & set(resumed.calls)
    chunks, pair = corpus(engine)
    assert pair[0] == NEW_MODEL and {model for model, _ in chunks.values()} == {NEW_MODEL}


def test_nf29_reembed_traces_one_summary(client, app, engine, install_bedrock, listing_service):
    """NF-29: the re-embed command traces one summary, not one trace per chunk."""
    store_corpus(client, listing_service)
    langfuse = FakeLangfuse()
    bedrock = install_bedrock(FakeBedrockRuntime(), model_id=NEW_MODEL)

    reembed(app.state.sessionmaker, bedrock, Tracer(langfuse))

    (summary,) = langfuse.observations
    assert summary.started["name"] == "reembed" and summary.started["model"] == NEW_MODEL
    assert {"metadata": {"chunks": 4}} in summary.updates
    assert summary.ended
