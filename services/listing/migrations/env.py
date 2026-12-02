"""Alembic environment for listing-service. Owns schemas `listing` and `registry`."""

from __future__ import annotations

import os

from alembic import context
from listing.models import LISTING_SCHEMA, REGISTRY_SCHEMA, Base
from sqlalchemy import create_engine, text

config = context.config
target_metadata = Base.metadata


def _url() -> str:
    url = config.attributes.get("database_url") or os.environ.get("DATABASE_URL")
    if not url:
        raise RuntimeError("DATABASE_URL is required to run migrations")
    return url


def _include_name(name, type_, parent_names) -> bool:
    if type_ == "schema":
        return name in {LISTING_SCHEMA, REGISTRY_SCHEMA}
    return True


def run_offline() -> None:
    context.configure(
        url=_url(),
        target_metadata=target_metadata,
        literal_binds=True,
        version_table_schema=LISTING_SCHEMA,
        include_schemas=True,
        include_name=_include_name,
    )
    with context.begin_transaction():
        context.run_migrations()


def run_online() -> None:
    engine = create_engine(_url())
    with engine.connect() as connection:
        # The version table lives in `listing`, so that schema must exist first.
        connection.execute(text(f"CREATE SCHEMA IF NOT EXISTS {LISTING_SCHEMA}"))
        connection.commit()
        context.configure(
            connection=connection,
            target_metadata=target_metadata,
            version_table_schema=LISTING_SCHEMA,
            include_schemas=True,
            include_name=_include_name,
        )
        with context.begin_transaction():
            context.run_migrations()
    engine.dispose()


if context.is_offline_mode():
    run_offline()
else:
    run_online()
