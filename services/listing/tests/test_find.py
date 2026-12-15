"""Find me a car, the listing-service part: spec 015 FB-1 to FB-8, AC-6 to AC-9.

agent-service is mocked at the HTTP boundary (NF-34): `FakeFindAgent` plays the filters
call and the card ranking call. Postgres is real.
"""

from __future__ import annotations

import hashlib
import uuid
from collections import namedtuple
from collections.abc import Iterator
from dataclasses import replace
from datetime import UTC, date, datetime, timedelta

import httpx
import pytest
from catalog_evidence_testkit import copy_listing
from find_testkit import FakeFindAgent, live_car
from listing import find
from listing.agent_client import AgentClient
from listing.app import create_app
from listing.find import blend
from listing.find_why import ListingFacts, why_line
from listing.guest_quota import client_address
from listing.models import Badge, Dataset, FindRequest, Listing, Ownership
from listing.schemas import FindFilters
from listing_testkit import TEST_ADDRESS_HASH_SALT, close_now, sign_up
from sqlalchemy import select
from starlette.requests import Request
from tb_common.settings import SettingsError

ADDRESS = "203.0.113.9"
OTHER_ADDRESS = "198.51.100.7"

Candidate = namedtuple("Candidate", "id ends_at")


@pytest.fixture
def agent(app) -> Iterator[FakeFindAgent]:
    fake = FakeFindAgent()
    original = app.state.agent_client
    app.state.agent_client = AgentClient(
        "http://agent.test", 5, transport=httpx.MockTransport(fake)
    )
    yield fake
    app.state.agent_client = original


def find_cars(client, text: str = "family car, automatic", address: str = ADDRESS):
    return client.post(
        "/api/v1/listings/find", json={"text": text}, headers={"X-Forwarded-For": address}
    )


def stored_requests(db) -> list[FindRequest]:
    db.expire_all()
    return list(db.scalars(select(FindRequest).order_by(FindRequest.created_at)))


# ---------- candidates and the blend: AC-6 ----------


def test_ac6_candidates_are_live_listings_matching_the_filters(
    client, engine, add_vehicle, agent, no_listing_limit
):
    """AC-6 / FB-3: only live listings that pass the filters are sent for card ranking,
    best trust rank first."""
    sign_up(client)
    automatic = live_car(client, engine, add_vehicle, "1000001", badges={"car": "green"})
    manual = live_car(client, engine, add_vehicle, "1000002", gearbox="manual")
    better_automatic = live_car(
        client, engine, add_vehicle, "1000003", badges={"car": "green", "seller": "green"}
    )
    with engine.begin() as conn:
        conn.exec_driver_sql(
            "UPDATE listing.listings SET rank_key = 2 WHERE id = %(id)s", {"id": better_automatic}
        )
        conn.exec_driver_sql(
            "UPDATE listing.listings SET rank_key = 1 WHERE id = %(id)s", {"id": automatic}
        )
    closed = live_car(client, engine, add_vehicle, "1000004")
    close_now(client, engine, closed)
    agent.filters = {"gearbox": "automatic"}
    agent.query = "comfortable"

    resp = find_cars(client)

    assert resp.status_code == 200, resp.text
    [card_call] = agent.card_requests
    assert card_call["listing_ids"] == [better_automatic, automatic]
    assert card_call["query"] == "comfortable"
    assert card_call["mode"] == "fused"
    assert manual not in card_call["listing_ids"] and closed not in card_call["listing_ids"]


