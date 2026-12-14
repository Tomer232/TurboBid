"""059F F2, F4, PD-2: Sell this car leads to one editable destination per seller and car,
and competing changes apply once, also when requests race. Postgres is real; the races run
real requests from threads."""

from __future__ import annotations

import threading
import uuid
from collections.abc import Callable, Iterator
from dataclasses import replace
from typing import Any

import pytest
from draft_testkit import DRAFTS, change, changed, convert, new_id, remove, start, started
from listing.db import make_sessionmaker
from listing.models import Listing, PlateStatusRow, SellerDraft, SellerDraftOperation
from listing_testkit import (
    close_now,
    create_listing,
    listing_body,
    make_live,
    sign_up,
    transition,
)
from sqlalchemy import create_engine, func, select, text
from sqlalchemy.orm import Session

PLATE = "4000001"
OTHER_CARS = ("4000002", "4000003", "4000004")


@pytest.fixture
def drafts_on(app) -> Iterator[None]:
    original = app.state.settings
    app.state.settings = replace(original, seller_drafts_enabled=True)
    yield
    app.state.settings = original


@pytest.fixture
def cars(add_vehicle) -> str:
    for plate in (PLATE, *OTHER_CARS):
        add_vehicle(plate)
    return PLATE


@pytest.fixture
def warm_pool(app, settings) -> Iterator[None]:
    """A ready connection per request in flight, so the racing requests start their
    transactions together and only the seller lock orders them."""
    engine = create_engine(
        settings.database_url,
        pool_size=8,
        max_overflow=0,
        connect_args={"options": "-c timezone=UTC"},
    )
    connections = [engine.connect() for _ in range(8)]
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


def destinations(db) -> tuple[int, int]:
    db.expire_all()
    drafts = db.scalar(select(func.count()).select_from(SellerDraft))
    listings = db.scalar(select(func.count()).select_from(Listing))
    return drafts, listings


def sign_in(client, email: str) -> None:
    resp = client.post(
        "/api/v1/sessions", json={"email": email, "password": "correct horse battery"}
    )
    assert resp.status_code == 200, resp.text


# ---------- races ----------


@pytest.mark.parametrize("attempt", range(3))
def test_f2_two_starts_and_a_legacy_create_leave_one_destination(
    client, make_client, drafts_on, cars, warm_pool, db, attempt
):
    """F2: two devices press Sell this car while a third submits the old form. Exactly one
    draft or listing exists, and every answer points at it."""
    email = f"race-{attempt}@example.com"
    sign_up(client, email=email)
    second, third = make_client(), make_client()
    sign_in(second, email)
    sign_in(third, email)
    first_start, second_start, legacy = together(
        [
            lambda: start(client, cars),
            lambda: start(second, cars),
            lambda: third.post("/api/v1/listings", json=listing_body(cars)),
        ]
    )
    drafts, listings = destinations(db)
    assert drafts + listings == 1
    if drafts == 1:
        draft_id = db.scalar(select(SellerDraft.id))
        assert legacy.status_code == 409
        assert legacy.json()["destination"] == {"kind": "intake", "id": str(draft_id)}
        assert {first_start.json()["id"], second_start.json()["id"]} == {str(draft_id)}
        assert sorted([first_start.status_code, second_start.status_code]) == [200, 201]
    else:
        listing_id = str(db.scalar(select(Listing.id)))
        assert legacy.status_code == 201
        for resp in (first_start, second_start):
            assert resp.json() == {"kind": "listing", "id": listing_id, "status": "draft"}


def test_f2_two_sellers_start_the_same_car_at_once(client, make_client, drafts_on, cars, warm_pool):
    """PD-2: an early draft reserves nothing; two sellers each get their own."""
    sign_up(client)
    other = make_client()
    sign_up(other)
    first, second = together([lambda: start(client, cars), lambda: start(other, cars)])
    assert (first.status_code, second.status_code) == (201, 201)
    assert first.json()["id"] != second.json()["id"]
    assert other.get(f"{DRAFTS}/{first.json()['id']}").status_code == 404


def test_f4_two_tabs_change_the_same_revision_at_once(
    client, make_client, drafts_on, cars, warm_pool
):
    """F4: one change wins; the other is told the draft changed and keeps nothing of its own."""
    email = "tabs@example.com"
    sign_up(client, email=email)
    other = make_client()
    sign_in(other, email)
    draft = started(client, cars)
    first, second = together(
        [
            lambda: change(client, draft, mileage=70_000),
            lambda: change(other, draft, mileage=90_000),
        ]
    )
    codes = sorted([first.status_code, second.status_code])
    assert codes == [200, 409]
    winner = first if first.status_code == 200 else second
    loser = second if winner is first else first
    assert loser.json()["code"] == "draft_changed"
    current = client.get(f"{DRAFTS}/{draft['id']}").json()
    assert current["revision"] == 2
    assert current["terms"] == winner.json()["terms"]


