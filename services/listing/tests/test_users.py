"""Users and sessions: U-1 to U-7, I-2 (AC-1 to AC-5, AC-26)."""

from __future__ import annotations

import logging
import time
import uuid

from listing.guest_quota import GUEST_COOKIE
from listing.models import User
from listing_testkit import sign_up
from sqlalchemy import select
from tb_common.session import SESSION_COOKIE, SessionCodec

SITE = "http://localhost:3000"


def test_ac1_sign_up_sets_cookie_and_me_returns_user(client):
    """AC-1: sign-up returns 201, sets tb_session, GET /users/me returns that user."""
    resp = client.post(
        "/api/v1/users",
        json={"email": "dana@example.com", "display_name": "Dana", "password": "password123"},
    )
    assert resp.status_code == 201
    assert SESSION_COOKIE in resp.cookies
    set_cookie = resp.headers["set-cookie"].lower()
    assert "httponly" in set_cookie
    assert "samesite=lax" in set_cookie
    assert "secure" not in set_cookie  # COOKIE_SECURE defaults to false (U-7.c)
    me = client.get("/api/v1/users/me")
    assert me.status_code == 200
    assert me.json()["id"] == resp.json()["id"]
    assert me.json()["email"] == "dana@example.com"
    assert me.json()["display_name"] == "Dana"


def test_ac1_cookie_expires_in_seven_days(client):
    """U-7.c: the token carries an expiry 7 days ahead."""
    sign_up(client)
    token = client.cookies.get(SESSION_COOKIE)
    claims = SessionCodec("test-secret-" + "s" * 40).verify(token)
    assert claims is not None
    assert abs(claims.expires_at - (time.time() + 7 * 24 * 3600)) < 60


def test_ac2_duplicate_email_any_case_returns_409(client, make_client):
    """AC-2: an existing email in any letter case returns 409 email_taken."""
    sign_up(client, email="Moshe@Example.com")
    other = make_client()
    resp = other.post(
        "/api/v1/users",
        json={"email": "  MOSHE@example.COM ", "display_name": "Moshe", "password": "password123"},
    )
    assert resp.status_code == 409
    assert resp.json()["code"] == "email_taken"


def test_u7a_email_trimmed_and_lowercased(client, db):
    """U-7.a: email is trimmed and lowercased before storing."""
    sign_up(client, email="  Mixed.Case@Example.com ")
    stored = db.scalar(select(User.email))
    assert stored == "mixed.case@example.com"


def test_u7a_validation_rules(client):
    """U-7.a: display name 2-40, password at least 8, valid email, no extra fields."""
    base = {"email": "a@example.com", "display_name": "Ab", "password": "12345678"}
    cases = [
        {**base, "display_name": "A"},
        {**base, "display_name": "x" * 41},
        {**base, "password": "1234567"},
        {**base, "email": "not-an-email"},
        {**base, "phone": "050"},
    ]
    for body in cases:
        resp = client.post("/api/v1/users", json=body)
        assert resp.status_code == 422, body
        assert resp.json()["code"] == "validation_error"
        assert resp.json()["errors"]


def test_ac3_password_stored_as_argon2id_and_never_returned(client, db):
    """AC-3: stored value is an argon2id hash, differs from input; no body has password."""
    password = "s3cret-password"
    signup = client.post(
        "/api/v1/users",
        json={"email": "hash@example.com", "display_name": "Hash", "password": password},
    )
    stored = db.scalar(select(User.password_hash))
    assert stored.startswith("$argon2id$")
    assert stored != password
    bodies = [
        signup.text,
        client.post(
            "/api/v1/sessions", json={"email": "hash@example.com", "password": password}
        ).text,
        client.get("/api/v1/users/me").text,
        client.patch("/api/v1/users/me", json={"locale": "en"}).text,
    ]
    for body in bodies:
        assert "password" not in body
        assert "password_hash" not in body
        assert password not in body
        assert "$argon2" not in body


