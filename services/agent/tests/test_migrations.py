"""Migrations: NF-32, NF-41 (AC-18)."""

from __future__ import annotations

from agent_testkit import alembic_config, drop_agent_schema
from alembic import command
from sqlalchemy import create_engine, inspect, text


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
