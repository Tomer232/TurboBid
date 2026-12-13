"""056 Demo A: thirty people on one venue connection, with bounded guest access (A1–A4).

Every guest shares the one public address Caddy appends to X-Forwarded-For. agent-service
is a deterministic stub at the HTTP boundary (NF-34) and Postgres is real, so the limits,
locks and counts below are the production code paths. No provider is called; nothing
here measures model quality, provider latency or provider quota.
"""

from __future__ import annotations

import hashlib
import json
import logging
import statistics
import threading
import time
from collections import Counter
from collections.abc import Callable, Iterator
from concurrent.futures import ThreadPoolExecutor
from dataclasses import replace
from datetime import timedelta
from string import ascii_lowercase
from typing import Any

import httpx
import pytest
from fastapi.testclient import TestClient
from find_testkit import FakeFindAgent
from listing.agent_client import FIND_FILTERS_PATH, AgentClient
from listing.guest_quota import (
    GUEST_COOKIE,
    GuestKeys,
    GuestLimits,
    GuestTokens,
    Purpose,
    guest_keys,
    reserve,
)
from listing.guest_quota_cleanup import forget_all_expired
from listing.models import Bid, FindRequest, GuestQuotaEvent
from listing_testkit import TEST_ADDRESS_HASH_SALT, make_live, sign_up
from sqlalchemy import func, select
from sqlalchemy.orm import Session
from starlette.requests import Request
from tb_common.errors import ProblemError
from tb_common.session import SESSION_COOKIE

VENUE = "203.0.113.50"  # the venue's one public address, as the proxy appends it
OTHER_VENUE = "198.51.100.20"
PLATE = "1234567"
SESSION_PATH = "/api/v1/sessions/current"


# ---------- fixtures and helpers ----------


@pytest.fixture
def agent(app) -> Iterator[FakeFindAgent]:
    fake = FakeFindAgent()
    original = app.state.agent_client
    app.state.agent_client = AgentClient(
        "http://agent.test", 5, transport=httpx.MockTransport(fake)
    )
    yield fake
    app.state.agent_client = original


@pytest.fixture
def limits(settings) -> GuestLimits:
    return GuestLimits.from_settings(settings)


@pytest.fixture
def small_limits(app) -> Iterator[Callable[..., None]]:
    """Lower limits for HTTP tests that walk past an aggregate cap; restored afterwards."""
    original = app.state.settings

    def _use(**limits: int) -> None:
        app.state.settings = replace(original, **limits)

    yield _use
    app.state.settings = original


def forwarded(address: str) -> dict[str, str]:
    return {"X-Forwarded-For": address}


def bootstrap(client: TestClient, address: str = VENUE) -> httpx.Response:
    response = client.get(SESSION_PATH, headers=forwarded(address))
    assert response.status_code == 200, response.text
    return response


def search(client: TestClient, text: str = "family car", address: str = VENUE) -> httpx.Response:
    return client.post("/api/v1/listings/find", json={"text": text}, headers=forwarded(address))


def look_up(client: TestClient, address: str = VENUE) -> httpx.Response:
    return client.get(f"/api/v1/registry/plates/{PLATE}", headers=forwarded(address))


def keys_of(app, address: str, cookie: str | None = None) -> GuestKeys:
    """The keys the routes would count a request under, built the same way."""
    headers = [(b"x-forwarded-for", address.encode())]
    if cookie is not None:
        headers.append((b"cookie", f"{GUEST_COOKIE}={cookie}".encode()))
    scope = {"type": "http", "headers": headers, "client": ("127.0.0.1", 5000), "app": app}
    return guest_keys(Request(scope))


def fresh_guest(app, address: str = VENUE) -> GuestKeys:
    return keys_of(app, address, app.state.guest_tokens.issue())


def try_reserve(engine, keys: GuestKeys, purpose: Purpose, now, limits: GuestLimits) -> bool:
    with Session(engine) as db:
        try:
            reserve(db, keys, purpose, now, limits)
        except ProblemError as refused:
            assert refused.status == 429 and refused.code == "rate_limited"
            assert int(refused.headers["Retry-After"]) > 0
            return False
        db.commit()
        return True


def reserve_all(engine, keys: GuestKeys, purpose: Purpose, count: int, now, limits) -> None:
    for _ in range(count):
        assert try_reserve(engine, keys, purpose, now, limits)


def refused_scopes(caplog) -> list[str]:
    [last] = [r for r in caplog.records if r.getMessage() == "guest quota refused"][-1:]
    return last.full