def test_spec036_ac2_ac5_list_and_find_share_hybrid_fuel_matches(
    client, engine, add_vehicle, agent, no_listing_limit
) -> None:
    """HD-2, HD-6, Q-12: match native and derived hybrids on both fuel routes."""
    sign_up(client)

    def car(plate: str, fuel: str, drive: str | None = None) -> str:
        return live_car(client, engine, add_vehicle, plate, fuel=fuel, drive_technology_he=drive)

    hybrid = car("1000001", "petrol", "היברידי רגיל")
    native = car("1000002", "hybrid_petrol")
    conventional = car("1000003", "petrol", "הנעה רגילה")
    unknown = car("1000004", "petrol", "ערך לא מוכר")
    electric = car("1000005", "electric", "רכב חשמלי")
    plug_in = car("1000006", "diesel", "PLUG IN")
    native_diesel = car("1000007", "hybrid_diesel")
    with engine.begin() as conn:
        conn.exec_driver_sql(
            "UPDATE listing.listings SET car = car #- '{specs,drive_technology}' WHERE id = %(id)s",
            {"id": hybrid},
        )
    detail = client.get(f"/api/v1/listings/{hybrid}").json()
    assert detail["car"]["specs"]["drive_technology"] == "hybrid"
    assert detail["car"]["fuel"] == "petrol"

    for fuel, expected in {
        "hybrid_petrol": {hybrid, native},
        "petrol": {hybrid, conventional, unknown},
        "electric": {electric},
        "hybrid_diesel": {plug_in, native_diesel},
        "diesel": {plug_in},
    }.items():
        listed = client.get("/api/v1/listings", params={"fuel": fuel})
        assert listed.status_code == 200, listed.text
        assert {item["id"] for item in listed.json()["items"]} == expected
        agent.filters = {"fuel": [fuel]}
        found = find_cars(client)
        assert found.status_code == 200, found.text
        assert {item["listing"]["id"] for item in found.json()["results"]} == expected

    with engine.connect() as conn:
        snapshot = conn.exec_driver_sql(
            "SELECT car FROM listing.listings WHERE id = %(id)s", {"id": hybrid}
        ).scalar_one()
    assert "drive_technology" not in snapshot["specs"]


@pytest.mark.parametrize(("language", "expected"), [("he", "היברידי"), ("en", "Hybrid")])
def test_spec036_ac6_find_why_names_drive(
    client, engine, add_vehicle, agent, language: str, expected: str
) -> None:
    """HD-6, Q-12: the result explains the match using the request language."""
    sign_up(client)
    live_car(client, engine, add_vehicle, "1000001", drive_technology_he="היברידי רגיל")
    agent.filters = {"fuel": ["hybrid_petrol"]}
    agent.language = language
    found = find_cars(client)
    assert found.status_code == 200, found.text
    [result] = found.json()["results"]
    assert result["why"] == expected


def test_spec038_ac1_ac2_owner_limit_on_find_and_list(
    client, engine, db, add_vehicle, agent, no_listing_limit
) -> None:
    """OC-1, OC-2, OC-4: both routes cap recorded hands and exclude unknown counts."""
    sign_up(client)
    owner_periods = {
        "1000001": ("leasing",),
        "1000002": ("private", "rental"),
        "1000003": ("leasing", "private", "rental"),
        "1000004": (),
        "1000005": (),
        "1000006": ("private",),
    }
    db.add_all(
        Ownership(plate=plate, start_month=f"2024-{month:02d}", owner_type=owner_type)
        for plate, owners in owner_periods.items()
        for month, owner_type in enumerate(owners, start=1)
    )
    db.commit()
    ids = {plate: live_car(client, engine, add_vehicle, plate) for plate in owner_periods}
    missing = db.get(Listing, uuid.UUID(ids["1000005"]))
    missing.car = {key: value for key, value in missing.car.items() if key != "owner_count"}
    db.commit()

    one_owner = {ids["1000001"], ids["1000006"]}
    for limit, expected in [(1, one_owner), (2, one_owner | {ids["1000002"]})]:
        agent.filters = {"max_owners": limit}
        found = find_cars(client)
        assert found.status_code == 200, found.text
        assert found.json()["filters"] == agent.filters
        assert {result["listing"]["id"] for result in found.json()["results"]} == expected

        listed = client.get("/api/v1/listings", params={"max_owners": limit})
        assert listed.status_code == 200, listed.text
        assert {item["id"] for item in listed.json()["items"]} == expected


