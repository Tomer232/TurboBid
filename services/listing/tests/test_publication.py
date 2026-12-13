"""051d through HTTP, real Postgres and a mocked search agent."""

from collections.abc import Callable
from concurrent.futures import ThreadPoolExecutor
from dataclasses import replace
from datetime import timedelta
from threading import Barrier
from time import monotonic
from typing import Any
from uuid import UUID

import httpx
import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient
from find_testkit import FakeFindAgent
from listing.agent_client import AgentClient
from listing.disclosure_rules import RULES
from listing.disclosure_text import LABELS
from listing.models import Document, Listing, Mileage, Outbox
from listing_testkit import (
    FakeClock,
    add_document,
    create_listing,
    dashboard_photo,
    pdf_bytes,
    sign_up,
    transition,
    undated_photo,
)
from sqlalchemy import func, select, text
from sqlalchemy.orm import Session
from test_mcp_endpoint import connect, result_data
from test_questions import DECLINED, FakeAgent, ask
from test_vehicle_history import NOW, VIN, recheck, submit

API = "/api/v1/listings"


def upload(client: TestClient, key: str, seed: int, kind: str, **fields: Any) -> None:
    data = dashboard_photo(NOW) if kind == "odometer_photo" else pdf_bytes(seed=seed)
    doc = add_document(client, key, data).json()["id"]
    recheck(client, key, doc, fields, kind)


def upload_licence(client: TestClient, key: str, plate: str) -> None:
    upload(
        client,
        key,
        2,
        "vehicle_licence",
        vin=VIN,
        plate=plate,
        model="ZRE211L",
        ownership_date="2024-07-15",
        validity_date="2026-05-09",
    )


def basics(client: TestClient, plate: str) -> str:
    key, _ = submit(client, plate)
    assert transition(client, key, "live").is_success
    upload_licence(client, key, plate)
    upload(client, key, 3, "odometer_photo", odometer=85000)
    return key


def service(client: TestClient, key: str, count: int, seed: int = 4) -> None:
    fields = {}
    for i in range(1, count + 1):
        fields[f"service_visit.{i}.kind"] = "routine"
        fields[f"service_visit.{i}.date"] = f"2026-0{i}-01"
    upload(client, key, seed, "garage_invoice", **fields)


def claims(client: TestClient, key: str, start: str, seed: int = 5) -> None:
    upload(
        client,
        key,
        seed,
        "claims_report",
        **{
            "claims_period.1.from": start,
            "claims_period.1.to": "2026-12-01",
            "claims_period.1.claims_count": 0,
            "claims_period.1.basis": "official_report",
        },
    )


@pytest.fixture
def published(app: FastAPI, monkeypatch: pytest.MonkeyPatch, clock: FakeClock) -> FakeFindAgent:
    clock.set(NOW)
    settings = replace(
        app.state.settings, history_origin="presentation", disclosure_publication="live"
    )
    monkeypatch.setitem(app.state._state, "settings", settings)
    fake = FakeFindAgent()
    monkeypatch.setitem(
        app.state._state,
        "agent_client",
        AgentClient("http://agent.test", 5, transport=httpx.MockTransport(fake)),
    )
    return fake


def changes(db: Session) -> int:
    return db.scalar(
        select(func.count()).select_from(Outbox).where(Outbox.event_type == "listing.changed")
    )


