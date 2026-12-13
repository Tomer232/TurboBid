"""056 Demo B, the return to a protected action (AUTH-2, AUTH-3, B3 upstream contract,
ADR 015): kept once per browser for ten minutes, redeemed once after signing in by email
or Google, never sent on the user's behalf and never pointing off the site."""

from __future__ import annotations

import logging
import uuid
from datetime import timedelta

import pytest
from google_testkit import ORIGIN, sign_in_with_google
from listing.handoff import HANDOFF_COOKIE
from listing.models import Bid, Listing, Question, ReturnIntent, User
from listing_testkit import sign_up
from sqlalchemy import func, select

LISTING_ID = str(uuid.uuid4())
INTENTS = {
    "sell": {"action": "sell", "locale": "en", "text": "I want to sell my car 12-345-67"},
    "bid": {"action": "bid", "locale": "en", "listing_id": LISTING_ID, "amount": 85_500},
    "publish_question": {
        "action": "publish_question",
        "locale": "he",
        "listing_id": LISTING_ID,
        "text": "האם הוחלף מצמד?",
    },
    "contact_seller": {
        "action": "contact_seller",
        "locale": "en",
        "listing_id": LISTING_ID,
        "text": "Can I see the car on Friday?",
    },
}
DESTINATIONS = {
    "sell": "/",
    "bid": f"/listings/{LISTING_ID}",
    "publish_question": f"/listings/{LISTING_ID}",
    "contact_seller": f"/listings/{LISTING_ID}",
}


def keep(client, intent):
    return client.post("/api/v1/sessions/return-intents", json=intent, headers=ORIGIN)


def redeem(client, handle: str):
    return client.post(
        "/api/v1/sessions/return-intents/redeem", json={"handle": handle}, headers=ORIGIN
    )


def _assert_expired(resp) -> None:
    assert resp.status_code == 410, resp.text
    assert resp.json()["code"] == "return_expired"


def _domain_counts(db) -> tuple[int, int, int]:
    db.expire_all()
    return tuple(
        db.scalar(select(func.count()).select_from(table)) for table in (Listing, Bid, Question)
    )


@pytest.mark.parametrize("action", sorted(INTENTS))
def test_b3_each_action_comes_back_once_after_email_sign_in(client, db, action):
    created = keep(client, INTENTS[action])
    assert created.status_code == 201, created.text
    handle = created.json()["handle"]
    sign_up(client, locale="he")
    resp = redeem(client, handle)
    assert resp.status_code == 200, resp.text
    body = resp.json()
    expected = {"listing_id": None, "amount": None, "text": None} | INTENTS[action]
    assert body == expected | {"destination": DESTINATIONS[action]}
    _assert_expired(redeem(client, handle))  # exactly one resumed action
    assert _domain_counts(db) == (0, 0, 0)  # nothing was sold, bid, asked or sent


def test_b3_the_same_return_works_after_google_sign_in(client, google, db):
    handle = keep(client, INTENTS["bid"]).json()["handle"]
    assert sign_in_with_google(client, google, locale="en").status_code == 200
    body = redeem(client, handle).json()
    assert body["amount"] == 85_500
    assert body["locale"] == "en"
    assert _domain_counts(db) == (0, 0, 0)


def test_b3_signing_in_never_changes_the_account_language(client, make_client, db):
    """The protected return names its own language; the account keeps its own (I-2.a)."""
    sign_up(client, email="lang@example.com", password="right-password", locale="he")
    client.delete("/api/v1/sessions/current")
    handle = keep(client, INTENTS["bid"]).json()["handle"]  # started in English
    client.post(
        "/api/v1/sessions", json={"email": "lang@example.com", "password": "right-password"}
    )
    assert redeem(client, handle).json()["locale"] == "en"
    db.expire_all()
    assert db.scalar(select(User.locale)) == "he"


def test_b3_another_browser_cannot_redeem(make_client):
    initiating, other = make_client(), make_client()
    handle = keep(initiating, INTENTS["publish_question"]).json()["handle"]
    sign_up(other)
    _assert_expired(redeem(other, handle))
    sign_up(initiating)
    assert redeem(initiating, handle).status_code == 200  # still there for its own browser