def test_ac6_at_most_200_candidates(client, engine, add_vehicle, agent, monkeypatch):
    """AC-6 / FB-3: the candidate list is cut at MAX_CANDIDATES (200; 2 here)."""
    monkeypatch.setattr(find, "MAX_CANDIDATES", 2)
    sign_up(client)
    for plate in ("1000001", "1000002", "1000003"):
        live_car(client, engine, add_vehicle, plate)
    agent.query = "comfortable"

    assert find_cars(client).status_code == 200
    assert len(agent.card_requests[0]["listing_ids"]) == 2
    assert agent.card_requests[0]["top_k"] == 2


def test_ac6_blend_prefers_second_in_both_over_first_and_tenth():
    """AC-6 / FB-5: reciprocal rank fusion, constant 60. Second in both orders beats first
    in one and tenth in the other; a tie goes to the earlier end time; a listing without a
    card keeps only its trust-rank term."""
    start = datetime(2026, 12, 6, tzinfo=UTC)
    trust_order = [Candidate(uuid.uuid4(), start + timedelta(hours=i)) for i in range(10)]
    first_in_trust, second_in_both = trust_order[0], trust_order[1]
    first_in_cards = trust_order[9]
    middle = trust_order[2:9]
    card_order = [first_in_cards.id, second_in_both.id, *(c.id for c in middle[:7])]
    card_order.insert(9, first_in_trust.id)

    ranked = blend(trust_order, card_order)

    assert ranked[0] == second_in_both.id
    # Same score: first in trust and tenth in cards, or the other way round; the earlier
    # end time wins.
    assert ranked.index(first_in_trust.id) < ranked.index(first_in_cards.id)
    assert blend(trust_order, []) == [c.id for c in trust_order]


def test_ac6_empty_query_makes_no_card_call(client, engine, add_vehicle, agent):
    """AC-6 / FB-4: with `query` empty the order is the trust rank, and no card call."""
    sign_up(client)
    first = live_car(client, engine, add_vehicle, "1000001")
    agent.query = "  "

    body = find_cars(client).json()

    assert agent.card_requests == []
    assert body["ranking"] == "trust_only"
    assert [r["listing"]["id"] for r in body["results"]] == [first]


def test_fb4_no_candidates_returns_no_results_and_no_card_call(client, agent, db):
    """FB-4: nothing matches: no results, the filters and language, no card call."""
    agent.filters = {"max_price": 1000, "no_red": True}
    agent.query = "anything"
    agent.language = "he"

    resp = find_cars(client, "עד אלף שקל")

    assert resp.status_code == 200
    assert resp.json() == {
        "intent": "find",
        "filters": {"max_price": 1000, "no_red": True},
        "family": False,
        "sort": "relevance",
        "total_matches": 0,
        "language": "he",
        "ranking": "trust_only",
        "results": [],
        "more": [],
    }
    assert agent.card_requests == []
    [stored] = stored_requests(db)
    assert stored.status == "ok" and stored.result_ids == []


# ---------- spec 024 AC-8 (SL-3): the sell intent ----------


def test_024_ac8_a_sell_intent_searches_nothing_and_is_stored(
    client, engine, add_vehicle, agent, db
):
    sign_up(client)
    live_car(client, engine, add_vehicle, "1000001")
    agent.intent = "sell"
    agent.filters = {"make": "Audi"}
    agent.query = "my audi"

    resp = find_cars(client, "I want to sell my Audi")

    assert resp.status_code == 200, resp.text
    assert resp.json() == {
        "intent": "sell",
        "family": False,
        "sort": "relevance",
        "total_matches": 0,
        "filters": {},
        "language": "en",
        "ranking": "trust_only",
        "results": [],
        "more": [],
    }
    assert agent.card_requests == []
    [stored] = stored_requests(db)
    assert (stored.status, stored.filters, stored.result_ids) == ("ok", {}, [])
    assert stored.text == "I want to sell my Audi"


