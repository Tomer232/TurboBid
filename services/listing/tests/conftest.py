"""Fixtures for listing-service tests. Postgres is real (NF-33, AC-22).

Set TEST_DATABASE_URL to a server you can create databases on; the database
named in it is dropped and recreated, then migrated from empty to head.
"""

from __future__ import annotations

from collections.abc import Iterator
from typing import Any

import pytest
from alembic import command
from fastapi.testclient import TestClient
from listing.app import create_app
from listing.models import Vehicle
from listing.settings import Settings
from listing_testkit import alembic_config, database_url_from_env, recreate_database, vehicle_row
from sqlalchemy import Engine, text
from sqlalchemy.orm import Session

TEST_SECRET = "test-secret-" + "s" * 40


@pytest.fixture(scope="session")
def database_url() -> str:
    url = database_url_from_env()
    recreate_database(url)
    command.upgrade(alembic_config(url), "head")  # AC-22: empty database to head
    return url


@pytest.fixture(scope="session")
def settings(database_url: str) -> Settings:
    return Settings(database_url=database_url, session_secret=TEST_SECRET)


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
                "TRUNCATE listing.outbox, listing.listing_status_events, listing.listings, "
                "listing.users, registry.vehicles CASCADE"
            )
        )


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
def add_vehicle(engine: Engine):
    def _add(plate: str = "1234567", **overrides: Any) -> dict[str, Any]:
        row = vehicle_row(plate, **overrides)
        with Session(engine) as s:
            s.add(Vehicle(**row))
            s.commit()
        return row

    return _add
