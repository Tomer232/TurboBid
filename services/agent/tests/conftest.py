"""Fixtures for agent-service tests. Postgres with pgvector is real; Bedrock, Langfuse and
listing-service are fakes (NF-34). No test reaches AWS.

The database is TEST_DATABASE_URL's name plus `_agent`. It is created when missing and its
`agent` schema is dropped and migrated from empty to head. Where the database role may not
create extensions, a superuser creates `vector` in it once (see services/agent/README.md).
"""

from __future__ import annotations

from collections.abc import Callable, Iterator
from typing import Any

import boto3
import httpx
import pytest
from agent.app import create_app
from agent.bedrock import BedrockClient, EmbeddingModel
from agent.file_store import FileStore
from agent.models import VECTOR_DIMENSION
from agent.registry_client import RegistryClient
from agent.settings import Settings
from agent.tracing import Tracer
from agent_testkit import (
    AWS_REGION,
    BUCKET,
    DOCUMENT_MODEL_ID,
    LISTING_SERVICE_URL,
    MODEL_ID,
    FakeBedrockRuntime,
    FakeListingService,
    agent_database_url,
    alembic_config,
    drop_agent_schema,
    ensure_database,
)
from alembic import command
from fastapi import FastAPI
from fastapi.testclient import TestClient
from moto import mock_aws
from sqlalchemy import Engine, text


@pytest.fixture(scope="session")
def database_url() -> str:
    url = agent_database_url()
    ensure_database(url)
    drop_agent_schema(url)
    command.upgrade(alembic_config(url), "head")
    return url


@pytest.fixture(scope="session")
def _aws_env() -> Iterator[None]:
    """Fake credentials, so a boto3 client built by the app can never sign a real call."""
    with pytest.MonkeyPatch.context() as mp:
        for name in ("AWS_PROFILE", "AWS_SESSION_TOKEN", "AWS_SECURITY_TOKEN"):
            mp.delenv(name, raising=False)
        mp.setenv("AWS_ACCESS_KEY_ID", "testing")
        mp.setenv("AWS_SECRET_ACCESS_KEY", "testing")
        yield


@pytest.fixture(scope="session")
def settings(database_url: str, _aws_env) -> Settings:
    return Settings(
        database_url=database_url,
        aws_region=AWS_REGION,
        listing_service_url=LISTING_SERVICE_URL,
        document_model_id=DOCUMENT_MODEL_ID,
    )


@pytest.fixture(scope="session")
def app(settings: Settings) -> Iterator[FastAPI]:
    application = create_app(settings, configure_logs=False)
    yield application
    application.state.engine.dispose()


@pytest.fixture(scope="session")
def engine(app: FastAPI) -> Engine:
    return app.state.engine


@pytest.fixture
def install_bedrock(app: FastAPI) -> Callable[..., BedrockClient]:
    """Point the app at a Bedrock client over a fake runtime; no retry waits. The app lives
    for the whole session, so its find caches start empty with each new client: a result
    remembered from an earlier test's fake would otherwise answer this one."""

    def _install(
        runtime: FakeBedrockRuntime, tracer: Tracer | None = None, model_id: str = MODEL_ID
    ) -> BedrockClient:
        client = BedrockClient(
            runtime,
            tracer or Tracer(None),
            EmbeddingModel(model_id, VECTOR_DIMENSION),
            sleep=lambda _seconds: None,
        )
        app.state.bedrock = client
        app.state.find_filters_cache.clear()
        app.state.card_query_vectors.clear()
        return client

    return _install


@pytest.fixture(autouse=True)
def bedrock(request: pytest.FixtureRequest) -> FakeBedrockRuntime:
    """NF-34: every test that uses the app runs against the fake runtime. Tracing is off
    unless a test parametrizes this fixture (indirect) with a Langfuse client (AC-17)."""
    runtime = FakeBedrockRuntime()
    if not request.node.get_closest_marker("nodb"):
        langfuse = getattr(request, "param", None)
        request.getfixturevalue("install_bedrock")(runtime, Tracer(langfuse))
    return runtime


@pytest.fixture(autouse=True)
def listing_service(request: pytest.FixtureRequest) -> Iterator[FakeListingService]:
    fake = FakeListingService()
    if request.node.get_closest_marker("nodb"):
        yield fake
        return
    app: FastAPI = request.getfixturevalue("app")
    original = app.state.registry
    app.state.registry = RegistryClient(
        LISTING_SERVICE_URL, transport=httpx.MockTransport(fake.handle)
    )
    yield fake
    app.state.registry.close()
    app.state.registry = original


@pytest.fixture(autouse=True)
def _clean(request: pytest.FixtureRequest) -> None:
    """Start every database test from empty tables. Tests marked `nodb` skip this."""
    if request.node.get_closest_marker("nodb"):
        return
    eng: Engine = request.getfixturevalue("engine")
    with eng.begin() as conn:
        conn.execute(
            text(
                "TRUNCATE agent.chunks, agent.corpus_embedding, agent.document_chunk_state, "
                "agent.document_text"
            )
        )


@pytest.fixture
def s3(app: FastAPI) -> Iterator[Any]:
    """A moto S3 with the test bucket, installed as the app's file store (NF-34)."""
    with mock_aws():
        s3_client = boto3.client("s3", region_name=AWS_REGION)
        s3_client.create_bucket(Bucket=BUCKET)
        original = app.state.file_store
        app.state.file_store = FileStore(s3_client)
        yield s3_client
        app.state.file_store = original


@pytest.fixture
def client(app: FastAPI) -> Iterator[TestClient]:
    with TestClient(app) as c:
        yield c