def test_b3_expires_after_ten_minutes(client, clock):
    handle = keep(client, INTENTS["sell"]).json()["handle"]
    sign_up(client)
    clock.advance(timedelta(minutes=10, seconds=1))
    _assert_expired(redeem(client, handle))


def test_b3_sign_out_discards_a_waiting_return(client):
    handle = keep(client, INTENTS["contact_seller"]).json()["handle"]
    sign_up(client, email="out@example.com", password="right-password")
    client.delete("/api/v1/sessions/current")
    client.post("/api/v1/sessions", json={"email": "out@example.com", "password": "right-password"})
    _assert_expired(redeem(client, handle))


def test_b3_a_newer_choice_replaces_the_older_one(client):
    older = keep(client, INTENTS["bid"]).json()["handle"]
    newer = keep(client, INTENTS["sell"]).json()["handle"]
    sign_up(client)
    _assert_expired(redeem(client, older))
    assert redeem(client, newer).json()["action"] == "sell"


def test_b3_only_a_guest_keeps_one_and_only_a_signed_in_user_redeems(client):
    handle = keep(client, INTENTS["sell"]).json()["handle"]
    resp = redeem(client, handle)
    assert resp.status_code == 401
    assert resp.json()["code"] == "not_authenticated"
    sign_up(client)
    resp = keep(client, INTENTS["sell"])
    assert resp.status_code == 409
    assert resp.json()["code"] == "already_signed_in"
    assert redeem(client, handle).status_code == 200  # the 401 did not spend it


@pytest.mark.parametrize(
    "body",
    [
        INTENTS["bid"] | {"destination": "https://evil.example.com"},
        INTENTS["bid"] | {"next": "//evil.example.com"},
        {**INTENTS["bid"], "listing_id": "../../admin"},
        {**INTENTS["bid"], "amount": 5_000_001},
        {**INTENTS["bid"], "amount": "85500"},
        {**INTENTS["sell"], "text": "x" * 501},
        {**INTENTS["sell"], "text": ""},
        {**INTENTS["sell"], "locale": "fr"},
        {**INTENTS["sell"], "action": "delete_account"},
        {"action": "bid", "locale": "en", "listing_id": LISTING_ID},
    ],
)
def test_b2_no_return_can_name_another_site_or_an_unsupported_action(client, db, body):
    resp = keep(client, body)
    assert resp.status_code == 422, body
    assert resp.json()["code"] == "validation_error"
    assert db.scalar(select(func.count()).select_from(ReturnIntent)) == 0


def test_b3_requests_from_another_site_are_refused(client):
    resp = client.post(
        "/api/v1/sessions/return-intents",
        json=INTENTS["sell"],
        headers={"Origin": "https://evil.example.com"},
    )
    assert resp.status_code == 403
    assert resp.json()["code"] == "origin_rejected"


def test_b3_a_malformed_handoff_cookie_redeems_nothing(client, make_client):
    handle = keep(client, INTENTS["sell"]).json()["handle"]
    sign_up(client)
    session = client.cookies.get("tb_session")
    stranger = make_client()
    for cookie in (b"tb_handoff=\xc3\xa9\xc3\xa9", b"tb_handoff=" + b"A" * 43, b"tb_handoff="):
        resp = stranger.post(
            "/api/v1/sessions/return-intents/redeem",
            json={"handle": handle},
            headers={**ORIGIN, "Cookie": b"tb_session=" + session.encode() + b"; " + cookie},
        )
        _assert_expired(resp)
    assert redeem(client, handle).status_code == 200


def test_b3_the_body_stays_on_the_server_and_out_of_logs(client, db, caplog):
    caplog.set_level(logging.DEBUG)
    resp = keep(client, INTENTS["publish_question"])
    handle = resp.json()["handle"]
    assert set(resp.json()) == {"handle", "expires_at"}
    cookie = resp.headers["set-cookie"].lower()
    assert f"{HANDOFF_COOKIE}=" in cookie
    assert "httponly" in cookie
    stored = db.scalar(select(ReturnIntent))
    assert handle not in stored.handle_hash
    sign_up(client)
    redeem(client, handle)
    for record in caplog.records:
        rendered = f"{record.getMessage()} {record.__dict__}"
        assert INTENTS["publish_question"]["text"] not in rendered
        assert handle not in rendered
