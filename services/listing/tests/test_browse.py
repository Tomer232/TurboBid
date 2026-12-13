"""Browsing and visibility: L-9, L-10, L-V, L-R, U-6 (AC-17 to AC-19, AC-25)."""

from __future__ import annotations

import json
import re
from collections.abc import Callable, Iterator
from datetime import UTC, datetime
from typing import Any

import pytest
from listing.schemas import ListingDetailOut, SellerListingDetailOut
from listing_testkit import close_now, create_listing, make_live, sign_up, transition
from sqlalchemy import text


def _ids(resp):
    assert resp.status_code == 200, resp.text
    return [item["id"] for item in resp.json()["items"]]


def test_ac17_public_list_live_only_ordered(
    client, make_client, add_vehicle, engine, no_listing_limit
):
    """AC-17: only live listings, highest rank_key first then soonest ends_at; no drafts."""
    for plate in ("1111111", "2222222", "3333333", "4444444", "5555555"):
        add_vehicle(plate)
    sign_up(client)
    long_low = make_live(client, "1111111", duration="7d")
    short_low = make_live(client, "2222222", duration="10m")
    mid_high = make_live(client, "3333333", duration="1h")
    draft = create_listing(client, "4444444")
    checking = create_listing(client, "5555555")
    client.post(f"/api/v1/listings/{checking['id']}/submit")
    with engine.begin() as conn:
        conn.execute(
            text("UPDATE listing.listings SET rank_key = 5 WHERE id = :id"), {"id": mid_high["id"]}
        )
    anon = make_client()
    ranked = _ids(anon.get("/api/v1/listings"))
    assert ranked == [mid_high["id"], short_low["id"], long_low["id"]]
    assert draft["id"] not in ranked and checking["id"] not in ranked
    ending = _ids(anon.get("/api/v1/listings", params={"sort": "ending"}))
    assert ending == [short_low["id"], mid_high["id"], long_low["id"]]
    page = anon.get("/api/v1/listings").json()
    assert page["total"] == 3
    assert page["page"] == 1


def test_l9a_closed_listings_most_recent_first(client, add_vehicle, engine):
    """L-9.a: status=closed returns closed listings, most recently closed first."""
    for plate in ("1111111", "2222222", "3333333"):
        add_vehicle(plate)
    sign_up(client)
    a = make_live(client, "1111111")
    b = make_live(client, "2222222")
    make_live(client, "3333333")
    close_now(client, engine, a["id"])
    close_now(client, engine, b["id"])
    assert _ids(client.get("/api/v1/listings", params={"status": "closed"})) == [b["id"], a["id"]]
    bad = client.get("/api/v1/listings", params={"status": "draft"})
    assert bad.status_code == 422
    assert bad.json()["code"] == "validation_error"


def test_l9a_pagination(client, add_vehicle):
    """L-9.a: the list is paginated."""
    for i in range(5):
        add_vehicle(f"100000{i}")
        sign_up(client)
        make_live(client, f"100000{i}")
    first = client.get("/api/v1/listings", params={"page_size": 2}).json()
    second = client.get("/api/v1/listings", params={"page_size": 2, "page": 2}).json()
    third = client.get("/api/v1/listings", params={"page_size": 2, "page": 3}).json()
    assert first["total"] == 5
    assert [len(p["items"]) for p in (first, second, third)] == [2, 2, 1]
    all_ids = [i["id"] for p in (first, second, third) for i in p["items"]]
    assert len(set(all_ids)) == 5
    assert client.get("/api/v1/listings", params={"page_size": 101}).status_code == 422


def test_ac25_filters(client, add_vehicle):
    """AC-25: make matches the Hebrew and English name in any case; year and price bounds.

    Spec 014 (I-8.a, AC-20): the English name `make` matches is now the make (make_en), no
    longer the commercial model name; `model` still matches the commercial name."""
    add_vehicle("1111111", make_he="טויוטה יפן", commercial_name="COROLLA", year=2015)
    add_vehicle(
        "2222222",
        make_he="יונדאי קוריאה",
        make_en="Hyundai",
        model_he="I30",
        commercial_name="i30",
        year=2020,
    )
    add_vehicle("3333333", make_he="טויוטה טורקיה", commercial_name="C-HR", year=2022)
    sign_up(client)
    toyota_old = make_live(client, "1111111", starting_price=40000, reserve_price=None)
    hyundai = make_live(client, "2222222", starting_price=70000, reserve_price=None)
    toyota_new = make_live(client, "3333333", starting_price=120000, reserve_price=None)

    def ids(**params):
        return set(_ids(client.get("/api/v1/listings", params=params)))

    assert ids(make="טויוטה") == {toyota_old["id"], toyota_new["id"]}
    assert ids(make="toyota") == {toyota_old["id"], toyota_new["id"]}
    assert ids(make="HyUnDaI") == {hyundai["id"]}
    assert ids(make="corolla") == set()  # AC-20: a model name no longer matches on make
    assert ids(model="CoRoLlA") == {toyota_old["id"]}
    assert ids(make="%") == set()  # LIKE wildcards are matched literally
    assert ids(model="i30") == {hyundai["id"]}
    assert ids(year_min=2016) == {hyundai["id"], toyota_new["id"]}
    assert ids(year_max=2020) == {toyota_old["id"], hyundai["id"]}
    assert ids(year_min=2016, year_max=2021) == {hyundai["id"]}
    assert ids(max_price=70000) == {toyota_old["id"], hyundai["id"]}
    assert ids(max_price=39999) == set()
    assert ids(make="טויוטה", max_price=100000) == {toyota_old["id"]}