def test_024_ac8_a_find_intent_answers_as_before_with_intent(client, engine, add_vehicle, agent):
    sign_up(client)
    listing_id = live_car(client, engine, add_vehicle, "1000001")
    agent.intent = "find"
    agent.query = "family car"
    agent.card_order = [listing_id]

    body = find_cars(client).json()

    assert body["intent"] == "find"
    assert [result["listing"]["id"] for result in body["results"]] == [listing_id]
    assert len(agent.card_requests) == 1


def test_fb5_fb7_blended_top_five_with_browse_cards(
    client, engine, add_vehicle, agent, clock, db, no_listing_limit
):
    """FB-5, FB-7, FB-2: the top 5 by the blend, each with the browse card object; the
    request is stored with its filters, language, ranking and result ids in order."""
    sign_up(client)
    ids = [live_car(client, engine, add_vehicle, f"100000{i}") for i in range(1, 8)]
    agent.query = "quiet"
    agent.filters = {"fuel": ["petrol"]}
    agent.card_order = list(reversed(ids))

    resp = find_cars(client)

    assert resp.status_code == 200, resp.text
    body = resp.json()
    assert body["ranking"] == "blended"
    assert body["filters"] == {"fuel": ["petrol"]}
    result_ids = [r["listing"]["id"] for r in body["results"]]
    assert len(result_ids) == 5
    browse = {item["id"]: item for item in client.get("/api/v1/listings").json()["items"]}
    assert all(r["listing"] == browse[r["listing"]["id"]] for r in body["results"])
    [stored] = stored_requests(db)
    assert stored.result_ids == result_ids
    assert stored.filters == {"fuel": ["petrol"]}
    assert (stored.language, stored.ranking, stored.status) == ("en", "blended", "ok")
    assert stored.text == "family car, automatic"


# ---------- spec 058: every match after the first five ----------


def eight_cars_in_trust_order(client, engine, add_vehicle) -> list[str]:
    """Eight live cars whose trust rank follows the order they were made in."""
    sign_up(client)
    ids = [live_car(client, engine, add_vehicle, f"100000{i}") for i in range(1, 9)]
    with engine.begin() as conn:
        for rank_key, listing_id in zip(range(8, 0, -1), ids, strict=True):
            conn.exec_driver_sql(
                "UPDATE listing.listings SET rank_key = %(rank)s WHERE id = %(id)s",
                {"rank": rank_key, "id": listing_id},
            )
    return ids


def shown_ids(found: list[dict]) -> list[str]:
    return [result["listing"]["id"] for result in found]


def test_058_ac1_more_continues_the_blended_order_after_five(
    client, engine, add_vehicle, agent, clock, no_listing_limit
):
    """AC-1 / SA-1: the eighth by trust rank is first by card similarity, so the blend puts
    it fourth; `results` holds ranks 1 to 5, `more` ranks 6 to 8, each with its "why" line."""
    ids = eight_cars_in_trust_order(client, engine, add_vehicle)
    agent.query = "quiet"
    agent.filters = {"fuel": ["petrol"]}
    agent.card_order = [ids[7], *ids[:7]]

    body = find_cars(client).json()

    assert body["ranking"] == "blended"
    blended = [ids[0], ids[1], ids[2], ids[7], ids[3], ids[4], ids[5], ids[6]]
    assert shown_ids(body["results"]) == blended[:5]
    assert shown_ids(body["more"]) == blended[5:]
    assert all(result["why"] for result in body["results"] + body["more"])
    browse = {item["id"]: item for item in client.get("/api/v1/listings").json()["items"]}
    assert all(result["listing"] == browse[result["listing"]["id"]] for result in body["more"])


def test_058_ac1_more_follows_trust_order_when_card_ranking_fails(
    client, engine, add_vehicle, agent, no_listing_limit
):
    """AC-1 / SA-3: with card ranking failing, `results` and `more` are one trust order."""
    ids = eight_cars_in_trust_order(client, engine, add_vehicle)
    agent.query = "quiet"
    agent.cards_status = 503

    body = find_cars(client).json()

    assert body["ranking"] == "trust_only"
    assert shown_ids(body["results"]) == ids[:5]
    assert shown_ids(body["more"]) == ids[5:]


