"""Search latency with 20,000 chunks (spec 004, performance NFR). Run by hand, not in CI.

    DATABASE_URL=... uv run python services/agent/scripts/measure_search.py

Point DATABASE_URL at a scratch database migrated to head (`make migrate-agent`). The script
adds 1,000 listings of 19 document chunks and one card each, with random vectors, runs
listing and card searches in every mode, prints p50 and p95, and deletes its rows again.
The query embedding is a local random vector, so the times are the database's alone; no
AWS call is made. There is no approximate vector index: the times are those of an exact
vector ranking over the filtered candidates, with the B-tree filter indexes and the GIN
full-text index.
"""

from __future__ import annotations

import io
import json
import os
import secrets
import statistics
import time
import uuid
from typing import Any

from agent.bedrock import BedrockClient, EmbeddingModel
from agent.db import make_engine, make_sessionmaker
from agent.models import VECTOR_DIMENSION
from agent.retrieval import card_candidates, listing_candidates, rank_chunks
from agent.schemas import SearchMode
from agent.settings import DEFAULT_EMBEDDING_MODEL_ID
from agent.tracing import Tracer
from sqlalchemy import text
from sqlalchemy.orm import Session, sessionmaker

LISTINGS = 1_000
DOCUMENT_CHUNKS_PER_LISTING = 19
SEARCHES = 200
MARKER_MODEL_ID = "measure-search"  # tags this script's rows so they can be deleted
# The system source: the data and queries need no seed.
RNG = secrets.SystemRandom()
WORDS = [
    "בלמים",
    "צמיגים",
    "מנוע",
    "תיבת",
    "הילוכים",
    "מצמד",
    "שמן",
    "מסנן",
    "תאונה",
    "פגוש",
    "פנס",
    "ליסינג",
    "טסט",
    "מוסך",
    "חשבונית",
    "brakes",
    "tyres",
    "engine",
    "gearbox",
    "clutch",
    "oil",
    "filter",
    "accident",
    "bumper",
    "headlight",
    "leasing",
    "test",
    "garage",
    "invoice",
    "timing",
    "belt",
    "suspension",
    "battery",
    "mileage",
    "owner",
    "recall",
]

INSERT_CHUNK = text(
    "INSERT INTO agent.chunks (id, kind, listing_id, document_id, page, position, text, "
    "embedded_text, embedding, embedding_model_id) VALUES (:id, :kind, :listing_id, "
    ":document_id, :page, :position, :text, :text, "
    "(SELECT array_agg(random() - 0.5)::vector FROM generate_series(1, :dimension)), :model)"
)


class RandomVectors:
    """Stands in for Bedrock: a random query vector, instantly."""

    def invoke_model(self, **_: Any) -> dict[str, Any]:
        vector = [RNG.gauss(0, 1) for _ in range(VECTOR_DIMENSION)]
        body = json.dumps({"embedding": vector, "inputTextTokenCount": 3})
        return {"body": io.BytesIO(body.encode())}


def sentence(words: int = 60) -> str:
    return " ".join(RNG.choices(WORDS, k=words))


def chunk_rows(listing_id: uuid.UUID) -> list[dict[str, Any]]:
    document_id = uuid.uuid4()
    rows = [
        {
            "kind": "document",
            "document_id": document_id,
            "page": position // 4 + 1,
            "position": position,
        }
        for position in range(DOCUMENT_CHUNKS_PER_LISTING)
    ]
    rows.append({"kind": "listing_card", "document_id": None, "page": None, "position": None})
    for row in rows:
        row.update(
            id=uuid.uuid4(),
            listing_id=listing_id,
            text=sentence(),
            dimension=VECTOR_DIMENSION,
            model=MARKER_MODEL_ID,
        )
    return rows


def load(sessions: sessionmaker[Session]) -> list[uuid.UUID]:
    listing_ids = [uuid.uuid4() for _ in range(LISTINGS)]
    with sessions.begin() as db:
        for listing_id in listing_ids:
            db.execute(INSERT_CHUNK, chunk_rows(listing_id))
        db.execute(text("ANALYZE agent.chunks"))
    return listing_ids


def search_ms(
    sessions: sessionmaker[Session],
    bedrock: BedrockClient,
    candidates: Any,
    query: str,
    top_k: int,
    mode: SearchMode,
) -> float:
    with sessions() as db:
        started = time.perf_counter()
        rank_chunks(db, bedrock, candidates, query, top_k, mode, {})
        return (time.perf_counter() - started) * 1000


def measure(sessions: sessionmaker[Session], bedrock: BedrockClient, ids: list[uuid.UUID]) -> None:
    for mode in SearchMode:
        times: dict[str, list[float]] = {"listing": [], "cards": []}
        for _ in range(SEARCHES):
            query = " ".join(RNG.choices(WORDS, k=4))
            listing = listing_candidates(RNG.choice(ids), None)
            cards = card_candidates(RNG.sample(ids, 200))
            times["listing"].append(search_ms(sessions, bedrock, listing, query, 8, mode))
            times["cards"].append(search_ms(sessions, bedrock, cards, query, 5, mode))
        for name, values in times.items():
            p95 = statistics.quantiles(values, n=20)[18]
            print(f"{mode:9} {name:8} p50 {statistics.median(values):6.1f} ms  p95 {p95:6.1f} ms")


def main() -> None:
    engine = make_engine(os.environ["DATABASE_URL"])
    sessions = make_sessionmaker(engine)
    bedrock = BedrockClient(
        RandomVectors(), Tracer(None), EmbeddingModel(DEFAULT_EMBEDDING_MODEL_ID, VECTOR_DIMENSION)
    )
    try:
        with sessions() as db:
            existing = db.scalar(text("SELECT count(*) FROM agent.chunks"))
        print(f"loading {LISTINGS * (DOCUMENT_CHUNKS_PER_LISTING + 1)} chunks ({existing} there)")
        listing_ids = load(sessions)
        measure(sessions, bedrock, listing_ids)
    finally:
        with sessions.begin() as db:
            db.execute(
                text("DELETE FROM agent.chunks WHERE embedding_model_id = :model"),
                {"model": MARKER_MODEL_ID},
            )
        engine.dispose()


if __name__ == "__main__":
    main()