def test_ac18_others_draft_is_404_seller_gets_200(client, make_client, add_vehicle):
    """AC-18 / L-V: someone else's draft is 404 listing_not_found; the seller gets 200."""
    add_vehicle()
    sign_up(client)
    draft = create_listing(client)
    other = make_client()
    sign_up(other)
    for viewer in (other, make_client()):
        resp = viewer.get(f"/api/v1/listings/{draft['id']}")
        assert resp.status_code == 404
        assert resp.json()["code"] == "listing_not_found"
    assert client.get(f"/api/v1/listings/{draft['id']}").status_code == 200
    client.post(f"/api/v1/listings/{draft['id']}/submit")
    assert other.get(f"/api/v1/listings/{draft['id']}").status_code == 404  # checking
    transition(client, draft["id"], "live")
    assert other.get(f"/api/v1/listings/{draft['id']}").status_code == 200  # live is public


AC19_RESERVE = 65000
AC19_EMAIL = "seller-ac19@example.com"
# Named outright so the check holds even if the two schemas stop differing (062G).
SELLER_ONLY_KEYS = {"reserve_price", "status_reason"} | (
    set(SellerListingDetailOut.model_fields) - set(ListingDetailOut.model_fields)
)
# The reserve written as an amount. Hex ids and timestamps never match: there the digits
# always sit next to another letter or digit.
RESERVE_IN_TEXT = re.compile(r"(?<![0-9A-Za-z])65[,.]?000(?![0-9A-Za-z])")

Views = dict[str, tuple[int, Any]]


def json_entries(
    body: Any, path: str = "$", key: str | None = None
) -> Iterator[tuple[str, str | None, Any]]:
    """Every (path, key, value) in a JSON body; key is None for list items."""
    yield path, key, body
    if isinstance(body, dict):
        for name, value in body.items():
            yield from json_entries(value, f"{path}.{name}", name)
    elif isinstance(body, list):
        for index, item in enumerate(body):
            yield from json_entries(item, f"{path}[{index}]")


def is_reserve_amount(value: Any) -> bool:
    if isinstance(value, bool):
        return False
    if isinstance(value, int | float):
        return value == AC19_RESERVE
    return isinstance(value, str) and RESERVE_IN_TEXT.search(value) is not None


def private_leaks(body: Any, public: bool) -> list[str]:
    """Where a body exposes an email and, if public, the reserve or a seller-only field.
    Comparing values, not raw text, lets ids and timestamps holding 65000 pass (062G)."""
    found = []
    for path, key, value in json_entries(body):
        if key is not None and "email" in key.lower():
            found.append(f"{path}: email field")
        if isinstance(value, str) and AC19_EMAIL in value.lower():
            found.append(f"{path}: seller email")
        if public and key in SELLER_ONLY_KEYS:
            found.append(f"{path}: seller-only field")
        if public and is_reserve_amount(value):
            found.append(f"{path}: reserve amount")
    return found


def ac19_views(client, make_client, add_vehicle) -> tuple[str, Views]:
    """One live listing with a reserve, and the status and body of its public detail and
    list and of the seller's detail and own list."""
    add_vehicle()
    sign_up(client, email=AC19_EMAIL)
    listing_id = make_live(client, reserve_price=AC19_RESERVE)["id"]
    anon = make_client()
    responses = {
        "public": anon.get(f"/api/v1/listings/{listing_id}"),
        "listed": anon.get("/api/v1/listings"),
        "own": client.get(f"/api/v1/listings/{listing_id}"),
        "mine": client.get("/api/v1/users/me/listings"),
    }
    return listing_id, {name: (r.status_code, r.json()) for name, r in responses.items()}


def card_of(page: Any, listing_id: str) -> dict[str, Any]:
    cards = [item for item in page["items"] if item["id"] == listing_id]
    assert len(cards) == 1, f"listing {listing_id} not once in {page}"
    return cards[0]