def test_058_ac2_fewer_than_five_matches_have_no_more(
    client, engine, add_vehicle, agent, no_listing_limit
):
    """AC-2 / SA-2: four matches are all in `results`; `more` is empty."""
    sign_up(client)
    for plate in ("1000001", "1000002", "1000003", "1000004"):
        live_car(client, engine, add_vehicle, plate)

    body = find_cars(client).json()

    assert len(body["results"]) == 4
    assert body["more"] == []


def test_058_ac3_stored_result_ids_are_the_five_results_only(
    client, engine, add_vehicle, agent, db, no_listing_limit
):
    """AC-3 / SA-4: `result_ids` keeps only the ids shown in `results`."""
    eight_cars_in_trust_order(client, engine, add_vehicle)

    body = find_cars(client).json()

    assert len(body["more"]) == 3
    [stored] = stored_requests(db)
    assert stored.result_ids == shown_ids(body["results"])


# ---------- failures: AC-7 ----------


def test_ac7_card_ranking_failure_falls_back_to_trust_rank(client, engine, add_vehicle, agent, db):
    """AC-7 / FB-8: card ranking failing returns 200, `trust_only`, in trust-rank order."""
    sign_up(client)
    lower = live_car(client, engine, add_vehicle, "1000001")
    higher = live_car(client, engine, add_vehicle, "1000002")
    with engine.begin() as conn:
        conn.exec_driver_sql(
            "UPDATE listing.listings SET rank_key = 9 WHERE id = %(id)s", {"id": higher}
        )
    agent.query = "comfortable"
    agent.cards_status = 503

    resp = find_cars(client)

    assert resp.status_code == 200, resp.text
    assert resp.json()["ranking"] == "trust_only"
    assert [r["listing"]["id"] for r in resp.json()["results"]] == [higher, lower]
    [stored] = stored_requests(db)
    assert (stored.status, stored.ranking) == ("ok", "trust_only")


@pytest.mark.parametrize("agent_status", [503, 502])
def test_ac7_filters_unavailable_is_503_and_stored_as_failed(client, agent, db, agent_status):
    """AC-7 / FB-8: agent-service `503 find_unavailable` and `502 find_model_invalid` both
    become `503 find_unavailable`; the request is stored as failed."""
    agent.filters_status = agent_status

    resp = find_cars(client)

    assert resp.status_code == 503
    assert resp.json()["code"] == "find_unavailable"
    assert int(resp.headers["Retry-After"]) > 0
    [stored] = stored_requests(db)
    assert stored.status == "failed"
    assert stored.filters is None and stored.result_ids is None


def test_fb8_a_reply_off_the_contract_is_503(client, agent):
    """FB-8: a `200` whose filters break F-1 is not passed on."""
    agent.filters = {"gearbox": "cvt"}
    resp = find_cars(client)
    assert resp.status_code == 503
    assert resp.json()["code"] == "find_unavailable"


def test_fb1_text_is_1_to_500_characters(client, agent):
    for text in ("", "   ", "x" * 501):
        resp = find_cars(client, text)
        assert resp.status_code == 422
        assert resp.json()["code"] == "validation_error"
    assert agent.filter_requests == []


# ---------- rate limit: AC-8 ----------


def test_ac8_the_21st_request_in_an_hour_from_one_guest_is_429(
    client, make_client, agent, clock, db
):
    """AC-8 / FB-1, 056 Demo A: 20 requests an hour per guest; the 21st is 429 with
    Retry-After. Without a guest cookie the address is the guest, and a client-set left-most
    X-Forwarded-For entry does not escape it. A bootstrapped guest on the same address has
    its own 20, then its own 429."""
    for _ in range(20):
        assert find_cars(client).status_code == 200
    clock.advance(timedelta(minutes=10))

    spoofed = find_cars(client, address=f"10.0.0.1, {ADDRESS}")

    assert spoofed.status_code == 429
    assert spoofed.json()["code"] == "rate_limited"
    assert 0 < int(spoofed.headers["Retry-After"]) <= 50 * 60
    assert find_cars(client, address=OTHER_ADDRESS).status_code == 200
    neighbour = make_client()
    assert neighbour.get(
        "/api/v1/sessions/current", headers={"X-Forwarded-For": ADDRESS}
    ).json() == {"user": None}
    for _ in range(20):
        assert find_cars(neighbour).status_code == 200
    assert find_cars(neighbour).status_code == 429
    clock.advance(timedelta(minutes=51))
    assert find_cars(client).status_code == 200
    assert len(agent.filter_requests) == 42