def test_ac2_ac3_level_only_replay_and_daily_roll(
    published: FakeFindAgent,
    client: TestClient,
    add_vehicle: Callable,
    db: Session,
    make_client: Callable,
    clock: FakeClock,
) -> None:
    assert set(LABELS) == set(RULES)
    add_vehicle("3333333", vin=VIN)
    key = basics(client, "3333333")
    buyer = make_client()
    path = f"{API}/{key}"
    one = buyer.get(path).json()
    assert one["badges"][0]["seller_level"] == 1
    before = changes(db)
    service(client, key, 2)
    two = buyer.get(path).json()
    assert changes(db) == before + 1
    assert two["badges"][0]["seller_level"] == 2
    assert two["evaluation_revision"] > one["evaluation_revision"]
    claims(client, key, "2026-08-01")
    partial = buyer.get(path).json()
    seller, car = partial["badges"]
    assert seller["completed_groups"] == ["basics", "service"]
    assert car["colour"] == "grey"
    assert car["history_coverage"] == seller["history_coverage"]
    assert car["history_coverage"]["uncovered"] == [{"from": "2024-07-15", "to": "2026-07-31"}]
    assert "claims_report" not in str(partial) and "badge_actions" not in partial
    assert client.get(path).json()["badge_actions"]
    claims(client, key, "2024-07-15", 6)
    full = buyer.get(path).json()
    assert full["badges"][0]["seller_level"] == 3 and full["badges"][1]["colour"] == "green"
    assert (
        buyer.get(API, params={"green": "car"}).json()["items"][0]["evaluation_revision"]
        == full["evaluation_revision"]
    )
    assert not db.scalar(text("SELECT count(*) FROM listing.history_events"))
    count = changes(db)
    evaluate = f"/internal/v1/listings/{key}/evaluate"
    assert client.post(evaluate).json()["evaluation_revision"] == full["evaluation_revision"]
    assert client.post(evaluate, params={"check_attempt": 1}).status_code == 409
    clock.advance(timedelta(days=1))
    assert client.post(evaluate).json()["evaluation_revision"] > full["evaluation_revision"]
    assert changes(db) == count


# 059 RC-4: what a browse or find card may say about a badge, and nothing private.
CARD_BADGE_FIELDS = {"badge", "colour", "has_notice", "seller_level", "headline_code"}


def test_059b_b3_card_summary_names_the_groups_of_its_level(
    published: FakeFindAgent,
    client: TestClient,
    add_vehicle: Callable,
    make_client: Callable,
    app: FastAPI,
) -> None:
    """B3: two level-2 cards differ in their earned groups; no private field reaches a card."""
    service_seller = make_client()
    add_vehicle("1111111", vin=VIN)
    serviced = basics(service_seller, "1111111")
    service(service_seller, serviced, 2)
    claims_seller = make_client()
    add_vehicle("2222222", vin=VIN)
    claimed = basics(claims_seller, "2222222")
    claims(claims_seller, claimed, "2024-07-15")

    cards = {item["id"]: item for item in client.get(API).json()["items"]}
    groups = {key: cards[key]["badges"][0]["completed_groups"] for key in (serviced, claimed)}
    assert groups == {serviced: ["basics", "service"], claimed: ["basics", "claims"]}
    assert {cards[key]["badges"][0]["seller_level"] for key in groups} == {2}
    published.query = "documented"
    found = client.post(API + "/find", json={"text": "documented"}).json()["results"]
    assert {result["listing"]["id"] for result in found} == set(groups)
    for card in [*cards.values(), *(result["listing"] for result in found)]:
        seller, car = card["badges"]
        assert set(seller) == CARD_BADGE_FIELDS | {"completed_groups"}
        assert set(car) == CARD_BADGE_FIELDS
    app.state.settings = replace(app.state.settings, disclosure_publication="legacy")
    legacy = client.get(API).json()["items"]
    assert all("completed_groups" not in badge for item in legacy for badge in item["badges"])