def assert_reserve_only_for_seller(listing_id: str, views: Views) -> None:
    for name, (status, _body) in views.items():
        assert status == 200, f"{name}: HTTP {status}"
    public, own = views["public"][1], views["own"][1]
    assert public["id"] == own["id"] == listing_id
    public_card = card_of(views["listed"][1], listing_id)
    own_card = card_of(views["mine"][1], listing_id)
    for name in ("public", "listed"):
        assert private_leaks(views[name][1], public=True) == [], name
    for name in ("own", "mine"):
        assert private_leaks(views[name][1], public=False) == [], name
    seller_ref = {"id": own["seller"]["id"], "display_name": "Seller"}
    for card in (public, public_card):
        assert card["has_reserve"] is True
        assert card["seller"] == seller_ref
    for card in (own, own_card):
        assert card["has_reserve"] is True
        assert card["reserve_price"] == AC19_RESERVE
        assert "status_reason" in card


def test_ac19_reserve_only_for_seller_and_no_email(client, make_client, add_vehicle):
    """AC-19 / L-R / U-6.a: public sees has_reserve only; seller sees reserve_price; no email."""
    assert_reserve_only_for_seller(*ac19_views(client, make_client, add_vehicle))


@pytest.mark.parametrize(
    ("colliding_id", "microsecond"),
    [
        ("65000c3a-1f2e-4b5d-8a9b-0c1d2e3f4a5b", 650000),
        ("0d1e2f3a-4b5c-4d6e-8f70-a65000b1c2d3", 65000),
        ("0d1e2f3a-4b5c-4d6e-8f70-123456765000", 650001),
    ],
)
def test_ac19_ids_and_times_holding_the_reserve_digits_are_not_leaks(
    colliding_id, microsecond, client, make_client, add_vehicle, clock
):
    """062G: a generated id or timestamp that contains 65000 is not a reserve leak."""
    clock.set(datetime(2026, 12, 13, 10, 0, 0, microsecond, tzinfo=UTC))
    listing_id, views = ac19_views(client, make_client, add_vehicle)
    views = {
        name: (status, json.loads(json.dumps(body).replace(listing_id, colliding_id)))
        for name, (status, body) in views.items()
    }
    assert "65000" in json.dumps(views["public"])
    assert_reserve_only_for_seller(colliding_id, views)


def first_card(views: Views, name: str) -> dict[str, Any]:
    return views[name][1]["items"][0]


LEAKS: dict[str, Callable[[Views], None]] = {
    "public_reserve_field": lambda v: v["public"][1].update(reserve_price=AC19_RESERVE),
    "public_status_reason": lambda v: v["public"][1].update(status_reason=None),
    "public_reserve_in_text": lambda v: v["public"][1]["description"].update(en="min 65,000"),
    "public_email_as_name": lambda v: v["public"][1]["seller"].update(display_name=AC19_EMAIL),
    "list_status_reason": lambda v: first_card(v, "listed").update(status_reason=None),
    "list_reserve_float": lambda v: first_card(v, "listed").update(floor=65000.0),
    "list_email_field": lambda v: first_card(v, "listed")["seller"].update(email="a@b.c"),
    "list_wrong_seller": lambda v: first_card(v, "listed")["seller"].update(display_name="X"),
    "list_empty": lambda v: v.update(listed=(200, {"items": [], "total": 0})),
    "list_error": lambda v: v.update(listed=(500, {"code": "internal_error"})),
    "own_list_empty": lambda v: v.update(mine=(200, {"items": [], "total": 0})),
    "own_seller_email": lambda v: v["own"][1].update(contact=AC19_EMAIL.upper()),
}


@pytest.mark.parametrize("leak", sorted(LEAKS))
def test_ac19_detects_each_leak(leak, client, make_client, add_vehicle):
    """062G: a leak in any one of the four responses, or a missing listing, fails AC-19."""
    listing_id, views = ac19_views(client, make_client, add_vehicle)
    assert_reserve_only_for_seller(listing_id, views)
    LEAKS[leak](views)
    with pytest.raises(AssertionError):
        assert_reserve_only_for_seller(listing_id, views)


def test_my_listings_all_statuses(client, make_client, add_vehicle):
    """GET /users/me/listings returns my listings in every status, not other people's."""
    for plate in ("1111111", "2222222", "3333333"):
        add_vehicle(plate)
    sign_up(client)
    draft = create_listing(client, "1111111")
    live = make_live(client, "2222222")
    other = make_client()
    sign_up(other)
    create_listing(other, "3333333")
    items = client.get("/api/v1/users/me/listings").json()["items"]
    assert {i["id"] for i in items} == {draft["id"], live["id"]}
    assert all("reserve_price" in i for i in items)
