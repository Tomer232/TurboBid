"""Run listing-service, agent-service and the worker together over HTTP, with local Postgres,
moto for S3 and SQS, and a fake Bedrock (specs 027 and 050.6)."""

from __future__ import annotations

from collections.abc import Iterator
from contextlib import contextmanager
from typing import Any

import httpx
from agent.app import create_app
from agent.bedrock import BedrockClient, EmbeddingModel
from agent.file_store import FileStore
from agent.models import VECTOR_DIMENSION
from agent.settings import Settings
from agent.tracing import Tracer
from agent_testkit import (
    AWS_REGION,
    DOCUMENT_MODEL_ID,
    MODEL_ID,
    FakeBedrockRuntime,
    agent_database_url,
    alembic_config,
    ensure_database,
)
from alembic import command
from fastapi.testclient import TestClient
from worker.service_client import ServiceClient


def migrated_agent_database() -> str:
    """agent-service's test database, created when missing and migrated to head."""
    url = agent_database_url()
    ensure_database(url)
    command.upgrade(alembic_config(url), "head")
    return url


def through_http(app_client: TestClient) -> ServiceClient:
    """A worker ServiceClient whose requests go to an in-process app, without retries."""
    return ServiceClient("http://testserver", transport=in_process(app_client), retries=0)


def in_process(app_client: TestClient) -> httpx.MockTransport:
    """An httpx transport that hands each request to an in-process app."""

    def send(request: httpx.Request) -> httpx.Response:
        response = app_client.request(
            request.method,
            request.url.raw_path.decode(),
            content=request.content,
            headers=request.headers,
        )
        return httpx.Response(
            response.status_code, content=response.content, headers=response.headers
        )

    return httpx.MockTransport(send)


@contextmanager
def running_agent(database_url: str, s3: Any) -> Iterator[tuple[TestClient, FakeBedrockRuntime]]:
    """agent-service on its own database, reading files from the moto bucket and calling a
    fake Bedrock that never retries after a pause."""
    app = create_app(
        Settings(
            database_url=database_url,
            aws_region=AWS_REGION,
            listing_service_url="http://listing.test",
            document_model_id=DOCUMENT_MODEL_ID,
        ),
        configure_logs=False,
    )
    bedrock = FakeBedrockRuntime()
    app.state.bedrock = BedrockClient(
        bedrock,
        Tracer(None),
        EmbeddingModel(MODEL_ID, VECTOR_DIMENSION),
        sleep=lambda _seconds: None,
    )
    app.state.file_store = FileStore(s3)
    with TestClient(app) as client:
        yield client, bedrock
    app.state.engine.dispose()
