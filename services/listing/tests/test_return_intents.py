"""056 Demo B, the return to a protected action (AUTH-2, AUTH-3, B3 upstream contract,
ADR 015): kept once per browser for ten minutes, redeemed once after signing in by email
or Google, never sent on the user's behalf and never pointing off the site."""

from __future__ import annotations

import logging
import threading
import uuid
from concurrent.futures import ThreadPoolExecutor
from datetime import timedelta

import pytest
from google_testkit import ORIGIN, post_credential, sign_in_with_google, start_challenge
from listing import return_intents
from listing.handoff import HANDOFF_COOKIE, new_secret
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


# ---------- one account per return (056 B local review, 14 December) ----------


def password_sign_in(
    client,
    email: str,
    password: str = "correct horse battery",  # noqa: S107 - sign_up's test default
):
    return client.post("/api/v1/sessions", json={"email": email, "password": password})


def _account(make_client, email: str) -> None:
    """An email account that exists before this browser starts, created elsewhere."""
    sign_up(make_client(), email=email)


@pytest.mark.parametrize(
    "switch",
    ["email to email", "email to google", "google to email", "google to google"],
)
def test_b3_another_account_signing_in_first_voids_the_return_for_good(
    client, google, make_client, switch
):
    """The first account to sign in owns the return; a switch without signing out voids it,
    and switching back does not bring it back."""
    _account(make_client, "first@example.com")
    _account(make_client, "second@example.com")
    first, second = switch.split(" to ")
    sign_ins = {
        ("email", 1): lambda: password_sign_in(client, "first@example.com"),
        ("email", 2): lambda: password_sign_in(client, "second@example.com"),
        ("google", 1): lambda: sign_in_with_google(
            client, google, subject="g-first", email="g.first@example.com"
        ),
        ("google", 2): lambda: sign_in_with_google(
            client, google, subject="g-second", email="g.second@example.com"
        ),
    }
    handle = keep(client, INTENTS["bid"]).json()["handle"]
    assert sign_ins[(first, 1)]().status_code == 200
    assert sign_ins[(second, 2)]().status_code == 200
    _assert_expired(redeem(client, handle))
    assert sign_ins[(first, 1)]().status_code == 200
    _assert_expired(redeem(client, handle))


def test_b3_registration_binds_the_return_to_the_new_account(client, make_client):
    handle = keep(client, INTENTS["sell"]).json()["handle"]
    sign_up(client, email="new@example.com")
    _account(make_client, "other@example.com")
    assert password_sign_in(client, "other@example.com").status_code == 200
    _assert_expired(redeem(client, handle))


def test_b3_the_same_account_signing_in_again_keeps_its_return(client, google):
    handle = keep(client, INTENTS["bid"]).json()["handle"]
    assert sign_in_with_google(client, google, locale="en").status_code == 200
    assert sign_in_with_google(client, google, locale="he").status_code == 200
    assert redeem(client, handle).status_code == 200


def test_b3_ownership_is_checked_when_redeeming(client, make_client):
    """A session cookie that changed without a sign-in in this browser still cannot take
    the return; the account it belongs to can."""
    handle = keep(client, INTENTS["publish_question"]).json()["handle"]
    sign_up(client)
    other = make_client()
    sign_up(other)
    handoff = client.cookies.get(HANDOFF_COOKIE)
    tab = make_client()  # this browser, its cookies sent by hand

    def redeem_as(session: str):
        return tab.post(
            "/api/v1/sessions/return-intents/redeem",
            json={"handle": handle},
            headers={**ORIGIN, "Cookie": f"tb_session={session}; {HANDOFF_COOKIE}={handoff}"},
        )

    _assert_expired(redeem_as(other.cookies.get("tb_session")))
    assert redeem_as(client.cookies.get("tb_session")).status_code == 200


def test_b3_a_failed_sign_in_never_claims_the_return(client, google, make_client):
    _account(make_client, "owner@example.com")
    sign_up(make_client(), email="dana.google@example.com")  # Google needs a link for this
    handle = keep(client, INTENTS["contact_seller"]).json()["handle"]
    assert password_sign_in(client, "owner@example.com", "wrong-password").status_code == 401
    assert sign_in_with_google(client, google, aud="someone-else").status_code == 401
    assert sign_in_with_google(client, google).status_code == 409  # account_link_required
    assert password_sign_in(client, "owner@example.com").status_code == 200
    assert redeem(client, handle).status_code == 200


def test_b3_the_password_proof_and_link_step_keep_the_return(client, google):
    owner = sign_up(client, email="dana.google@example.com", password="owner-password")
    client.delete("/api/v1/sessions/current")
    handle = keep(client, INTENTS["bid"]).json()["handle"]
    assert sign_in_with_google(client, google).json()["code"] == "account_link_required"
    assert password_sign_in(client, "dana.google@example.com", "owner-password").status_code == 200
    challenge = start_challenge(client, purpose="link")
    linked = post_credential(
        client,
        challenge,
        google.credential(challenge["nonce"]),
        path="/api/v1/users/me/identities/google",
    )
    assert linked.json()["id"] == owner["id"]
    assert redeem(client, handle).status_code == 200


def test_b3_competing_keeps_from_one_browser_leave_one_return(client, make_client, db, monkeypatch):
    """The first keep is held after it starts; a second keep from the same browser commits
    meanwhile. Only the later commit's handle survives, and one row remains."""
    browser = new_secret()  # this browser's handoff cookie, shared by two tabs
    client.cookies.set(HANDOFF_COOKIE, browser)
    twin = make_client()
    twin.cookies.set(HANDOFF_COOKIE, browser)
    first_paused, second_done = threading.Event(), threading.Event()
    real_new_secret = return_intents.new_secret
    calls = iter(range(1_000))

    def paused_new_secret() -> str:
        if next(calls) == 0:
            first_paused.set()
            assert second_done.wait(10)
        return real_new_secret()

    monkeypatch.setattr(return_intents, "new_secret", paused_new_secret)
    with ThreadPoolExecutor(1) as pool:
        held = pool.submit(keep, client, INTENTS["bid"])
        assert first_paused.wait(10)
        meanwhile = keep(twin, INTENTS["publish_question"])
        second_done.set()
        held_resp = held.result(10)
    assert {held_resp.status_code, meanwhile.status_code} == {201}
    db.expire_all()
    assert db.scalar(select(func.count()).select_from(ReturnIntent)) == 1
    sign_up(client)
    _assert_expired(redeem(client, meanwhile.json()["handle"]))
    assert redeem(client, held_resp.json()["handle"]).json()["action"] == "bid"


def test_b3_concurrent_redemptions_resume_once(client, make_client):
    handle = keep(client, INTENTS["bid"]).json()["handle"]
    sign_up(client)
    tabs = [make_client() for _ in range(4)]
    for tab in tabs:
        for name in (HANDOFF_COOKIE, "tb_session"):
            tab.cookies.set(name, client.cookies.get(name))
    barrier = threading.Barrier(len(tabs))

    def redeem_together(tab):
        barrier.wait()
        return redeem(tab, handle).status_code

    with ThreadPoolExecutor(len(tabs)) as pool:
        codes = sorted(pool.map(redeem_together, tabs))
    assert codes == [200, 410, 410, 410]