def test_ac8_a_signed_in_user_is_counted_by_user(client, make_client, agent, db):
    """AC-8 / FB-1: a signed-in user is counted by user, not by address, and the stored
    row carries the user, not an address hash."""
    anonymous = make_client()
    for _ in range(20):
        assert find_cars(anonymous).status_code == 200
    assert find_cars(anonymous).status_code == 429

    user = sign_up(client)
    for _ in range(20):
        assert find_cars(client).status_code == 200
    assert find_cars(client, address=OTHER_ADDRESS).status_code == 429

    rows = stored_requests(db)
    by_user = [row for row in rows if row.user_id is not None]
    assert len(by_user) == 20  # a refused request is not stored, so it never counts
    assert all(str(row.user_id) == user["id"] and row.address_hash is None for row in by_user)


def test_ac8_the_stored_hash_is_not_the_address(client, agent, db):
    """AC-8 / FB-1: only SHA-256 of the salted address is stored."""
    assert find_cars(client).status_code == 200
    [stored] = stored_requests(db)
    expected = hashlib.sha256(f"{TEST_ADDRESS_HASH_SALT}{ADDRESS}".encode()).hexdigest()
    assert stored.address_hash == expected
    assert ADDRESS not in stored.address_hash and stored.user_id is None


def test_fb1_api_refuses_to_start_without_address_hash_salt(settings):
    """FB-1: without the salt a visitor's address could not be stored safely."""
    with pytest.raises(SettingsError, match="ADDRESS_HASH_SALT"):
        create_app(replace(settings, address_hash_salt=None), configure_logs=False)


@pytest.mark.nodb
def test_fb1_client_address_is_the_entry_the_proxy_appended():
    """FB-1: the right-most X-Forwarded-For entry; the peer address without the header."""

    def request(headers: list[tuple[bytes, bytes]]) -> Request:
        return Request({"type": "http", "headers": headers, "client": ("127.0.0.1", 5000)})

    assert client_address(request([(b"x-forwarded-for", b"1.2.3.4, 5.6.7.8")])) == "5.6.7.8"
    assert client_address(request([(b"x-forwarded-for", b"5.6.7.8")])) == "5.6.7.8"
    assert client_address(request([])) == "127.0.0.1"


# ---------- the "why" line: AC-9 ----------


def badge(name: str, colour: str, rule_id: str) -> Badge:
    return Badge(
        badge=name,
        colour=colour,
        reasons=[
            {
                "rule_id": rule_id,
                "level": "colour",
                "params": {"from": "2025-01-01", "to": "2026-11-09"},
            }
        ],
    )


CAR = {
    "year": 2019,
    "fuel": "petrol",
    "make_he": "טויוטה יפן",
    "make_en": "Toyota",
    "specs": {"gearbox": "automatic", "body_type_he": "סדאן"},
}
BADGES = [
    badge("seller", "yellow", "seller.licence_incomplete"),
    badge("car", "green", "car.clean"),
]
FACTS = ListingFacts(car=CAR, price=72_000, seats=5, badges=BADGES)


@pytest.mark.nodb
def test_ac9_why_names_the_matched_filter_facts_in_f1_order():
    """AC-9 / FB-6: one fact per filter that was set, in F-1's order, in the request's
    language; prices formatted by Babel."""
    filters = FindFilters(
        gearbox="automatic", max_price=80_000, min_year=2018, green=["car"], fuel=["petrol"]
    )
    assert why_line("en", filters, FACTS) == ("₪72,000 · 2019 · Petrol · Automatic · Car: green")
    assert why_line("he", filters, FACTS) == "72,000 ₪ · 2019 · בנזין · אוטומטית · הרכב: ירוק"