def percentile_95(samples: list[float]) -> float:
    return statistics.quantiles(samples, n=20, method="inclusive")[-1]


def timed(call: Callable[[], httpx.Response]) -> tuple[httpx.Response, float]:
    started = time.perf_counter()
    response = call()
    return response, (time.perf_counter() - started) * 1000


# ---------- ADR 015: the session check and the guest cookie ----------


def test_adr015_guest_session_check_is_null_with_an_httponly_guest_cookie(client):
    response = bootstrap(client)

    assert response.json() == {"user": None}
    assert response.headers["Cache-Control"] == "private, no-store"
    set_cookie = response.headers["set-cookie"].lower()
    assert set_cookie.startswith(f"{GUEST_COOKIE}=")
    assert "httponly" in set_cookie and "samesite=lax" in set_cookie and "path=/" in set_cookie
    token = client.cookies[GUEST_COOKIE]
    assert token not in response.text  # the value never appears in the body


def test_adr015_a_valid_guest_cookie_is_reused_and_an_invalid_one_replaced(app, client):
    bootstrap(client)
    first = client.cookies[GUEST_COOKIE]

    again = bootstrap(client)  # a second tab in the same browser

    assert "set-cookie" not in again.headers
    assert client.cookies[GUEST_COOKIE] == first
    tampered = first[:-2] + "xx"
    client.cookies.clear()
    client.cookies.set(GUEST_COOKIE, tampered)
    replaced = bootstrap(client)
    new_token = replaced.headers["set-cookie"].split(";")[0].removeprefix(f"{GUEST_COOKIE}=")
    assert new_token not in (first, tampered)
    assert app.state.guest_tokens.guest_id(new_token) is not None


def test_adr015_the_secure_flag_follows_the_cookie_setting(client, app, small_limits):
    small_limits(cookie_secure=True)
    assert "secure" in bootstrap(client).headers["set-cookie"].lower()


def test_adr015_signed_in_session_check_returns_the_user_and_no_guest_cookie(client):
    user = sign_up(client, display_name="Dana")

    response = bootstrap(client)

    assert response.json()["user"] == {key: user[key] for key in response.json()["user"]}
    assert response.json()["user"]["id"] == user["id"] and "email" not in response.text
    assert GUEST_COOKIE not in response.headers.get("set-cookie", "")


def test_adr015_a_guest_cookie_grants_no_account_access(client, make_client):
    """The protected `GET /users/me` keeps its 401 for a guest, and a guest token presented
    as the session cookie is not a session."""
    bootstrap(client)
    assert client.get("/api/v1/users/me").status_code == 401
    impostor = make_client()
    impostor.cookies.set(SESSION_COOKIE, client.cookies[GUEST_COOKIE])
    assert impostor.get("/api/v1/users/me").status_code == 401
    assert bootstrap(impostor).json() == {"user": None}


@pytest.mark.nodb
def test_adr015_guest_tokens_refuse_tampered_expired_and_foreign_values(settings):
    tokens = GuestTokens(settings.session_secret)
    token = tokens.issue(now=1_000)
    assert tokens.guest_id(token, now=1_001) is not None
    assert tokens.guest_id(token, now=1_000 + 12 * 3600) is None  # expired
    assert tokens.guest_id(token[:-1] + ("A" if token[-1] != "A" else "B"), now=1_001) is None
    assert GuestTokens("another-secret-" + "x" * 40).guest_id(token, now=1_001) is None
    assert tokens.guest_id("v1.e30.abc", now=1_001) is None
    assert tokens.guest_id("g1." + "a" * 300, now=1_001) is None


# ---------- A2: limits, the rolling boundary, cookies and churn ----------


def test_a2_the_21st_guest_search_waits_another_guest_succeeds_and_the_hour_recovers(
    client, make_client, agent, clock
):
    guest = make_client()
    bootstrap(guest)
    for _ in range(20):
        assert search(guest).status_code == 200

    refused = search(guest)

    assert refused.status_code == 429 and refused.json()["code"] == "rate_limited"
    assert int(refused.headers["Retry-After"]) == 3600
    neighbour = make_client()
    bootstrap(neighbour)
    assert search(neighbour).status_code == 200  # same connection, own allowance
    clock.advance(timedelta(minutes=59, seconds=59))
    assert int(search(guest).headers["Retry-After"]) == 1
    clock.advance(timedelta(seconds=1))
    assert search(guest).status_code == 200
    assert len(agent.filter_requests) == 22  # refused requests never reached the model