@pytest.mark.anyio
@pytest.mark.parametrize("anyio_backend", ["asyncio"])
async def test_ac15_browse_find_and_rollback(
    anyio_backend: str,
    published: FakeFindAgent,
    client: TestClient,
    add_vehicle: Callable,
    db: Session,
    make_client: Callable,
    app: FastAPI,
) -> None:
    keys = []
    for plate, visits, start in [
        ("1111111", 2, "2024-10-10"),
        ("2222222", 3, "2025-12-01"),
        ("3333333", 3, "2024-10-10"),
    ]:
        owner = make_client()
        add_vehicle(plate, vin=VIN)
        key = basics(owner, plate)
        service(owner, key, visits)
        claims(owner, key, start)
        keys.append(key)
    service(owner, key, 3, 6)
    expected = keys[::-1]
    filters = {"green": ["seller"], "min_seller_level": 2, "no_red": True}
    page = client.get(API, params=filters).json()
    assert [item["id"] for item in page["items"]] == expected
    assert client.get(API, params={"green": "car"}).json()["total"] == 0
    assert "rank_key" not in str(page)
    async with connect(app) as session:
        items = result_data(await session.call_tool("search_listings", filters))["items"]
        assert [item["id"] for item in items] == expected
        assert all(item["badges"][0]["seller_level"] == 2 for item in items)
    published.filters = filters
    published.query = "routine"
    published.cards_status = 503
    result = client.post(API + "/find", json={"text": "documented service"}).json()
    assert [item["listing"]["id"] for item in result["results"]] == expected
    assert set(published.card_requests[0]["revisions"]) == set(keys)
    for i, key in enumerate(keys):
        db.get(Listing, UUID(key)).rank_key = 10 - i
    db.commit()
    app.state.settings = replace(app.state.settings, disclosure_publication="legacy")
    old = client.get(API).json()["items"]
    assert [item["id"] for item in old] == keys
    assert all("seller_level" not in item["badges"][0] for item in old)


