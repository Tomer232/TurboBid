"""Migrations: NF-32, NF-41 (AC-18)."""

from __future__ import annotations

import uuid

from agent.models import Chunk, ChunkKind
from agent_testkit import (
    alembic_config,
    drop_agent_schema,
    put_card,
    seed_document_chunks,
    stats_row,
)
from alembic import command
from fastapi.testclient import TestClient
from sqlalchemy import Engine, create_engine, inspect, select, text
from sqlalchemy.orm import Session


def test_ac18_migration_applies_on_empty_database_and_downgrades(database_url, engine):
    """AC-18: on a database that has the `vector` extension and nothing of agent-service,
    the migration creates the tables, the full-text index and the filter indexes, no
    approximate vector index, and downgrades cleanly."""
    engine.dispose()  # the app's pooled connections must not outlive the tables
    drop_agent_schema(database_url)
    check = create_engine(database_url)
    with check.connect() as conn:
        assert conn.scalar(text("SELECT count(*) FROM pg_extension WHERE extname = 'vector'"))
        assert not conn.scalar(text("SELECT count(*) FROM pg_namespace WHERE nspname = 'agent'"))
    cfg = alembic_config(database_url)

    command.upgrade(cfg, "head")

    insp = inspect(check)
    assert set(insp.get_table_names(schema="agent")) == {
        "chunks",
        "corpus_embedding",
        "document_chunk_state",
        "document_text",
        "alembic_version",
    }
    with check.connect() as conn:
        definitions = dict(
            conn.execute(
                text(
                    "SELECT indexname, indexdef FROM pg_indexes "
                    "WHERE schemaname = 'agent' AND tablename = 'chunks'"
                )
            ).all()
        )
    assert {
        "pk_chunks",
        "ix_chunks_search_vector",
        "ix_chunks_listing_id_kind",
        "ix_chunks_document_id",
        "uq_chunks_one_card_per_listing",
        "uq_chunks_one_stats_per_model",
    } == set(definitions)
    assert "USING gin (search_vector)" in definitions["ix_chunks_search_vector"]
    # Exact vector ranking: no approximate index that would filter after its scan.
    assert not [d for d in definitions.values() if "hnsw" in d or "ivfflat" in d]

    command.downgrade(cfg, "base")
    assert inspect(check).get_table_names(schema="agent") == ["alembic_version"]

    command.upgrade(cfg, "head")  # leave the database as the other tests expect it
    check.dispose()


def test_ac9_migration_deletes_document_chunks_only(
    database_url: str, engine: Engine, client: TestClient, listing_service
) -> None:
    """037a CK-4: upgrading a populated 027 corpus removes page-derived evidence."""
    cfg = alembic_config(database_url)
    listing_id = uuid.uuid4()
    seed_document_chunks(client, uuid.uuid4(), listing_id, ["Legacy page text"])
    put_card(client, listing_id, "Toyota Corolla")
    listing_service.add(stats_row())
    stats = {"make_code": "413", "model_code": "1092", "year": 2019}
    assert client.put("/internal/v1/chunks/model-stats", json=stats).status_code == 200
    with Session(engine) as db:
        preserved = {
            (chunk.id, chunk.embedded_text, tuple(chunk.embedding))
            for chunk in db.scalars(select(Chunk).where(Chunk.kind != ChunkKind.document))
        }

    # Build the fixture with the current ORM before dropping the 051d card column.
    # Downgrading 0003 leaves the legacy document rows intact for the upgrade.
    command.downgrade(cfg, "0002")
    try:
        with engine.connect() as conn:
            assert conn.scalar(text("SELECT count(*) FROM agent.chunks WHERE kind = 'document'"))
    finally:
        command.upgrade(cfg, "head")

    assert len(preserved) == 2
    with Session(engine) as db:
        remaining = db.scalars(select(Chunk)).all()
        assert all(chunk.card_revision is None for chunk in remaining)
        assert {chunk.kind for chunk in remaining} == {
            ChunkKind.listing_card,
            ChunkKind.model_stats,
        }
        assert {(c.id, c.embedded_text, tuple(c.embedding)) for c in remaining} == preserved