def test_a2_guest_allowances_at_n_and_n_plus_one(app, engine, clock, limits, caplog):
    """Searches and watch parses share 20; private questions 10; plate lookups 30."""
    caplog.set_level(logging.INFO, logger="listing.guest_quota")
    now = clock()
    searcher, watcher, asker, looker = (fresh_guest(app) for _ in range(4))
    reserve_all(engine, searcher, Purpose.search, 20, now, limits)
    assert not try_reserve(engine, searcher, Purpose.search, now, limits)
    assert not try_reserve(engine, searcher, Purpose.watch, now, limits)
    assert refused_scopes(caplog) == ["guest"]

    reserve_all(engine, watcher, Purpose.search, 19, now, limits)
    assert try_reserve(engine, watcher, Purpose.watch, now, limits)
    assert not try_reserve(engine, watcher, Purpose.search, now, limits)

    reserve_all(engine, asker, Purpose.question, 10, now, limits)
    assert not try_reserve(engine, asker, Purpose.question, now, limits)
    assert try_reserve(engine, asker, Purpose.search, now, limits)  # separate allowance

    reserve_all(engine, looker, Purpose.plate, 30, now, limits)
    assert not try_reserve(engine, looker, Purpose.plate, now, limits)
    assert refused_scopes(caplog) == ["guest"]


def test_a2_guest_plate_lookups_through_the_route(client, add_vehicle, clock):
    add_vehicle(PLATE)
    bootstrap(client)
    for _ in range(30):
        assert look_up(client).status_code == 200
    refused = look_up(client)
    assert refused.status_code == 429 and int(refused.headers["Retry-After"]) > 0


def test_a2_address_caps_at_n_and_n_plus_one(app, engine, clock, limits, caplog):
    """180 guest model requests and 600 plate lookups per address, across its guests."""
    caplog.set_level(logging.INFO, logger="listing.guest_quota")
    now = clock()
    for _ in range(9):
        reserve_all(engine, fresh_guest(app), Purpose.search, 20, now, limits)
    newcomer = fresh_guest(app)
    assert not try_reserve(engine, newcomer, Purpose.search, now, limits)
    assert not try_reserve(engine, newcomer, Purpose.question, now, limits)
    assert refused_scopes(caplog) == ["address"]
    assert try_reserve(engine, fresh_guest(app, OTHER_VENUE), Purpose.search, now, limits)

    for _ in range(20):
        reserve_all(engine, fresh_guest(app), Purpose.plate, 30, now, limits)
    assert not try_reserve(engine, fresh_guest(app), Purpose.plate, now, limits)
    assert refused_scopes(caplog) == ["address"]


def test_a2_all_guest_model_cap_at_n_and_n_plus_one(app, engine, clock, limits, caplog):
    caplog.set_level(logging.INFO, logger="listing.guest_quota")
    now = clock()
    for index in range(15):  # 8 guests on one address and 7 on another: 300 requests
        address = VENUE if index < 8 else OTHER_VENUE
        reserve_all(engine, fresh_guest(app, address), Purpose.search, 20, now, limits)

    assert not try_reserve(engine, fresh_guest(app, "192.0.2.1"), Purpose.question, now, limits)
    assert refused_scopes(caplog) == ["all_guests"]
    assert try_reserve(engine, fresh_guest(app, "192.0.2.1"), Purpose.plate, now, limits)


def test_a2_simultaneous_last_slots_admit_exactly_one(app, engine, clock, limits):
    now = clock()
    guest = fresh_guest(app)
    reserve_all(engine, guest, Purpose.search, 19, now, limits)
    start = threading.Barrier(8)

    def contend(_: int) -> bool:
        start.wait()
        return try_reserve(engine, guest, Purpose.search, now, limits)

    with ThreadPoolExecutor(8) as pool:
        outcomes = list(pool.map(contend, range(8)))

    assert outcomes.count(True) == 1


def test_a2_simultaneous_last_plate_lookups_through_the_route(client, add_vehicle, clock):
    add_vehicle(PLATE)
    bootstrap(client)
    for _ in range(29):
        assert look_up(client).status_code == 200
    with ThreadPoolExecutor(6) as pool:
        statuses = sorted(r.status_code for r in pool.map(lambda _: look_up(client), range(6)))
    assert statuses == [200, 429, 429, 429, 429, 429]


