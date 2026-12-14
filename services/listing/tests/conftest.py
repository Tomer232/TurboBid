"""Fixtures for listing-service tests. Postgres is real (NF-33, AC-22).

Set TEST_DATABASE_URL to a server you can create databases on; the database
named in it is dropped and recreated, then migrated from empty to head.
"""

from __future__ import annotations

import os
from collections.abc import Iterator
from dataclasses import replace
from datetime import UTC, datetime
from typing import Any

import boto3
import pytest
from alembic import command
from fastapi.testclient import TestClient
from google_testkit import CLIENT_ID as GOOGLE_CLIENT_ID
from google_testkit import JWKS_URL as GOOGLE_JWKS_URL
from google_testkit import FakeGoogle
from listing import registry_download
from listing.app import create_app
from listing.google_identity import GoogleKeys
from listing.models import Vehicle
from listing.settings import Settings
from listing_testkit import (
    AWS_REGION,
    FILES_BUCKET,
    TEST_ADDRESS_HASH_SALT,
    AwsMocks,
    FakeClock,
    alembic_config,
    database_url_from_env,
    recreate_database,
    vehicle_row,
)
from moto import mock_aws
from registry_testkit import RegistryFiles, load
from sqlalchemy import Engine, text
from sqlalchemy.orm import Session

TEST_SECRET = "test-secret-" + "s" * 40


def pytest_collection_modifyitems(config: pytest.Config, items: list[pytest.Item]) -> None:
    """CI splits this suite over parallel jobs: with TEST_SHARD_INDEX (1-based) and
    TEST_SHARD_TOTAL set, keep every TEST_SHARD_TOTAL-th test. Taking tests round-robin
    spreads the slow files over every shard."""
    index = os.environ.get("TEST_SHARD_INDEX")
    total = os.environ.get("TEST_SHARD_TOTAL")
    if not index or not total:
        return
    shard = int(index) - 1
    kept = [item for position, item in enumerate(items) if position % int(total) == shard]
    deselected = [item for position, item in enumerate(items) if position % int(total) != shard]
    config.hook.pytest_deselected(items=deselected)
    items[:] = kept


@pytest.fixture(scope="session")
def database_url() -> str:
    url = database_url_from_env()
    recreate_database(url)
    command.upgrade(alembic_config(url), "head")  # AC-22: empty database to head
    return url


@pytest.fixture(scope="session")
def _aws_env() -> Iterator[None]:
    """Fake credentials, set before the app builds its boto3 clients. Real AWS is never
    reached: every test runs inside moto (`aws` below)."""
    with pytest.MonkeyPatch.context() as mp:
        for name in ("AWS_PROFILE", "AWS_SESSION_TOKEN", "AWS_SECURITY_TOKEN"):
            mp.delenv(name, raising=False)
        mp.setenv("AWS_ACCESS_KEY_ID", "testing")
        mp.setenv("AWS_SECRET_ACCESS_KEY", "testing")
        mp.setenv("AWS_DEFAULT_REGION", AWS_REGION)
        yield


@pytest.fixture(autouse=True)
def aws(_aws_env) -> Iterator[AwsMocks]:
    """NF-34 / spec 003: S3 and SQS are moto, fresh for every test, with the files bucket
    and the events queue already created."""
    with mock_aws():
        s3 = boto3.client("s3", region_name=AWS_REGION)
        s3.create_bucket(Bucket=FILES_BUCKET)
        sqs = boto3.client("sqs", region_name=AWS_REGION)
        queue_url = sqs.create_queue(QueueName="turbobid-events")["QueueUrl"]
        yield AwsMocks(s3=s3, sqs=sqs, queue_url=queue_url)


@pytest.fixture(scope="session")
def settings(database_url: str, _aws_env) -> Settings:
    return Settings(
        database_url=database_url,
        session_secret=TEST_SECRET,
        files_bucket=FILES_BUCKET,
        aws_region=AWS_REGION,
        address_hash_salt=TEST_ADDRESS_HASH_SALT,
    )


@pytest.fixture(scope="session")
def app(settings: Settings):
    application = create_app(settings, configure_logs=False)
    yield application
    application.state.engine.dispose()


@pytest.fixture(scope="session")
def engine(app) -> Engine:
    return app.state.engine


