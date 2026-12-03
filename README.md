# TurboBid

A used-car auction where every listing gets a due-diligence brief with a source for each claim.

Mid-course project for Oz VeRuach "AI Augmented Backend Software Engineering".

- Spec: [`docs/spec.md`](docs/spec.md)
- Changelog: [`CHANGELOG.md`](CHANGELOG.md)
- Status: [`docs/status.md`](docs/status.md)

## Local development

Needs [uv](https://docs.astral.sh/uv/) and Docker. Python 3.12 is installed by uv if missing.

```sh
cp .env.example .env      # then set SESSION_SECRET (32+ characters)
make install              # uv sync: libs/common and services/listing, editable
make db                   # Postgres 16 + pgvector in Docker (docker-compose.yml)
make run                  # migrate, then listing-service on http://localhost:8001
make run-relay            # the outbox relay: sends listing-service events to SQS (ADR 001)
make test                 # pytest against real Postgres (TEST_DATABASE_URL; the database is recreated)
make lint                 # ruff check + ruff format --check
make openapi              # regenerate contracts/openapi/*.json after changing a route
make run-agent            # migrate, then agent-service on http://localhost:8002 (services/agent/README.md)
```

| Path | Holds |
|---|---|
| `libs/common` | Shared package `tb_common`: problem+json errors, request id, JSON logs, settings, session verifier |
| `services/listing` | listing-service (FastAPI): users, sessions, plate lookup, listings; Alembic migrations in `migrations/` |
| `services/agent` | agent-service (FastAPI): document chunks, embeddings, fused retrieval; Alembic migrations in `migrations/` |
| `contracts/openapi/<service>.json` | Generated contracts; CI fails if one is stale |
