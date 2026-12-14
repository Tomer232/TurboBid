"""Database engine and per-request sessions."""

from __future__ import annotations

from collections.abc import AsyncIterator, Callable
from contextlib import asynccontextmanager
from functools import partial
from typing import Concatenate

import anyio
import anyio.to_thread
from anyio.lowlevel import RunVar
from fastapi import Request
from sqlalchemy import Engine, create_engine
from sqlalchemy.orm import Session, sessionmaker

POOL_SIZE = 5
MAX_OVERFLOW = 10
POOL_CAPACITY = POOL_SIZE + MAX_OVERFLOW
POOL_TIMEOUT_SECONDS = 30

# One per event loop, because the worker threads it is sized against are per event loop.
_request_session_slots: RunVar[anyio.Semaphore] = RunVar("listing_request_session_slots")


def make_engine(url: str) -> Engine:
    # Sessions run in UTC so every timestamp leaves the service as UTC.
    return create_engine(
        url,
        pool_pre_ping=True,
        pool_size=POOL_SIZE,
        max_overflow=MAX_OVERFLOW,
        pool_timeout=POOL_TIMEOUT_SECONDS,
        connect_args={"options": "-c timezone=UTC"},
    )


def make_sessionmaker(engine: Engine) -> sessionmaker[Session]:
    return sessionmaker(bind=engine, expire_on_commit=False, autoflush=False)


def request_session_slots() -> anyio.Semaphore:
    """How many requests may hold a session at once in this event loop.

    Sync dependencies, sync handlers and response validation each take a worker thread
    from the same limited pool. A request that holds a connection needs another thread for
    its next step. If every thread were waiting for a connection, nothing would return one
    until the pool timed out. Keeping request sessions at least `POOL_CAPACITY` below the
    thread count always leaves a thread for every connection that can be checked out.
    """
    try:
        return _request_session_slots.get()
    except LookupError:
        threads = int(anyio.to_thread.current_default_thread_limiter().total_tokens)
        slots = anyio.Semaphore(max(1, threads - POOL_CAPACITY))
        _request_session_slots.set(slots)
        return slots


@asynccontextmanager
async def admitted_session(request: Request) -> AsyncIterator[Session]:
    """A session from one of this event loop's slots. A caller over the limit waits on the
    event loop, not in a worker thread, so the wait never takes a thread from a request that
    holds a connection."""
    slots = request_session_slots()
    with anyio.fail_after(POOL_TIMEOUT_SECONDS):
        await slots.acquire()
    try:
        factory: sessionmaker[Session] = request.app.state.sessionmaker
        session = factory()
        session.info["settings"] = request.app.state.settings
        try:
            yield session
        finally:
            # Closing returns the connection. It runs on its own limiter, so it never waits
            # for a shared worker thread, and is shielded so a dropped client cannot skip it.
            with anyio.CancelScope(shield=True):
                await anyio.to_thread.run_sync(session.close, limiter=anyio.CapacityLimiter(1))
    finally:
        slots.release()


async def get_db(request: Request) -> AsyncIterator[Session]:
    """The request's session, held until the response is done."""
    async with admitted_session(request) as session:
        yield session


async def run_with_session[**P, T](
    request: Request, work: Callable[Concatenate[Session, P], T], *args: P.args, **kwargs: P.kwargs
) -> T:
    """Run one step of database work in a worker thread, with a session of its own that is
    closed, and its slot freed, as soon as the step ends. A route that also waits on slow
    work outside the database (056 Demo A's model calls) holds a slot only for each step,
    never for the whole request."""
    async with admitted_session(request) as session:
        return await anyio.to_thread.run_sync(partial(work, session, *args, **kwargs))