def test_nf13_mock_answers_at_demo_scale(
    published: FakeFindAgent,
    app: FastAPI,
    client: TestClient,
    add_vehicle: Callable,
    make_client: Callable,
    db: Session,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """NF-13, Q-2. Twenty different logged-in buyers, mocked HTTP inference."""
    add_vehicle("3333333", vin=VIN)
    key = basics(client, "3333333")
    db.execute(
        text("""
        INSERT INTO listing.listings
          (id, seller_id, plate, car, mileage, title_he, title_en, starting_price, duration,
           status, ends_at)
        SELECT gen_random_uuid(), seller_id, (5000000+n)::text, car, mileage, title_he,
               title_en, starting_price, duration, status, ends_at
        FROM listing.listings CROSS JOIN generate_series(1,199) n WHERE id=:key
    """),
        {"key": key},
    )
    db.commit()
    assert client.get(API).json()["total"] == 200
    fake = FakeAgent()
    fake.body = DECLINED
    monkeypatch.setitem(
        app.state._state,
        "agent_client",
        AgentClient("http://agent.test", 5, transport=httpx.MockTransport(fake)),
    )
    buyers = [make_client() for _ in range(20)]
    for buyer in buyers:
        sign_up(buyer)
    ready = Barrier(20, timeout=30)

    def timed(buyer: TestClient) -> float:
        ready.wait()
        start = monotonic()
        response = ask(buyer, key, "What was checked?")
        assert response.status_code == 201, response.text
        return monotonic() - start

    with ThreadPoolExecutor(max_workers=20) as pool:
        p95 = sorted(pool.map(timed, buyers))[18]
    print(f"mock answer p95 {p95:.3f}s")
    assert p95 <= 8
    assert len(fake.requests) == 20
    assert all(
        "Seller disclosure" in item["badges"][0]["reasons"][0]["text"] for item in fake.requests
    )


def test_ac8_reversal_red_partition_and_current_search(
    published: FakeFindAgent,
    add_vehicle: Callable,
    client: TestClient,
    make_client: Callable,
    db: Session,
    app: FastAPI,
) -> None:
    """C-16, Q-11, Q-12. Even a perfect card cannot reverse red. Recheck after ranking."""
    add_vehicle("1111111", vin=VIN)
    red = basics(make_client(), "1111111")
    seller = make_client()
    add_vehicle("2222222", vin=VIN)
    grey, _ = submit(seller, "2222222")
    assert transition(seller, grey, "live").is_success
    owner = make_client()
    add_vehicle("3333333", vin=VIN)
    other = basics(owner, "3333333")
    # Red Seller with earned basics still has a level, but cannot pass green Seller.
    listing = db.get(Listing, UUID(red))
    from listing.models import Fact

    entry = db.scalar(
        select(Fact).where(
            Fact.listing_id == listing.id, Fact.source == "seller", Fact.name == "mileage"
        )
    )
    entry.value = 60000
    listing.mileage = 60000
    db.commit()
    path = f"/internal/v1/listings/{red}/evaluate"
    assert client.post(path).json()["badges"][0]["colour"] == "red"
    assert [item["id"] for item in client.get(API, params={"green": "seller"}).json()["items"]] == [
        other
    ]
    published.query = "routine"
    published.card_order = [red]
    result = client.post(API + "/find", json={"text": "routine service"}).json()
    assert [item["listing"]["id"] for item in result["results"]] == [other, grey, red]
    entry.value = 85000
    listing.mileage = 85000
    db.commit()
    corrected = client.post(path).json()
    assert corrected["badges"][0]["colour"] == "green"
    assert "mileage_contradicts_odometer" not in str(corrected)

    def expire_during_call(request: httpx.Request) -> httpx.Response:
        if request.url.path.endswith("listing-cards"):
            listing.ends_at = NOW - timedelta(seconds=1)
            db.commit()
        return published(request)

    app.state.agent_client = AgentClient(
        "http://agent.test", 5, transport=httpx.MockTransport(expire_during_call)
    )
    fresh = client.post(API + "/find", json={"text": "routine service"}).json()
    assert [item["listing"]["id"] for item in fresh["results"]] == [other, grey]


def test_dismiss_after_confirm_and_after_publication(
    published: FakeFindAgent,
    client: TestClient,
    add_vehicle: Callable,
    db: Session,
    make_client: Callable,
) -> None:
    """C-13, AC-8. Only the material publication moves the lower worker fence."""
    from test_badge_action_flow import action, choose, evaluate, live, owner_view

    key = live(client, add_vehicle, db.bind)
    owner = owner_view(client, key)
    service_gap = action(owner, "routine_service")
    missing = action(owner, "claims_history")
    start = owner["evaluation_revision"]
    confirmed = choose(client, key, service_gap["id"], start, "missed_service", confirmed=True)
    assert confirmed.json()["evaluation_revision"] == start + 1
    dismissed = choose(client, key, missing["id"], start + 1, "dismiss")
    assert dismissed.json()["evaluation_revision"] == start + 2
    internal = f"/internal/v1/listings/{key}"
    pending = client.get(internal).json()
    assert pending["publication_revision"] == start
    assert pending["evaluation_revision"] == start + 2
    refreshed = evaluate(client, key)
    assert refreshed["evaluation_revision"] == start + 3
    assert "Seller reports no service" in refreshed["card_text"]
    assert choose(client, key, missing["id"], start + 3, "reopen").is_success
    current = client.get(internal).json()
    assert current["publication_revision"] == start + 3
    assert current["evaluation_revision"] == start + 4
    assert evaluate(client, key) == refreshed
    assert (
        make_client().get(f"{API}/{key}").json()["badges"][1]["headline_code"] == "missed_service"
    )


def test_badge_answers_follow_shadow_cutover_and_rollback(
    published: FakeFindAgent,
    client: TestClient,
    add_vehicle: Callable,
    make_client: Callable,
    db: Session,
    app: FastAPI,
) -> None:
    from listing.models import Question
    from listing.publication_upgrade import rebuild
    from test_badge_action_flow import evaluate, live
    from test_questions import ANSWERED

    live_settings = app.state.settings
    shadow = replace(live_settings, disclosure_publication="shadow")
    app.state.settings = replace(live_settings, disclosure_publication="legacy")
    key = live(client, add_vehicle, db.bind)
    buyer = make_client()
    sign_up(buyer)
    fake = FakeAgent()
    app.state.agent_client = AgentClient(
        "http://agent.test", 5, transport=httpx.MockTransport(fake)
    )
    fact = ANSWERED["sentences"][0]

    def mixed(text: str) -> dict:
        citation = dict(fact["citations"][0], source_id="badge:car", kind="badge", quote=text)
        return {**ANSWERED, "sentences": [fact, {"text": text, "citations": [citation]}]}

    fake.body = mixed("Car is green.")
    old = ask(buyer, key).json()
    assert len(old["sentences"]) == 2
    # Simulate an existing answer produced before sentence versioning.
    saved = db.get(Question, UUID(old["id"]))
    saved.sentences = [
        {k: v for k, v in s.items() if k != "badge_version"} for s in saved.sentences
    ]
    db.commit()
    db.info["settings"] = shadow
    before = db.scalar(select(func.count()).select_from(Outbox))
    for _ in range(2):
        assert rebuild(db, NOW)["evaluated"] == 1
        db.commit()
    assert db.scalar(select(func.count()).select_from(Outbox)) == before
    assert len(fake.requests) == 1
    app.state.settings = live_settings
    assert evaluate(client, key)["badges"][1]["colour"] == "grey"
    url = f"{API}/{key}/questions"

    def answers():
        return {q["id"]: q["sentences"] for q in buyer.get(url).json()["items"]}

    assert answers()[old["id"]] == old["sentences"][:1]
    fake.body = mixed("Car is grey.")
    new = ask(buyer, key).json()
    assert len(new["sentences"]) == 2
    assert "badge_version" not in str(new)
    app.state.settings = shadow
    assert answers()[old["id"]] == old["sentences"]
    assert answers()[new["id"]] == new["sentences"][:1]
    # A legacy answer finishing after activation retains only its unrelated fact.
    fake.body = mixed("Car is green.")

    def activate():
        app.state.settings = live_settings

    fake.during_call = activate
    late = ask(buyer, key).json()
    assert late["sentences"] == old["sentences"][:1]
    assert answers()[late["id"]] == old["sentences"][:1]
    assert answers()[new["id"]] == new["sentences"]
    assert len(fake.requests) == 3


def test_confirmation_follows_only_its_original_service_gap(
    published: FakeFindAgent,
    client: TestClient,
    add_vehicle: Callable,
    db: Session,
    make_client: Callable,
) -> None:
    from test_badge_action_flow import action, choose, evaluate, live, owner_view

    key = live(client, add_vehicle, db.bind)
    path = f"{API}/{key}"
    buyer = make_client()
    owner = owner_view(client, key)
    original = action(owner, "routine_service")["id"]
    assert choose(
        client, key, original, owner["evaluation_revision"], "missed_service", confirmed=True
    ).is_success
    confirmed = evaluate(client, key)
    assert confirmed["badges"][1]["colour"] == "yellow"
    before = changes(db)
    doc = add_document(client, key, pdf_bytes(seed=12)).json()["id"]
    recheck(
        client, key, doc, {"service_visit.1.kind": "routine", "service_visit.1.date": "2024-06-01"}
    )
    # Inspect the very first publication, before any replay can correct a stale answer.
    first = buyer.get(path).json()
    assert first["badges"][1]["colour"] == "grey"
    assert "missed_service" not in str(first)
    new = action(owner_view(client, key), "routine_service")
    assert new["id"] != original and new["response"] is None and new["kind"] == "service_gap"
    assert changes(db) == before + 1
    events = db.scalars(select(Outbox).where(Outbox.event_type == "listing.changed")).all()
    added = [
        event.payload for event in events if "garage_invoice" in event.payload["documents_added"]
    ]
    assert len(added) == 1
    assert {"badge": "car", "from": "yellow", "to": "grey"} in added[0]["badge_changes"]
    replay = evaluate(client, key)
    assert replay["evaluation_revision"] == first["evaluation_revision"]
    assert "missed_service" not in str(replay)
    assert changes(db) == before + 1

    assert client.delete(f"{path}/documents/{doc}").is_success
    restored = buyer.get(path).json()
    assert restored["badges"][1]["headline_code"] == "missed_service"
    previous = action(owner_view(client, key), "routine_service")
    assert previous["id"] == original and previous["response"] == "missed_service"
    assert evaluate(client, key)["evaluation_revision"] == restored["evaluation_revision"]
    assert changes(db) == before + 2


@pytest.mark.parametrize("legacy", ["confirmed_by_document", "registry"])
def test_052_legacy_source_does_not_claim_current_verification(
    published: FakeFindAgent,
    client: TestClient,
    add_vehicle: Callable,
    make_client: Callable,
    db: Session,
    legacy: str,
) -> None:
    from listing.answer_context import buyer_visible_facts

    add_vehicle("3333333", vin=VIN)
    key, _ = submit(client, "3333333")
    assert transition(client, key, "live").is_success
    row = db.get(Listing, UUID(key))
    row.mileage_label = legacy
    db.commit()
    before = (row.mileage, row.ends_at, row.bid_count, changes(db))
    buyer = make_client()
    assert buyer.get(f"{API}/{key}").json()["mileage_label"] == "seller_reported"
    assert buyer.get(API).json()["items"][0]["mileage_label"] == "seller_reported"
    [current] = [f for f in buyer_visible_facts(db, UUID(key)) if f.name == "mileage"]
    assert current.mileage_label == "seller_reported"
    db.refresh(row)
    assert row.mileage_label == legacy
    assert before == (row.mileage, row.ends_at, row.bid_count, changes(db))


def test_052_live_correction_preserves_auction_and_notifies_once(
    published: FakeFindAgent,
    client: TestClient,
    add_vehicle: Callable,
    make_client: Callable,
    db: Session,
) -> None:
    """L-1, C-8, C-22, Q-2: one click, one effective number and a single notification."""
    from listing.answer_context import buyer_visible_facts
    from listing_testkit import bid

    add_vehicle("3333333", vin=VIN)
    key, _ = submit(client, "3333333")
    assert transition(client, key, "live").is_success
    buyer = make_client()
    sign_up(buyer)
    assert bid(buyer, key, 50000).is_success
    upload(client, key, 3, "odometer_photo", odometer=85001)
    path = f"{API}/{key}"
    view = client.get(path).json()
    before = changes(db)
    body = {"token": view["mileage_review"]["token"], "source": "photo"}
    for _ in range(2):
        response = client.put(path + "/mileage-review", json=body)
        assert response.status_code == 204, response.text
    assert changes(db) == before + 1
    saved = buyer.get(path).json()
    assert saved["mileage"] == 85001 and saved["mileage_label"] == "confirmed_by_document"
    assert "mileage_contradicts_odometer" not in str(saved)
    assert saved["ends_at"] == view["ends_at"] and saved["bid_count"] == 1
    assert client.get(path).json().get("mileage_review") is None
    assert buyer.get(API).json()["items"][0]["mileage"] == 85001
    facts = buyer_visible_facts(db, UUID(key))
    [current] = [f for f in facts if f.name == "mileage"]
    assert current.value == 85001 and current.mileage_label == "confirmed_by_document"

    published.constraints = {"max_mileage_km": 85000}
    assert buyer.post(API + "/find", json={"text": "under 85000 km"}).json()["results"] == []
    published.constraints = {"max_mileage_km": 85001}
    [hit] = buyer.post(API + "/find", json={"text": "up to 85001 km"}).json()["results"]
    assert hit["listing"]["mileage"] == 85001


def test_052_dispute_by_removing_live_photo_allows_one_manual_save(
    published: FakeFindAgent, client: TestClient, add_vehicle: Callable, clock: FakeClock
) -> None:
    add_vehicle("3333333", vin=VIN)
    key, _ = submit(client, "3333333")
    assert transition(client, key, "live").is_success
    path = f"{API}/{key}"
    assert client.get(path).json().get("mileage_review") is None
    upload(client, key, 3, "odometer_photo", odometer=87000)
    view = client.get(path).json()
    old = view["mileage_review"]["token"]
    doc = view["documents"][0]["id"]
    assert client.delete(f"{path}/documents/{doc}").is_success
    review = client.get(path).json()["mileage_review"]
    assert review["status"] == "missing"
    body = {"source": "manual", "mileage": 86000, "token": old}
    assert client.put(path + "/mileage-review", json=body).status_code == 409
    body["token"] = review["token"]
    assert client.put(path + "/mileage-review", json=body).is_success
    saved = client.get(path).json()
    assert saved["mileage"] == 86000 and saved["mileage_label"] == "seller_reported"
    assert saved.get("mileage_review") is None
    clock.set(NOW + timedelta(days=40))
    assert client.put(path + "/mileage-review", json=body).status_code == 409


def live_with_licence_and_undated_photo(
    client: TestClient, db: Session, plate: str, typed_km: int, photo_km: int
) -> str:
    """052 amendment: a live listing above a 20,000 km registry floor, its matched licence
    read, then an exported gauge photo with no DateTimeOriginal checked as document.added."""
    db.add(
        Mileage(
            plate=plate,
            last_test_km=20000,
            never_tested=False,
            structural_change=False,
            lpg_added=False,
            colour_changed=False,
            tyre_changed=False,
        )
    )
    db.commit()
    sign_up(client)
    key = create_listing(client, plate, mileage=typed_km)["id"]
    assert client.post(f"{API}/{key}/submit").status_code == 202
    assert transition(client, key, "live").is_success
    upload_licence(client, key, plate)
    photo = add_document(client, key, undated_photo()).json()["id"]
    recheck(client, key, photo, {"odometer": photo_km}, "odometer_photo")
    assert db.get(Document, UUID(photo)).captured_at is None
    return key


def test_052_amendment_undated_live_photo_opens_the_review_and_earns_level_1(
    published: FakeFindAgent,
    client: TestClient,
    add_vehicle: Callable,
    make_client: Callable,
    db: Session,
) -> None:
    """052 amendment, acceptance 1: 23,000 typed, 24,250 on an undated photo."""
    add_vehicle("3333333", vin=VIN)
    key = live_with_licence_and_undated_photo(client, db, "3333333", 23000, 24250)
    path = f"{API}/{key}"
    view = client.get(path).json()
    review = view["mileage_review"]
    assert review["status"] == "current" and review["photo_km"] == 24250
    body = {"token": review["token"], "source": "photo"}
    assert client.put(path + "/mileage-review", json=body).status_code == 204
    owner = client.get(path).json()
    assert owner.get("mileage_review") is None
    assert "mileage" not in [a["item"] for a in owner["badge_actions"]]

    buyer = make_client()
    saved = buyer.get(path).json()
    assert saved["mileage"] == 24250 and saved["mileage_label"] == "confirmed_by_document"
    seller = saved["badges"][0]
    assert (seller["seller_level"], seller["colour"]) == (1, "green")
    assert seller["headline_code"] == "seller.level_1"
    assert buyer.get(API).json()["items"][0]["mileage"] == 24250
    published.constraints = {"max_mileage_km": 24250}
    [hit] = buyer.post(API + "/find", json={"text": "up to 24250 km"}).json()["results"]
    assert hit["listing"]["mileage"] == 24250


def test_052_amendment_undated_photo_matching_the_typed_km_needs_no_action(
    published: FakeFindAgent,
    client: TestClient,
    add_vehicle: Callable,
    make_client: Callable,
    db: Session,
) -> None:
    add_vehicle("3333333", vin=VIN)
    key = live_with_licence_and_undated_photo(client, db, "3333333", 24250, 24250)
    path = f"{API}/{key}"
    assert client.get(path).json().get("mileage_review") is None
    saved = make_client().get(path).json()
    assert saved["mileage"] == 24250 and saved["mileage_label"] == "confirmed_by_document"
    seller = saved["badges"][0]
    assert (seller["seller_level"], seller["colour"]) == (1, "green")
    assert seller["headline_code"] == "seller.level_1"
