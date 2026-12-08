"""The two listing rules the sell form and the sell chat share: spec 024 SL-1 and SL-2,
AC-6 and AC-7. Postgres is real; the race runs real requests from two threads."""

from __future__ import annotations

import threading
from collections.abc import Callable, Iterator
from typing import Any

import pytest
from listing.db import make_sessionmaker
from listing.models import Listing
from listing_testkit import (
    close_now,
    create_listing,
    listing_body,
    make_live,
    sign_up,
    transition,
)
from sqlalchemy import create_engine, func, select, text

PLATES = ("2000001", "2000002", "2000003", "2000004", "2000005")


@pytest.fixture
def cars(add_vehicle) -> tuple[str, ...]:
    for plate in PLATES:
        add_vehicle(plate)
    return PLATES


def create(client, plate: str):
    return client.post("/api/v1/listings", json=listing_body(plate))


def submit(client, listing_id: str):
    return client.post(f"/api/v1/listings/{listing_id}/submit")


def counted_listings(db, seller_id: str) -> int:
    db.expire_all()
    return db.scalar(
        select(func.count())
        .select_from(Listing)
        .where(Listing.seller_id == seller_id, Listing.status.in_(("checking", "live")))
    )


# ---------- AC-6 (SL-1): at most 3 in checking or live ----------


def test_ac6_at_three_create_and_submit_are_refused(client, cars):
    sign_up(client)
    waiting = create_listing(client, cars[3])
    make_live(client, cars[0])
    make_live(client, cars[1])
    assert submit(client, create_listing(client, cars[2])["id"]).status_code == 202  # checking

    refused_create = create(client, cars[4])
    refused_submit = submit(client, waiting["id"])

    for resp in (refused_create, refused_submit):
        assert resp.status_code == 409, resp.text
        assert resp.json()["code"] == "listing_limit_reached"


def test_ac6_at_two_create_and_submit_pass_and_drafts_do_not_count(client, cars):
    sign_up(client)
    drafts = [create_listing(client, plate) for plate in cars[2:5]]
    make_live(client, cars[0])
    make_live(client, cars[1])

    assert submit(client, drafts[0]["id"]).status_code == 202


def test_ac6_a_failed_check_frees_its_place(client, cars):
    sign_up(client)
    make_live(client, cars[0])
    make_live(client, cars[1])
    failed = create_listing(client, cars[2])
    submit(client, failed["id"])
    transition(client, failed["id"], "check_failed")

    assert create(client, cars[3]).status_code == 201


@pytest.fixture
def warm_pool(app, settings) -> Iterator[None]:
    """A ready connection for each request in flight, so both submits start their
    transactions at once and only the seller lock keeps them apart (as spec 002's bid race)."""
    engine = create_engine(
        settings.database_url,
        pool_size=6,
        max_overflow=0,
        connect_args={"options": "-c timezone=UTC"},
    )
    connections = [engine.connect() for _ in range(6)]
    for connection in connections:
        connection.execute(text("SELECT 1"))
        connection.close()
    original = app.state.sessionmaker
    app.state.sessionmaker = make_sessionmaker(engine)
    yield
    app.state.sessionmaker = original
    engine.dispose()


def together(calls: list[Callable[[], Any]]) -> list[Any]:
    barrier = threading.Barrier(len(calls))
    results: list[Any] = [None] * len(calls)

    def run(index: int) -> None:
        barrier.wait(timeout=30)
        results[index] = calls[index]()

    threads = [threading.Thread(target=run, args=(index,)) for index in range(len(calls))]
    for thread in threads:
        thread.start()
    for thread in threads:
        thread.join(timeout=60)
    return results


def test_ac6_two_simultaneous_submits_at_two_leave_exactly_three(
    client, make_client, cars, db, warm_pool
):
    seller = sign_up(client, email="racer@example.com")
    make_live(client, cars[0])
    make_live(client, cars[1])
    first, second = create_listing(client, cars[2]), create_listing(client, cars[3])
    other_browser = make_client()
    signed_in = other_browser.post(
        "/api/v1/sessions",
        json={"email": "racer@example.com", "password": "correct horse battery"},
    )
    assert signed_in.status_code == 200, signed_in.text

    responses = together(
        [lambda: submit(client, first["id"]), lambda: submit(other_browser, second["id"])]
    )

    assert sorted(resp.status_code for resp in responses) == [202, 409]
    [refused] = [resp for resp in responses if resp.status_code == 409]
    assert refused.json()["code"] == "listing_limit_reached"
    assert counted_listings(db, seller["id"]) == 3


# ---------- AC-7 (SL-2): one open listing per car ----------


def draft_in(client, plate: str, status: str) -> None:
    """The seller's listing of `plate`, brought to `status`."""
    if status == "live":
        make_live(client, plate)
        return
    listing = create_listing(client, plate)
    if status == "draft":
        return
    assert submit(client, listing["id"]).status_code == 202
    if status == "check_failed":
        assert transition(client, listing["id"], "check_failed").status_code == 200


@pytest.mark.parametrize("status", ["draft", "checking", "check_failed", "live"])
def test_ac7_a_second_listing_of_an_open_car_is_refused(client, cars, status):
    sign_up(client)
    draft_in(client, cars[0], status)

    resp = create(client, cars[0])

    assert resp.status_code == 409, resp.text
    assert resp.json()["code"] == "car_already_yours"


def test_ac7_after_closed_the_car_can_be_listed_again(client, cars, engine):
    sign_up(client)
    listing = make_live(client, cars[0])
    close_now(client, engine, listing["id"])

    assert create(client, cars[0]).status_code == 201


def test_ac7_another_sellers_draft_does_not_block(client, make_client, cars):
    other = make_client()
    sign_up(other)
    create_listing(other, cars[0])
    sign_up(client)

    assert create(client, cars[0]).status_code == 201