@pytest.mark.nodb
def test_ac9_why_covers_every_filter():
    filters = FindFilters(
        body_type=["sedan"], min_seats=5, make="toyota", no_red=True, green=["car"]
    )
    assert why_line("en", filters, FACTS) == (
        "Sedan · 5 seats · Toyota · no red checks · Car: green"
    )
    assert why_line("he", filters, FACTS) == (
        "סדאן · 5 מושבים · טויוטה יפן · בלי בדיקה אדומה · הרכב: ירוק"
    )


@pytest.mark.nodb
@pytest.mark.parametrize(
    ("language", "owner_count", "expected"),
    [
        ("en", 1, "5 seats · 1 owner · Toyota"),
        ("en", 2, "5 seats · 2 owners · Toyota"),
        ("he", 1, "5 מושבים · יד ראשונה · טויוטה יפן"),
        ("he", 2, "5 מושבים · יד 2 · טויוטה יפן"),
    ],
)
def test_spec038_ac4_why_names_actual_owners_in_filter_order(
    language: str, owner_count: int, expected: str
) -> None:
    """OC-5 / Q-14: the localized fact follows seats and precedes make."""
    filters = FindFilters(min_seats=5, max_owners=3, make="Toyota")
    facts = replace(FACTS, car={**CAR, "owner_count": owner_count})

    assert why_line(language, filters, facts) == expected


@pytest.mark.nodb
def test_ac9_without_filters_the_best_badge_reason():
    """AC-9 / FB-6: no filter, or fewer than two facts: the first green badge's first
    reason, from the badge catalogue."""
    assert (
        why_line("en", FindFilters(), FACTS) == "No claims were found for 2025-01-01 to 2026-11-09"
    )
    assert why_line("en", FindFilters(min_year=2018), FACTS) == (
        "2019 · No claims were found for 2025-01-01 to 2026-11-09"
    )
    no_green = ListingFacts(car=CAR, price=72_000, seats=5, badges=BADGES[:1])
    assert why_line("en", FindFilters(), no_green) == ""


def test_ac9_why_is_in_the_request_language(client, engine, add_vehicle, agent):
    """AC-9 / FB-6, FC-4: the line follows the request's language, with no model call
    beyond the filters call."""
    sign_up(client)
    live_car(client, engine, add_vehicle, "1000001", badges={"car": "green"})
    agent.filters = {"gearbox": "automatic", "min_year": 2018}
    agent.language = "he"

    body = find_cars(client, "אוטומט משנת 2018").json()

    assert body["language"] == "he"
    assert [r["why"] for r in body["results"]] == ["2019 · אוטומטית"]
    assert len(agent.filter_requests) == 1 and agent.card_requests == []


@pytest.fixture
def fresh_catalog(db, no_listing_limit) -> None:
    db.add(Dataset(name="model_specs", resource_id="made-up", data_date=date.today()))
    db.commit()


def test_p1_sports_evidence_survives_fallback(
    client, engine, add_vehicle, agent, fresh_catalog, db
):
    """Q-11.a, DJ-5: equal badges, model, year and colour. Manual, then power."""
    sign_up(client)

    def roadster(plate: str, gearbox: str, power: int, price: int) -> str:
        return live_car(
            client,
            engine,
            add_vehicle,
            plate,
            make_en="Mazda",
            commercial_name="MX 5",
            trim="S",
            gearbox=gearbox,
            horsepower=power,
            price=price,
        )

    auto = roadster("8650001", "automatic", 225, 30000)
    manual = roadster("8650002", "manual", 145, 50000)
    best = roadster("8650003", "manual", 180, 80000)
    live_car(
        client, engine, add_vehicle, "8650004", make_en="Audi", commercial_name="Q3", trim="S LINE"
    )
    agent.query = "fun"
    agent.cards_status = 503
    for price, colour in [(100000, "לבן"), (20000, "לבן"), (20000, "שחור")]:
        row = db.get(Listing, uuid.UUID(best))
        row.car = {**row.car, "colour_he": colour}
        row.starting_price = price
        db.commit()
        body = find_cars(client, "fun sports car").json()
        assert body["ranking"] == "trust_only"
        assert [card["listing"]["id"] for card in body["results"]] == [best, manual, auto]
    assert len(agent.card_requests) == 3