def test_f4_delete_racing_a_change(client, make_client, drafts_on, cars, warm_pool, db):
    """F4: a deletion and a change of the same revision: exactly one takes effect."""
    email = "delete-race@example.com"
    sign_up(client, email=email)
    other = make_client()
    sign_in(other, email)
    draft = started(client, cars)
    deleted, edited = together(
        [
            lambda: remove(client, draft["id"], 1),
            lambda: change(other, draft, mileage=70_000),
        ]
    )
    db.expire_all()
    remaining = db.get(SellerDraft, draft["id"])
    if deleted.status_code == 204:
        assert remaining is None
        assert edited.status_code in (404, 409)
    else:
        assert (edited.status_code, deleted.json()["code"]) == (200, "draft_changed")
        assert (remaining.revision, remaining.mileage) == (2, 70_000)


# ---------- what Sell this car finds ----------


def test_f2_an_existing_draft_is_resumed(client, drafts_on, cars):
    sign_up(client)
    draft = started(client, cars)
    again = start(client, cars)
    assert again.status_code == 200
    assert again.json()["id"] == draft["id"]


@pytest.mark.parametrize("status", ["draft", "check_failed", "checking", "live"])
def test_f2_an_open_listing_is_the_destination(client, drafts_on, cars, db, status):
    """PD-2, L-19: the seller's open listing for the car is returned, nothing is created."""
    sign_up(client)
    listing = create_listing(client, cars)
    if status != "draft":
        client.post(f"/api/v1/listings/{listing['id']}/submit")
    if status in ("check_failed", "live"):
        assert transition(client, listing["id"], status).status_code == 200
    resp = start(client, cars)
    assert resp.status_code == 200
    assert resp.json() == {"kind": "listing", "id": listing["id"], "status": status}
    assert destinations(db) == (0, 1)


def test_f2_a_closed_listing_lets_the_car_be_sold_again(client, drafts_on, cars, engine):
    sign_up(client)
    closed = make_live(client, cars)
    close_now(client, engine, closed["id"])
    resp = start(client, cars)
    assert resp.status_code == 201
    assert resp.json()["kind"] == "intake"


@pytest.mark.parametrize(
    ("status", "code"),
    [("inactive", "vehicle_inactive"), ("cancelled", "vehicle_cancelled")],
)
def test_f2_an_unlistable_car_starts_nothing(client, drafts_on, engine, db, status, code):
    with Session(engine) as session:
        session.add(PlateStatusRow(plate="4100001", status=status))
        session.commit()
    sign_up(client)
    resp = start(client, "4100001")
    assert resp.status_code == 422
    assert resp.json()["code"] == code
    assert destinations(db) == (0, 0)


def test_f2_unknown_and_invalid_plates(client, drafts_on, db):
    sign_up(client)
    assert start(client, "4199999").json()["code"] == "plate_not_found"
    assert start(client, "12AB567").json()["code"] == "invalid_plate"
    assert destinations(db) == (0, 0)


def test_f2_a_personal_import_can_be_drafted(client, drafts_on, engine):
    with Session(engine) as session:
        session.add(PlateStatusRow(plate="4200001", status="personal_import"))
        session.commit()
    sign_up(client)
    draft = started(client, "4200001")
    assert draft["car"] == {"plate": "4200001", "status": "personal_import"}
    assert draft["title"] == {"he": "רכב ביבוא אישי", "en": "Imported vehicle"}


def test_f2_a_car_live_under_another_seller_is_refused(client, make_client, drafts_on, cars, db):
    other = make_client()
    sign_up(other)
    make_live(other, cars)
    sign_up(client)
    resp = start(client, cars)
    assert resp.status_code == 409
    assert resp.json()["code"] == "plate_already_listed"
    assert destinations(db) == (0, 1)


def test_f2_another_sellers_draft_does_not_block(client, make_client, drafts_on, cars):
    other = make_client()
    sign_up(other)
    create_listing(other, cars)
    started(other, OTHER_CARS[0])
    sign_up(client)
    assert start(client, cars).status_code == 201
    assert start(client, OTHER_CARS[0]).status_code == 201


def test_f2_three_active_cars_refuse_a_new_draft_but_keep_saved_ones(
    client, drafts_on, cars, add_vehicle
):
    """L-18: at three in checking or live a new draft is refused; a draft saved before
    stays resumable. Drafts themselves never count."""
    add_vehicle("4000005")
    sign_up(client)
    saved = started(client, cars)
    for plate in OTHER_CARS:
        make_live(client, plate)
    resp = start(client, "4000005")
    assert resp.status_code == 409
    assert resp.json()["code"] == "listing_limit_reached"
    resumed = start(client, cars)
    assert resumed.status_code == 200
    assert resumed.json()["id"] == saved["id"]


# ---------- every successful start leaves a receipt (review correction 1 on cc880b2) ----------


def receipts(db, operation_id: str) -> list[SellerDraftOperation]:
    db.expire_all()
    return list(
        db.scalars(
            select(SellerDraftOperation).where(SellerDraftOperation.operation_id == operation_id)
        )
    )


