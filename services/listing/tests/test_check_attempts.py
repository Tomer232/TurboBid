"""Spec 017: a check writes only to its own submission. AC-1, AC-2 and AC-4 (CA-1 to CA-3).

AC-3 (calls without `check_attempt` behave as before) is the existing suite, unchanged.
"""

from __future__ import annotations

import uuid
from collections.abc import Callable
from typing import Any

import pytest
from fastapi.testclient import TestClient
from listing.models import Badge, Document, Fact, Listing, Outbox
from listing_testkit import (
    add_document,
    create_listing,
    pdf_bytes,
    sign_up,
    transition,
)
from sqlalchemy import Engine, func, select
from sqlalchemy.orm import Session

PLATE = "1234567"
TO_LIVE = {"to": "live", "reason": {"code": "checks_passed", "message": "", "details": {}}}


# ---------- helpers ----------


def submit(client: TestClient, listing_id: str) -> None:
    resp = client.post(f"/api/v1/listings/{listing_id}/submit")
    assert resp.status_code == 202, resp.text


def time_out(client: TestClient, listing_id: str) -> None:
    """What the sweeper does (016 SK-2): a transition without an attempt."""
    assert transition(client, listing_id, "check_failed", "check_timeout").status_code == 200


def draft_with_document(client: TestClient, add_vehicle: Callable[..., Any]) -> tuple[str, str]:
    add_vehicle(PLATE)
    sign_up(client)
    listing_id = create_listing(client, PLATE)["id"]
    resp = add_document(client, listing_id, pdf_bytes())
    assert resp.status_code == 201, resp.text
    return listing_id, resp.json()["id"]


def reading(document_id: str) -> dict[str, Any]:
    return {
        "document_id": document_id,
        "outcome": "read",
        "document_type": "inspection_report",
        "read_method": "text",
        "issue_date": "2026-11-30",
        "issuer": "Clearing center",
        "fields": [
            {"name": "plate", "value": PLATE, "quote": PLATE, "page": 1, "status": "verified"}
        ],
    }


def call_route(
    client: TestClient, route: str, listing_id: str, document_id: str, attempt: int | None
) -> Any:
    """One of the four CA-3 routes, with `check_attempt` as a query parameter when given."""
    params = {} if attempt is None else {"check_attempt": attempt}
    if route == "evaluate":
        return client.post(f"/internal/v1/listings/{listing_id}/evaluate", params=params)
    if route == "transition":
        path = f"/internal/v1/listings/{listing_id}/transitions"
        return client.post(path, json=TO_LIVE, params=params)
    if route == "check-status":
        path = f"/internal/v1/documents/{document_id}/check-status"
        return client.put(path, json={"status": "reading"}, params=params)
    path = f"/internal/v1/documents/{document_id}/reading"
    return client.put(path, json=reading(document_id), params=params)


def snapshot(engine: Engine, listing_id: str, document_id: str) -> dict[str, Any]:
    """Everything the four routes can write: status, badges, rank, document facts and
    the document's reading and progress."""
    with Session(engine) as session:
        listing = session.get(Listing, uuid.UUID(listing_id))
        document = session.get(Document, uuid.UUID(document_id))
        badges = session.scalar(
            select(func.count()).where(Badge.listing_id == uuid.UUID(listing_id))
        )
        document_facts = session.scalar(
            select(func.count()).where(Fact.document_id == uuid.UUID(document_id))
        )
        return {
            "status": listing.status,
            "check_attempt": listing.check_attempt,
            "rank_key": listing.rank_key,
            "mileage_label": listing.mileage_label,
            "badges": badges,
            "document_facts": document_facts,
            "document_status": document.status,
            "check_status": document.check_status,
        }


def assert_stale(resp: Any, current_attempt: int) -> None:
    assert resp.status_code == 409, resp.text
    assert resp.json()["code"] == "stale_check"
    assert resp.json()["check_attempt"] == current_attempt


ROUTES = ["evaluate", "transition", "check-status", "reading"]


# ---------- AC-1 / CA-1, CA-2 ----------