def test_a2_without_cookies_the_address_is_one_guest_and_a_bootstrapped_guest_still_works(
    make_client, agent
):
    """Cookies disabled: direct calls keep working under the address's fallback allowance,
    shared by every cookieless client there, and a bootstrapped guest keeps its own."""
    first, second = make_client(), make_client()
    for _ in range(20):
        assert search(first).status_code == 200
    assert search(first).status_code == 429
    assert search(second).status_code == 429
    bootstrapped = make_client()
    bootstrap(bootstrapped)
    assert search(bootstrapped).status_code == 200


def test_a2_invalid_cookies_count_under_the_address(make_client, agent):
    for _ in range(20):
        assert search(make_client()).status_code == 200
    for forged in ("g1.AAAA.9999999999.bad", "not-a-token", "g1." + "a" * 300):
        client = make_client()
        client.cookies.set(GUEST_COOKIE, forged)
        assert search(client).status_code == 429


def test_a2_session_churn_cannot_pass_the_address_or_all_guest_caps(
    make_client, agent, small_limits
):
    """Every request from a brand-new guest session: the aggregate caps still stop it."""
    small_limits(
        guest_searches_per_hour=2,
        address_guest_model_requests_per_hour=6,
        all_guest_model_requests_per_hour=8,
    )

    def churned_search(address: str) -> int:
        guest = make_client()
        bootstrap(guest, address)
        return search(guest, address=address).status_code

    assert [churned_search(VENUE) for _ in range(7)] == [200] * 6 + [429]
    assert [churned_search(OTHER_VENUE) for _ in range(3)] == [200, 200, 429]


def test_a2_stored_counters_hold_no_address_cookie_or_text_and_expire(
    app, client, engine, agent, clock, limits
):
    bootstrap(client)
    cookie = client.cookies[GUEST_COOKIE]
    assert search(client, "a private wish").status_code == 200

    with Session(engine) as db:
        [row] = db.scalars(select(GuestQuotaEvent)).all()
    stored = json.dumps([row.purpose, row.guest_key, row.address_key])
    assert VENUE not in stored and cookie.split(".")[1] not in stored and "wish" not in stored
    salted = hashlib.sha256(f"{TEST_ADDRESS_HASH_SALT}{VENUE}".encode()).hexdigest()
    assert row.address_key == salted and row.guest_key != salted

    clock.advance(timedelta(hours=2))
    assert forget_all_expired(app.state.sessionmaker, clock) == 0  # still at the edge
    clock.advance(timedelta(seconds=1))
    assert forget_all_expired(app.state.sessionmaker, clock) == 1  # no reservation needed
    with Session(engine) as db:
        assert db.scalar(select(func.count()).select_from(GuestQuotaEvent)) == 0


def test_a2_signed_in_users_keep_their_own_limits(
    app, client, make_client, engine, agent, clock, limits
):
    """All guests out of model requests: a signed-in user still searches and looks up
    plates, counted by account only, while a guest is refused."""
    now = clock()
    for index in range(15):
        address = VENUE if index < 8 else OTHER_VENUE
        reserve_all(engine, fresh_guest(app, address), Purpose.search, 20, now, limits)
    assert search(make_client(), address="192.0.2.7").status_code == 429

    sign_up(client)
    assert search(client).status_code == 200
    with Session(engine) as db:
        assert db.scalar(select(func.count()).select_from(GuestQuotaEvent)) == 300
        assert db.scalar(select(func.count()).where(FindRequest.user_id.is_not(None))) == 1


# ---------- A1: thirty clean sessions through one proxy ----------


def guest_text(index: int, search_number: int) -> str:
    # Letters only, so the registry rules read no year, seat count or price in it.
    return f"family car ref {ascii_lowercase[index // 26]}{ascii_lowercase[index % 26]} " + (
        "first" if search_number == 0 else "second"
    )


