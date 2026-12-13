"""DELETE /listings/{id}: a seller deletes their own listing for good (asked for by Tomer,
13 Dec 2026; no FR id yet)."""

from __future__ import annotations

import uuid
from collections.abc import Callable

import httpx
import pytest
from botocore.exceptions import ClientError
from listing.listing_deletion import LISTING_CHILD_TABLES
from listing.models import Notification, Question
from listing_testkit import (
    add_document,
    bid,
    make_live,
    object_keys,
    pdf_bytes,
    sign_up,
)
from sqlalchemy import func, select, text
from sqlalchemy.orm import Session

AgentHandler = Callable[[httpx.Request], httpx.Response]


@pytest.fixture
def agent_calls(app, monkeypatch) -> Callable[[AgentHandler], list[httpx.Request]]:
    """Replace agent-service with a handler; returns the requests it received."""

    def install(handler: AgentHandler) -> list[httpx.Request]:
        received: list[httpx.Request] = []

        def record(request: httpx.Request) -> httpx.Response:
            received.append(request)
            return handler(request)

        transport = httpx.MockTransport(record)
        client = httpx.Client(base_url="http://agent.test", transport=transport)
        monkeypatch.setattr(app.state.agent_client, "_client", client)
        return received

    return install


@pytest.fixture
def live_with_children(client, make_client, add_vehicle, db: Session) -> dict:
    """A live listing with a photo, a document, a bid, a question and a notification."""
    add_vehicle()
    seller = sign_up(client)
    listing = make_live(client)
    assert add_document(client, listing["id"], pdf_bytes()).status_code == 201
    buyer = make_client()
    buyer_user = sign_up(buyer, display_name="Buyer")
    assert bid(buyer, listing["id"], listing["starting_price"]).status_code == 201
    db.add(
        Question(
            id=uuid.uuid4(),
            listing_id=listing["id"],
            asker_id=buyer_user["id"],
            text="Was it serviced?",
            language="en",
            status="not_provided",
            sentences=[],
        )
    )
    db.add(
        Notification(
            id=uuid.uuid4(),
            event_id=uuid.uuid4(),
            user_id=seller["id"],
            kind="bid_received",
            listing_id=listing["id"],
            subject="A bid",
            body="A bid arrived.",
        )
    )
    db.commit()
    return {**listing, "buyer": buyer}


def _rows_left(db: Session, listing_id: str) -> dict[str, int]:
    db.expire_all()
    counts = {
        table.__tablename__: db.scalar(
            select(func.count()).select_from(table).where(table.listing_id == listing_id)
        )
        for table in LISTING_CHILD_TABLES
    }
    counts["history_listings"] = db.scalar(
        text("SELECT count(*) FROM listing.history_listings WHERE listing_id = :id"),
        {"id": listing_id},
    )
    counts["listings"] = db.scalar(
        text("SELECT count(*) FROM listing.listings WHERE id = :id"), {"id": listing_id}
    )
    return {table: count for table, count in counts.items() if count}


def test_owner_deletes_a_live_listing_with_bids_and_every_child_row_goes(
    client, live_with_children, db, aws, agent_calls
):
    listing_id = live_with_children["id"]
    received = agent_calls(lambda request: httpx.Response(204))
    seeded = _rows_left(db, listing_id)
    for table in ("bids", "photos", "documents", "questions", "notifications"):
        assert seeded[table] >= 1, table
    assert object_keys(aws.s3, f"listings/{listing_id}/")

    resp = client.delete(f"/api/v1/listings/{listing_id}")

    assert resp.status_code == 204
    assert _rows_left(db, listing_id) == {}
    assert object_keys(aws.s3, f"listings/{listing_id}/") == []
    assert [(r.method, r.url.path) for r in received] == [
        ("DELETE", f"/internal/v1/listings/{listing_id}")
    ]


def test_a_deleted_listing_is_gone_from_every_view(client, live_with_children, agent_calls):
    listing_id = live_with_children["id"]
    buyer = live_with_children["buyer"]
    agent_calls(lambda request: httpx.Response(204))

    assert client.delete(f"/api/v1/listings/{listing_id}").status_code == 204

    browse_ids = [item["id"] for item in client.get("/api/v1/listings").json()["items"]]
    assert listing_id not in browse_ids
    assert client.get(f"/api/v1/listings/{listing_id}").status_code == 404
    assert client.get("/api/v1/users/me/listings").json()["items"] == []
    assert buyer.get("/api/v1/users/me/bids").json()["items"] == []


def test_another_user_cannot_delete_the_listing(live_with_children, make_client, db):
    listing_id = live_with_children["id"]
    stranger = make_client()
    sign_up(stranger, display_name="Stranger")

    resp = stranger.delete(f"/api/v1/listings/{listing_id}")

    assert resp.status_code == 403
    assert resp.json()["code"] == "not_owner"
    assert "listings" in _rows_left(db, listing_id)


def test_signed_out_visitor_cannot_delete_the_listing(live_with_children, make_client, db):
    listing_id = live_with_children["id"]

    resp = make_client().delete(f"/api/v1/listings/{listing_id}")

    assert resp.status_code == 401
    assert "listings" in _rows_left(db, listing_id)


def test_unknown_listing_is_404(client):
    sign_up(client)

    resp = client.delete(f"/api/v1/listings/{uuid.uuid4()}")

    assert resp.status_code == 404
    assert resp.json()["code"] == "listing_not_found"


def test_agent_and_storage_failures_do_not_fail_the_delete(
    client, live_with_children, db, app, monkeypatch, agent_calls
):
    listing_id = live_with_children["id"]
    agent_calls(lambda request: httpx.Response(503))

    def refuse(**kwargs: object) -> None:
        raise ClientError({"Error": {"Code": "AccessDenied"}}, "DeleteObject")

    monkeypatch.setattr(app.state.file_store.s3, "delete_object", refuse)

    resp = client.delete(f"/api/v1/listings/{listing_id}")

    assert resp.status_code == 204
    assert _rows_left(db, listing_id) == {}


def test_unreachable_agent_does_not_fail_the_delete(client, live_with_children, db, agent_calls):
    listing_id = live_with_children["id"]

    def unreachable(request: httpx.Request) -> httpx.Response:
        raise httpx.ConnectError("no route", request=request)

    agent_calls(unreachable)

    assert client.delete(f"/api/v1/listings/{listing_id}").status_code == 204
    assert _rows_left(db, listing_id) == {}