def test_017_ac1_each_submit_adds_one_attempt_and_its_event_carries_it(client, add_vehicle, engine):
    """AC-1 / CA-1, CA-2: submit, fail, submit again gives attempts 1 then 2, on the
    internal listing and on each `listing.created` row."""
    listing_id, _ = draft_with_document(client, add_vehicle)
    internal = f"/internal/v1/listings/{listing_id}"
    assert client.get(internal).json()["check_attempt"] == 0

    submit(client, listing_id)
    assert client.get(internal).json()["check_attempt"] == 1
    time_out(client, listing_id)
    submit(client, listing_id)
    assert client.get(internal).json()["check_attempt"] == 2

    with Session(engine) as session:
        rows = session.scalars(
            select(Outbox)
            .where(
                Outbox.event_type == "listing.created",
                Outbox.payload["listing_id"].astext == listing_id,
            )
            .order_by(Outbox.created_at)
        )
        assert [row.payload["check_attempt"] for row in rows] == [1, 2]


# ---------- AC-2 / CA-3 ----------


@pytest.mark.parametrize("route", ROUTES)
def test_017_ac2_current_attempt_on_a_checking_listing_is_accepted(
    client, add_vehicle, engine, route
):
    """AC-2 / CA-3: the listing's current attempt, while it is `checking`, succeeds."""
    listing_id, document_id = draft_with_document(client, add_vehicle)
    submit(client, listing_id)
    time_out(client, listing_id)
    submit(client, listing_id)

    resp = call_route(client, route, listing_id, document_id, attempt=2)
    assert resp.status_code == 200, resp.text


@pytest.mark.parametrize("route", ROUTES)
def test_017_ac2_older_attempt_is_stale_and_writes_nothing(client, add_vehicle, engine, route):
    """AC-2 / CA-3: an earlier submission's attempt gets `409 stale_check`; badges, facts,
    document status and listing status are unchanged."""
    listing_id, document_id = draft_with_document(client, add_vehicle)
    submit(client, listing_id)
    time_out(client, listing_id)
    submit(client, listing_id)
    before = snapshot(engine, listing_id, document_id)

    assert_stale(call_route(client, route, listing_id, document_id, attempt=1), 2)
    assert snapshot(engine, listing_id, document_id) == before


@pytest.mark.parametrize("route", ROUTES)
def test_017_ac2_any_attempt_on_a_listing_not_checking_is_stale(client, add_vehicle, engine, route):
    """AC-2 / CA-3: once the listing left `checking`, even its latest attempt is stale."""
    listing_id, document_id = draft_with_document(client, add_vehicle)
    submit(client, listing_id)
    time_out(client, listing_id)
    before = snapshot(engine, listing_id, document_id)

    assert_stale(call_route(client, route, listing_id, document_id, attempt=1), 1)
    assert snapshot(engine, listing_id, document_id) == before


def test_017_ca3_a_draft_listing_answers_stale_for_attempt_zero(client, add_vehicle, engine):
    """CA-3: a listing that was never submitted has attempt 0 and is not `checking`."""
    listing_id, document_id = draft_with_document(client, add_vehicle)
    assert_stale(call_route(client, "evaluate", listing_id, document_id, attempt=0), 0)


# ---------- AC-4: the race ----------


def test_017_ac4_timed_out_check_cannot_write_to_the_next_submission(client, add_vehicle, engine):
    """AC-4: attempt 1 is timed out, the seller submits again, then attempt 1's evaluate and
    transition to live arrive. Both are stale; the listing stays `checking` on attempt 2
    with no badges. Attempt 2 then goes live."""
    listing_id, document_id = draft_with_document(client, add_vehicle)
    submit(client, listing_id)
    time_out(client, listing_id)
    submit(client, listing_id)

    assert_stale(call_route(client, "evaluate", listing_id, document_id, attempt=1), 2)
    assert_stale(call_route(client, "transition", listing_id, document_id, attempt=1), 2)
    state = snapshot(engine, listing_id, document_id)
    assert (state["status"], state["check_attempt"], state["badges"]) == ("checking", 2, 0)

    assert call_route(client, "evaluate", listing_id, document_id, attempt=2).status_code == 200
    resp = call_route(client, "transition", listing_id, document_id, attempt=2)
    assert resp.status_code == 200, resp.text
    assert resp.json()["status"] == "live"