def test_a1_thirty_sessions_one_address_no_429(app, make_client, agent, add_vehicle, engine):
    add_vehicle(PLATE)
    guests = [make_client() for _ in range(30)]

    def visit(index: int) -> tuple[list[int], str, float]:
        client = guests[index]
        started = time.perf_counter()
        statuses = [bootstrap(client).status_code]
        statuses.append(search(client, guest_text(index, 0)).status_code)
        statuses.append(look_up(client).status_code)
        statuses.append(search(client, guest_text(index, 1)).status_code)
        return statuses, client.cookies[GUEST_COOKIE], time.perf_counter() - started

    wave_started = time.perf_counter()
    with ThreadPoolExecutor(30) as pool:
        visits = list(pool.map(visit, range(30)))
    wave_seconds = time.perf_counter() - wave_started

    # D's private question and I's watch parse, through the same quota seam (their routes
    # are pending): one question per guest, a watch for half of them.
    limits = GuestLimits.from_settings(app.state.settings)
    for index, (_statuses, cookie, _elapsed) in enumerate(visits):
        keys = keys_of(app, VENUE, cookie)
        assert try_reserve(engine, keys, Purpose.question, app.state.clock(), limits)
        if index % 2 == 0:
            assert try_reserve(engine, keys, Purpose.watch, app.state.clock(), limits)

    assert all(statuses == [200, 200, 200, 200] for statuses, _cookie, _elapsed in visits)
    assert len({cookie for _statuses, cookie, _elapsed in visits}) == 30
    assert wave_seconds < 60
    texts = [request["text"] for request in agent.filter_requests]
    assert len(texts) == 60 and len(set(texts)) == 60  # no duplicate model submissions
    with Session(engine) as db:
        rows = db.execute(select(GuestQuotaEvent.guest_key, GuestQuotaEvent.purpose)).all()
        stored_texts = db.scalars(select(FindRequest.text)).all()
    per_guest = Counter(guest_key for guest_key, _purpose in rows)
    assert len(per_guest) == 30
    assert sorted(Counter(purpose for _key, purpose in rows).items()) == [
        ("plate", 30),
        ("question", 30),
        ("search", 60),
        ("watch", 15),
    ]
    assert sorted(stored_texts) == sorted(texts)  # each guest's searches stored as its own
    print(
        f"\nA1 wave: 30 guests, {wave_seconds:.2f} s, "
        f"guest p95 {percentile_95([e for *_x, e in visits]):.2f} s, "
        f"find model calls {len(texts)}, card calls {len(agent.card_requests)}, "
        f"guest model requests 105 of 180/address, lookups 30 of 600/address"
    )


# ---------- A3: a stalled model leaves browsing, plates and bids usable ----------


class StalledFilters:
    """The find filters call hangs until released, as a stalled provider would; card
    ranking answers at once."""

    def __init__(self, fake: FakeFindAgent) -> None:
        self.fake = fake
        self.release = threading.Event()
        self.started = 0
        self._lock = threading.Lock()

    def __call__(self, request: httpx.Request) -> httpx.Response:
        if request.url.path == FIND_FILTERS_PATH:
            with self._lock:
                self.started += 1
            self.release.wait(timeout=30)
        return self.fake(request)


def measure(calls: dict[str, Callable[[], httpx.Response]], rounds: int) -> dict[str, Any]:
    samples: dict[str, list[float]] = {name: [] for name in calls}
    statuses: dict[str, Counter] = {name: Counter() for name in calls}
    for _ in range(rounds):
        for name, call in calls.items():
            response, elapsed = timed(call)
            samples[name].append(elapsed)
            statuses[name][response.status_code] += 1
    return {
        name: {"p95_ms": round(percentile_95(values), 1), "statuses": dict(statuses[name])}
        for name, values in samples.items()
    }