@pytest.fixture(autouse=True)
def _clean(request: pytest.FixtureRequest) -> None:
    """Start every database test from empty tables. Tests marked `nodb` skip this."""
    if request.node.get_closest_marker("nodb"):
        return
    eng: Engine = request.getfixturevalue("engine")
    with eng.begin() as conn:
        conn.execute(
            text(
                "TRUNCATE listing.history_vehicles, listing.outbox, listing.listing_status_events, "
                "listing.bids, "
                "listing.documents, listing.photos, listing.listings, "
                "listing.users, registry.vehicles, registry.mileage, registry.ownership, "
                "registry.recalls, registry.recall_campaigns, registry.model_specs, "
                "registry.list_prices, registry.plate_status, registry.licensed_garages, "
                "registry.datasets, registry.history, registry.load_runs, registry.model_stats, "
                "registry.model_stats_publications, registry.model_cohort_history, "
                "listing.find_requests, listing.listing_text_requests, listing.sell_requests, "
                "listing.guest_quota_events, listing.sign_in_challenges, listing.return_intents, "
                "listing.user_identities, listing.seller_draft_file_cleanup "
                "CASCADE"
            )
        )


@pytest.fixture(autouse=True)
def _no_network(monkeypatch: pytest.MonkeyPatch) -> None:
    """AC-16 / NF-34: no test reaches data.gov.il. The loader's HTTP client fails the test;
    tests that load replace the download function with fixture files (registry_testkit)."""

    def _fail(*args: Any, **kwargs: Any) -> Any:
        pytest.fail("a test tried to open a network connection to data.gov.il")

    monkeypatch.setattr(registry_download, "urlopen", _fail)


@pytest.fixture
def registry_files(tmp_path) -> RegistryFiles:
    return RegistryFiles(tmp_path)


@pytest.fixture
def use_loader(app):
    """Point the load route at a test loader config; restored afterwards."""
    original = app.state.registry_loader

    def _use(cfg) -> None:
        app.state.registry_loader = cfg

    yield _use
    app.state.registry_loader = original


@pytest.fixture
def loaded(engine: Engine, registry_files: RegistryFiles) -> RegistryFiles:
    """Every dataset loaded once from the fixtures."""
    _run_id, status = load(engine, registry_files)
    assert status.value == "ok"
    return registry_files


@pytest.fixture
def db(engine: Engine) -> Iterator[Session]:
    with Session(engine, expire_on_commit=False) as session:
        yield session


@pytest.fixture
def client(app) -> Iterator[TestClient]:
    with TestClient(app) as c:
        yield c


@pytest.fixture
def make_client(app):
    """A second (or third) browser: separate cookie jar, same app."""
    clients: list[TestClient] = []

    def factory() -> TestClient:
        c = TestClient(app)
        c.__enter__()
        clients.append(c)
        return c

    yield factory
    for c in clients:
        c.__exit__(None, None, None)


@pytest.fixture
def no_listing_limit(app) -> Iterator[None]:
    """For tests that need more listings in checking or live from one seller than spec 024
    SL-1 allows, and are not about that rule."""
    original = app.state.settings
    app.state.settings = replace(original, seller_listing_limit=1_000)
    yield
    app.state.settings = original


@pytest.fixture
def clock(app) -> Iterator[FakeClock]:
    """Spec 002 NF-11: replace the app's clock with one the test moves by hand."""
    fake = FakeClock(datetime.now(UTC).replace(microsecond=0))
    original = app.state.clock
    app.state.clock = fake
    yield fake
    app.state.clock = original


@pytest.fixture
def add_vehicle(engine: Engine):
    def _add(plate: str = "1234567", **overrides: Any) -> dict[str, Any]:
        row = vehicle_row(plate, **overrides)
        with Session(engine) as s:
            s.add(Vehicle(**row))
            s.commit()
        return row

    return _add


@pytest.fixture
def google(app, settings: Settings) -> Iterator[FakeGoogle]:
    """056 Demo B: Google sign-in on, against local keys behind a mocked transport."""
    fake = FakeGoogle()
    original_settings, original_keys = app.state.settings, app.state.google_keys
    app.state.settings = replace(
        settings, google_client_id=GOOGLE_CLIENT_ID, google_jwks_url=GOOGLE_JWKS_URL
    )
    app.state.google_keys = GoogleKeys(
        GOOGLE_JWKS_URL, transport=fake.transport(), clock=fake.clock
    )
    yield fake
    app.state.google_keys.close()
    app.state.settings, app.state.google_keys = original_settings, original_keys