def test_ac4_wrong_password_and_unknown_email_identical(client, make_client):
    """AC-4: wrong password and unknown email both 401 invalid_credentials, same body."""
    sign_up(client, email="known@example.com", password="right-password")
    anon = make_client()
    wrong_pw = anon.post(
        "/api/v1/sessions", json={"email": "known@example.com", "password": "wrong-password"}
    )
    unknown = anon.post(
        "/api/v1/sessions", json={"email": "nobody@example.com", "password": "right-password"}
    )
    assert wrong_pw.status_code == unknown.status_code == 401
    a, b = wrong_pw.json(), unknown.json()
    assert a["code"] == b["code"] == "invalid_credentials"
    a.pop("request_id")
    b.pop("request_id")
    assert a == b
    assert SESSION_COOKIE not in wrong_pw.cookies


def test_sign_in_sets_cookie(client, make_client):
    """U-7.c: sign-in sets tb_session and the session works."""
    sign_up(client, email="in@example.com", password="right-password")
    other = make_client()
    resp = other.post(
        "/api/v1/sessions", json={"email": "IN@example.com", "password": "right-password"}
    )
    assert resp.status_code == 200
    assert other.get("/api/v1/users/me").status_code == 200


def test_ac5_expired_or_tampered_cookie_returns_401(client, app):
    """AC-5: an expired or tampered cookie gets 401 not_authenticated."""
    user = sign_up(client)
    good = client.cookies.get(SESSION_COOKIE)
    codec: SessionCodec = app.state.session_codec
    expired, _ = codec.issue(uuid.UUID(user["id"]), now=time.time() - 8 * 24 * 3600)
    head, payload, sig = good.split(".")
    tampered_sig = f"{head}.{payload}.{sig[:-2]}{'AA' if sig[-2:] != 'AA' else 'BB'}"
    forged = SessionCodec("another-secret-" + "o" * 40).issue(uuid.UUID(user["id"]))[0]
    for token in (expired, tampered_sig, forged, "garbage", ""):
        client.cookies.clear()
        client.cookies.set(SESSION_COOKIE, token)
        for method, path in (
            ("GET", "/api/v1/users/me"),
            ("GET", "/api/v1/users/me/listings"),
            ("PATCH", "/api/v1/users/me"),
            ("DELETE", "/api/v1/sessions/current"),
        ):
            resp = client.request(
                method, path, json={"locale": "en"} if method == "PATCH" else None
            )
            assert resp.status_code == 401, (token, path)
            assert resp.json()["code"] == "not_authenticated"


def test_sign_out_clears_cookie(client):
    """DELETE /sessions/current returns 204 and clears the cookie."""
    sign_up(client)
    resp = client.delete("/api/v1/sessions/current")
    assert resp.status_code == 204
    assert (
        'tb_session=""' in resp.headers["set-cookie"] or "Max-Age=0" in resp.headers["set-cookie"]
    )
    assert client.get("/api/v1/users/me").status_code == 401


def test_ac26_locale_default_patch_and_invalid(client, db):
    """AC-26: no locale stores he; PATCH locale en changes it; other values 422."""
    user = sign_up(client)
    assert user["locale"] == "he"
    assert db.scalar(select(User.locale)) == "he"
    resp = client.patch("/api/v1/users/me", json={"locale": "en"})
    assert resp.status_code == 200
    assert resp.json()["locale"] == "en"
    db.expire_all()
    assert db.scalar(select(User.locale)) == "en"
    for bad in ({"locale": "fr"}, {"locale": "EN"}, {"locale": None}, {}):
        r = client.patch("/api/v1/users/me", json=bad)
        assert r.status_code == 422, bad
        assert r.json()["code"] == "validation_error"


def test_i2a_patch_me_changes_locale_only(client):
    """I-2.a: PATCH /users/me accepts locale and nothing else."""
    sign_up(client, display_name="Original")
    resp = client.patch("/api/v1/users/me", json={"locale": "en", "display_name": "Changed"})
    assert resp.status_code == 422
    assert client.get("/api/v1/users/me").json()["display_name"] == "Original"


def test_ac26_sign_up_with_locale_en(client):
    """AC-26 / I-2: sign-up accepts locale en; any other value is 422."""
    assert sign_up(client, locale="en")["locale"] == "en"
    resp = client.post(
        "/api/v1/users",
        json={
            "email": "x@example.com",
            "display_name": "Xx",
            "password": "12345678",
            "locale": "ru",
        },
    )
    assert resp.status_code == 422