def test_a3_model_stalled_bid_and_browse_within_budget(
    app, client, make_client, add_vehicle, engine
):
    """One app event loop, as in production: 30 searches hold every model slot, 30 more
    wait in line, and the rest are refused. Meanwhile bids (NF-14 p95 ≤ 500 ms), guest plate
    lookups (NF-15 p95 ≤ 300 ms) and browsing are timed; then again after recovery."""
    add_vehicle(PLATE)
    seller = make_client()
    sign_up(seller)
    listing_id = make_live(seller, PLATE, starting_price=50_000, reserve_price=None)["id"]
    tokens = []
    for name in ("Avi", "Bat"):
        sign_up(client, display_name=name)
        tokens.append(client.cookies[SESSION_COOKIE])
        client.cookies.clear()
    stall = StalledFilters(FakeFindAgent())
    original_agent = app.state.agent_client
    app.state.agent_client = AgentClient(
        "http://agent.test", 5, transport=httpx.MockTransport(stall)
    )
    minimum = {"amount": 50_000}
    placed = {"count": 0}
    turn = {"next": 0}

    def place_bid() -> httpx.Response:
        token = tokens[turn["next"] % 2]
        turn["next"] += 1
        response = client.post(
            f"/api/v1/listings/{listing_id}/bids",
            json={"amount": minimum["amount"]},
            headers={"Cookie": f"{SESSION_COOKIE}={token}"},
        )
        if response.status_code == 201:
            minimum["amount"] = response.json()["minimum_bid"]
            placed["count"] += 1
        return response

    lookups = {"n": 0}

    def guest_plate() -> httpx.Response:
        lookups["n"] += 1
        return look_up(client, address=f"10.2.{lookups['n'] // 25}.1")

    calls = {
        "bid": place_bid,
        "plate": guest_plate,
        "browse": lambda: client.get("/api/v1/listings"),
    }
    gate = app.state.model_gate
    try:
        with ThreadPoolExecutor(70) as pool:
            searches = [
                pool.submit(search, client, "family car", f"10.1.{index}.1") for index in range(65)
            ]
            deadline = time.monotonic() + 10
            while gate.load() != (30, 30) and time.monotonic() < deadline:
                time.sleep(0.02)
            assert gate.load() == (30, 30)
            line_full_at = time.monotonic()
            stalled = measure(calls, rounds=30)
            # Hold the stall past the wait deadline, so every waiting search times out.
            time.sleep(max(0.0, line_full_at + gate.wait_seconds + 0.5 - time.monotonic()))
            stall.release.set()
            outcomes = Counter(future.result().status_code for future in searches)
            retry_after = {
                future.result().headers.get("Retry-After")
                for future in searches
                if future.result().status_code == 503
            }
        recovered = measure(calls, rounds=30)
        after = search(client, "family car", "10.9.0.1")
    finally:
        stall.release.set()
        app.state.agent_client = original_agent

    assert stalled["bid"]["statuses"] == {201: 30} and stalled["bid"]["p95_ms"] <= 500
    assert stalled["plate"]["statuses"] == {200: 30} and stalled["plate"]["p95_ms"] <= 300
    assert stalled["browse"]["statuses"] == {200: 30}
    assert recovered["bid"]["statuses"] == {201: 30} and recovered["bid"]["p95_ms"] <= 500
    assert recovered["plate"]["statuses"] == {200: 30} and recovered["plate"]["p95_ms"] <= 300
    assert outcomes[200] == 30 and outcomes[503] == 35 and set(outcomes) == {200, 503}
    assert retry_after == {"10"}
    assert after.status_code == 200 and gate.load() == (0, 0)
    assert stall.started == 31  # every search that got a slot made one call, no retries
    with Session(engine) as db:
        assert db.scalar(select(func.count()).select_from(Bid)) == placed["count"] == 60
    print(f"\nA3 stalled: {stalled}\nA3 recovered: {recovered}\nA3 searches: {dict(outcomes)}")


# ---------- A4: settings, masked metrics and downstream calls ----------


def test_a4_quota_logs_are_masked_and_settings_reported(
    app, client, make_client, agent, add_vehicle, caplog
):
    caplog.set_level(logging.INFO, logger="listing")
    add_vehicle(PLATE)
    bootstrap(client)
    cookie = client.cookies[GUEST_COOKIE]
    for _ in range(20):
        assert search(client, "a very private wish").status_code == 200
    assert search(client).status_code == 429
    assert look_up(client).status_code == 200

    quota_records = [r for r in caplog.records if r.name == "listing.guest_quota"]
    accepted = [r for r in quota_records if r.getMessage() == "guest quota accepted"]
    refused = [r for r in quota_records if r.getMessage() == "guest quota refused"]
    assert Counter(r.purpose for r in accepted) == {"search": 20, "plate": 1}
    assert [(r.purpose, r.full, r.cookie) for r in refused] == [("search", ["guest"], True)]
    for record in caplog.records:
        flat = json.dumps({**record.__dict__, "msg": record.getMessage()}, default=str)
        assert VENUE not in flat and cookie not in flat and "private wish" not in flat
    settings = app.state.settings
    report = {
        "per_guest": [
            settings.guest_searches_per_hour,
            settings.guest_questions_per_hour,
            settings.guest_plate_lookups_per_hour,
        ],
        "per_address": [
            settings.address_guest_model_requests_per_hour,
            settings.address_plate_lookups_per_hour,
        ],
        "all_guests": settings.all_guest_model_requests_per_hour,
        "gate": [
            settings.model_concurrency,
            settings.model_queue_limit,
            settings.model_queue_wait_seconds,
        ],
        "find_model_calls": len(agent.filter_requests),
        "refused_reached_model": len(agent.filter_requests) - 20,
    }
    assert report["per_guest"] == [20, 10, 30] and report["per_address"] == [180, 600]
    assert report["all_guests"] == 300 and report["refused_reached_model"] == 0
    print(f"\nA4 report: {report}")