def test_f4_a_resumed_draft_replays_its_latest_state(client, drafts_on, cars, db):
    """F2, F4: a start that resumed an open draft is recorded. Its retry returns the same
    draft as it is now; the same operation for another car is a conflict."""
    sign_up(client)
    draft = started(client, cars)
    operation = new_id()
    resumed = start(client, cars, operation)
    assert (resumed.status_code, resumed.json()["id"]) == (200, draft["id"])
    changed(client, resumed.json(), mileage=70_000)
    replay = start(client, cars, operation)
    assert (replay.status_code, replay.json()["id"]) == (200, draft["id"])
    assert replay.json()["revision"] == 2
    other_car = start(client, OTHER_CARS[0], operation)
    assert (other_car.status_code, other_car.json()["code"]) == (409, "operation_conflict")
    assert destinations(db) == (1, 0)
    assert len(receipts(db, operation)) == 1


def test_f4_an_open_listing_start_replays_the_listing(client, drafts_on, cars, db):
    """F2, F4: a start that found the seller's listing, with no draft row behind it, replays
    as that listing in its current status; another car under the same operation is refused."""
    sign_up(client)
    listing = create_listing(client, cars)
    operation = new_id()
    first = start(client, cars, operation)
    assert first.json() == {"kind": "listing", "id": listing["id"], "status": "draft"}
    assert client.post(f"/api/v1/listings/{listing['id']}/submit").status_code == 202
    replay = start(client, cars, operation)
    assert replay.status_code == 200
    assert replay.json() == {"kind": "listing", "id": listing["id"], "status": "checking"}
    other_car = start(client, OTHER_CARS[0], operation)
    assert (other_car.status_code, other_car.json()["code"]) == (409, "operation_conflict")
    assert destinations(db) == (0, 1)


def test_f4_a_replayed_listing_start_after_the_listing_is_deleted(client, drafts_on, cars, db):
    """F4: the listing the start found is gone; the retry finds nothing and creates nothing."""
    sign_up(client)
    listing = create_listing(client, cars)
    operation = new_id()
    assert start(client, cars, operation).status_code == 200
    assert client.delete(f"/api/v1/listings/{listing['id']}").status_code == 204
    gone = start(client, cars, operation)
    assert (gone.status_code, gone.json()["code"]) == (404, "draft_not_found")
    assert destinations(db) == (0, 0)


@pytest.mark.parametrize("first_status", [201, 200])
def test_f4_a_replayed_start_after_deletion_never_picks_a_replacement(
    client, drafts_on, cars, db, first_status
):
    """F4: once the start's draft is deleted its retry is 404, also after a new draft for
    the same car exists. Covers the original 201 and the resumed 200."""
    sign_up(client)
    if first_status == 200:
        started(client, cars)
    operation = new_id()
    first = start(client, cars, operation)
    assert first.status_code == first_status
    assert remove(client, first.json()["id"], 1).status_code == 204
    gone = start(client, cars, operation)
    assert (gone.status_code, gone.json()["code"]) == (404, "draft_not_found")
    assert destinations(db) == (0, 0)
    replacement = started(client, cars)
    again = start(client, cars, operation)
    assert (again.status_code, again.json()["code"]) == (404, "draft_not_found")
    assert db.scalar(select(SellerDraft.id)) == uuid.UUID(replacement["id"])


def test_f4_a_replayed_resume_follows_the_conversion(client, drafts_on, cars, engine):
    sign_up(client)
    draft = changed(
        client, started(client, cars), mileage=70_000, starting_price=50_000, duration="7d"
    )
    operation = new_id()
    assert start(client, cars, operation).status_code == 200
    convert(engine, draft["id"])
    replay = start(client, cars, operation)
    assert replay.status_code == 200
    assert replay.json() == {"kind": "listing", "id": draft["id"], "status": "draft"}


def test_f4_another_account_reusing_an_operation_id_gets_only_its_own(
    client, make_client, drafts_on, cars
):
    """Receipts are per owner: the same operation ID from another account never returns
    this seller's draft."""
    sign_up(client)
    mine = started(client, cars)
    operation = new_id()
    assert start(client, cars, operation).status_code == 200
    other = make_client()
    sign_up(other)
    theirs = start(other, cars, operation)
    assert theirs.status_code == 201
    assert theirs.json()["id"] != mine["id"]
    assert start(client, cars, operation).json()["id"] == mine["id"]


def test_f4_two_retries_of_one_resume_at_once(client, drafts_on, cars, warm_pool, db):
    """A lost reply retried twice in parallel: one receipt, one destination."""
    sign_up(client)
    draft = started(client, cars)
    operation = new_id()
    results = together([lambda: start(client, cars, operation)] * 2)
    assert [resp.status_code for resp in results] == [200, 200]
    assert {resp.json()["id"] for resp in results} == {draft["id"]}
    assert len(receipts(db, operation)) == 1


def test_f4_start_receipts_do_not_depend_on_the_plate(client, drafts_on, cars, db):
    """A receipt keeps no plate, not even a digest that a seven-digit search could reverse."""
    sign_up(client)
    first, second = new_id(), new_id()
    start(client, cars, first)
    start(client, OTHER_CARS[0], second)
    (one,), (two,) = receipts(db, first), receipts(db, second)
    assert one.request_digest == two.request_digest