def test_u6a_only_me_contains_email(client):
    """U-6.a: no response other than GET /users/me contains an email."""
    email = "private@example.com"
    signup = client.post(
        "/api/v1/users", json={"email": email, "display_name": "Priv", "password": "12345678"}
    )
    signin = client.post("/api/v1/sessions", json={"email": email, "password": "12345678"})
    patch = client.patch("/api/v1/users/me", json={"locale": "en"})
    for resp in (signup, signin, patch):
        assert email not in resp.text
        assert "email" not in resp.json()
    assert client.get("/api/v1/users/me").json()["email"] == email


def _malformed_account_cookies(token: str) -> dict[str, bytes]:
    """AC-5 (056 Demo A/B): each segment of a real token made non-ASCII, as wire bytes."""
    head, payload, signature = token.split(".")
    return {
        "payload": f"{head}.{payload[:-1]}é.{signature}".encode(),
        "signature": f"{head}.{payload}.{signature[:-1]}ש".encode(),
        "version": f"vé.{payload}.{signature}".encode(),
    }


PROTECTED_REQUESTS = (
    ("GET", "/api/v1/users/me", None),
    ("GET", "/api/v1/users/me/listings", None),
    ("GET", "/api/v1/users/me/bids", None),
    ("PATCH", "/api/v1/users/me", {"locale": "en"}),
    ("POST", "/api/v1/sessions/return-intents/redeem", {"handle": "x" * 43}),
    ("DELETE", "/api/v1/sessions/current", None),
)


def test_ac5_malformed_account_cookie_bytes_never_authorize(client, make_client, db):
    """Protected reads and writes, sign-out included, answer 401 and change nothing."""
    user = sign_up(client, locale="he")
    token = client.cookies.get(SESSION_COOKIE)
    for segment, raw in _malformed_account_cookies(token).items():
        browser = make_client()
        for method, path, body in PROTECTED_REQUESTS:
            resp = browser.request(
                method,
                path,
                json=body,
                headers={"Cookie": SESSION_COOKIE.encode() + b"=" + raw, "Origin": SITE},
            )
            assert resp.status_code == 401, (segment, path, resp.text)
            assert resp.json()["code"] == "not_authenticated"
            assert SESSION_COOKIE not in resp.headers.get("set-cookie", "")
    db.expire_all()
    assert db.get(User, uuid.UUID(user["id"])).locale == "he"  # no PATCH went through
    assert client.get("/api/v1/users/me").status_code == 200  # the valid control


def test_ac5_malformed_account_cookie_bootstraps_a_guest(client, make_client, caplog):
    """The session check answers 200 with no user, private no-store, one HttpOnly guest
    cookie, reused on the next check, never an account cookie, and no value in the logs."""
    caplog.set_level(logging.DEBUG)
    sign_up(client)
    token = client.cookies.get(SESSION_COOKIE)
    for raw in _malformed_account_cookies(token).values():
        browser = make_client()
        account = SESSION_COOKIE.encode() + b"=" + raw
        first = browser.get("/api/v1/sessions/current", headers={"Cookie": account})
        assert first.status_code == 200
        assert first.json() == {"user": None}
        assert first.headers["cache-control"] == "private, no-store"
        set_cookies = first.headers.get_list("set-cookie")
        assert len(set_cookies) == 1
        assert set_cookies[0].startswith(f"{GUEST_COOKIE}=")
        assert "httponly" in set_cookies[0].lower()
        guest = first.cookies[GUEST_COOKIE]
        second = browser.get(
            "/api/v1/sessions/current",
            headers={"Cookie": account + b"; " + f"{GUEST_COOKIE}={guest}".encode()},
        )
        assert second.json() == {"user": None}
        assert "set-cookie" not in second.headers  # the same guest, reused
        for record in caplog.records:
            rendered = f"{record.getMessage()} {record.__dict__}"
            assert guest not in rendered
            assert raw.decode() not in rendered
            assert token not in rendered
    signed_in = client.get("/api/v1/sessions/current")
    assert signed_in.json()["user"]["id"] == client.get("/api/v1/users/me").json()["id"]
