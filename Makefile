# Developer commands. Requires uv (https://docs.astral.sh/uv/) and Docker.
.PHONY: install db migrate run run-relay test lint format openapi run-worker test-worker \n	migrate-agent run-agent test-agent reembed

install:
	uv sync

db:
	docker compose up -d --wait postgres

migrate:
	uv run --env-file .env alembic -c services/listing/alembic.ini upgrade head

run: migrate
	uv run --env-file .env uvicorn listing.main:app --host 0.0.0.0 --port 8001 --reload

run-relay:
	uv run --env-file .env python -m listing.relay

test:
	uv run pytest -q

lint:
	uv run ruff check .
	uv run ruff format --check .

format:
	uv run ruff check --fix .
	uv run ruff format .

openapi:
	uv run python -m listing.openapi
	uv run python -m agent.openapi

run-worker:
	uv run --env-file .env python -m worker.main

test-worker:
	uv run pytest -q services/worker/tests

migrate-agent:
	uv run --env-file .env alembic -c services/agent/alembic.ini upgrade head

run-agent: migrate-agent
	uv run --env-file .env uvicorn agent.main:app --host 0.0.0.0 --port 8002 --reload

test-agent:
	uv run pytest -q services/agent/tests

reembed:
	uv run --env-file .env python -m agent.reembed