def test_p2_cheapest_family_across_inventory(
    client, engine, add_vehicle, agent, fresh_catalog, db, clock, monkeypatch
):
    """Q-11, Q-12, Q-14, C-16: strict order before either display limit."""
    sign_up(client)
    monkeypatch.setattr(find, "CANDIDATE_BATCH_SIZE", 100)
    cheap = live_car(client, engine, add_vehicle, "8650011", price=75000)
    next_car = live_car(client, engine, add_vehicle, "8650012", price=79500)
    template = live_car(client, engine, add_vehicle, "8650013", price=80500)
    stale = live_car(client, engine, add_vehicle, "8650014", price=10000)
    live_car(client, engine, add_vehicle, "8650015", price=10000, gearbox="manual")
    live_car(client, engine, add_vehicle, "8650016", price=81000)
    live_car(client, engine, add_vehicle, "8650017", price=9000, merkav="קבריולט")
    db.get(Listing, uuid.UUID(stale)).ends_at = clock() - timedelta(seconds=1)
    row = db.get(Listing, uuid.UUID(template))
    row.rank_key = 110000000
    db.commit()
    for _ in range(201):
        copy_listing(engine, template, row.car, row.car_year)
    agent.language = "he"
    agent.unsupported = [{"topic": "family", "required": True}]
    agent.filters = {"max_price": 80500, "gearbox": "automatic"}
    agent.query = "family"

    def ordered() -> list[str]:
        body = find_cars(client, "רכב המשפחה הזול ביותר, אוטומטי עד 80500").json()
        assert body["family"] and body["sort"] == "price_asc" and body["total_matches"] == 204
        assert body["notices"] and len(body["results"]) == 5
        assert {"sort", "family"} <= {item["key"] for item in body["criteria"]}
        ids = [item["listing"]["id"] for item in body["results"] + body["more"]]
        assert len(ids) == len(set(ids)) == 200
        return ids

    first = ordered()
    assert first[:2] == [cheap, next_car]
    assert ordered() == first
    db.get(Listing, uuid.UUID(cheap)).current_price = 80000
    db.commit()
    assert ordered()[:2] == [next_car, cheap]
    assert agent.card_requests == []


def test_q1_family_requires_positive_evidence(
    client, engine, add_vehicle, agent, fresh_catalog, db
):
    """Q-12, DJ-5: five seats alone do not establish a family body."""
    sign_up(client)
    mini = live_car(client, engine, add_vehicle, "8650021", price=20000, merkav="הצ'בק")
    unknown = live_car(client, engine, add_vehicle, "8650022", price=30000, merkav=None)
    sedan = live_car(client, engine, add_vehicle, "8650023", price=75000)
    agent.unsupported = [{"topic": "family", "required": True}]
    body = find_cars(client, "cheapest family car").json()
    assert body["family"] and body["total_matches"] == 1
    assert body["results"][0]["listing"]["id"] == sedan
    db.get(Listing, uuid.UUID(sedan)).current_price = 85000
    db.commit()
    agent.filters = {"max_price": 80000}
    empty = find_cars(client, "family car up to 80000").json()
    assert empty["filters"] == {"min_seats": 5, "max_price": 80000}
    assert empty["family"] and empty["total_matches"] == 0
    assert empty["results"] == empty["more"] == []
    agent.filters["min_seats"] = 5
    agent.unsupported = []
    seats = find_cars(client, "cheapest five seats up to 80000").json()
    assert not seats["family"] and seats["total_matches"] == 2
    assert [item["listing"]["id"] for item in seats["results"]] == [mini, unknown]
