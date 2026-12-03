"""Migrations: NF-32, NF-41 (AC-18)."""

from __future__ import annotations

from agent_testkit import alembic_config, drop_agent_schema
from alembic import command
from sqlalchemy import create_engine, inspect, text


def test_ac18_migration_applies_on_empty_database_and_downgrades(database_url, engine):
    """AC-18: on a database that has the `vector` extension and nothing of agent-service,
    the migration creates the tables with the vector and full-text indexes, and downgrades
    cleanly."""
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
        "alembic_version",
    }
    indexes = {i["name"] for i in insp.get_indexes("chunks", schema="agent")}
    assert {
        "ix_chunks_embedding",
        "ix_chunks_search_vector",
        "uq_chunks_one_card_per_listing",
        "uq_chunks_one_stats_per_model",
    } <= indexes
    with check.connect() as conn:
        methods = dict(
            conn.execute(
                text(
                    "SELECT indexname, indexdef FROM pg_indexes WHERE schemaname = 'agent' "
                    "AND indexname IN ('ix_chunks_embedding', 'ix_chunks_search_vector')"
                )
            ).all()
        )
    assert "USING hnsw (embedding vector_cosine_ops)" in methods["ix_chunks_embedding"]
    assert "USING gin (search_vector)" in methods["ix_chunks_search_vector"]

    command.downgrade(cfg, "base")
    assert inspect(check).get_table_names(schema="agent") == ["alembic_version"]

    command.upgrade(cfg, "head")  # leave the database as the other tests expect it
    check.dispose()
