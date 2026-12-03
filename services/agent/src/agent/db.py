"""Database engine and per-request sessions."""

from __future__ import annotations

from collections.abc import Iterator
from typing import Annotated

from fastapi import Depends, Request
from sqlalchemy import Engine, create_engine, func, select
from sqlalchemy.orm import Session, sessionmaker


def make_engine(url: str) -> Engine:
    # Sessions run in UTC so every timestamp leaves the service as UTC.
    return create_engine(
        url,
        pool_pre_ping=True,
        pool_size=5,
        max_overflow=10,
        connect_args={"options": "-c timezone=UTC"},
    )


def make_sessionmaker(engine: Engine) -> sessionmaker[Session]:
    return sessionmaker(bind=engine, expire_on_commit=False, autoflush=False)


def get_db(request: Request) -> Iterator[Session]:
    factory: sessionmaker[Session] = request.app.state.sessionmaker
    with factory() as session:
        yield session


DB = Annotated[Session, Depends(get_db)]


def lock_for_transaction(db: Session, key: str) -> None:
    """Serialise writers of the same thing (one document, one card, one model key) until the
    transaction ends, so two identical requests at once cannot store duplicates (NF-6)."""
    db.execute(select(func.pg_advisory_xact_lock(func.hashtextextended(key, 0))))
