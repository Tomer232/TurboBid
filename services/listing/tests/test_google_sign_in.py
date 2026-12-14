"""056 Demo B, Continue with Google: B1 (registration, return, concurrency, sign-out) and
B2 (every failed check signs nobody in; an email alone never takes an account). AUTH-1,
AUTH-3, U-2 to U-7, NF-22. Google is a local signing fixture behind a mocked transport."""

from __future__ import annotations

import logging
import statistics
import threading
import time
from collections.abc import Callable, Iterator
from concurrent.futures import ThreadPoolExecutor
from contextlib import contextmanager
from datetime import timedelta
from typing import Any

import jwt
import pytest
from google_testkit import (
    CLIENT_ID,
    ORIGIN,
    FakeGoogle,
    SigningKey,
    post_credential,
    sign_in_with_google,
    start_challenge,
)
from listing.models import Outbox, ReturnIntent, SignInChallenge, User, UserIdentity
from listing_testkit import sign_up
from sqlalchemy import Engine, event, func, select
from tb_common.session import SESSION_COOKIE

USER_CREATED = "user.created"


def _counts(db) -> tuple[int, int, int]:
    db.expire_all()
    return (
        db.scalar(select(func.count()).select_from(User)),
        db.scalar(select(func.count()).select_from(UserIdentity)),
        db.scalar(
            select(func.count()).select_from(Outbox).where(Outbox.event_type == USER_CREATED)
        ),
    )


def _assert_failed(resp, code: str = "google_sign_in_failed") -> None:
    assert resp.status_code in (401, 409, 503), resp.text
    assert resp.json()["code"] == code
    assert SESSION_COOKIE not in resp.cookies


# ---------- B1: new and returning users ----------


def test_b1_new_google_user_registers_once_in_the_challenge_language(client, google, db):
    resp = sign_in_with_google(client, google, locale="en")
    assert resp.status_code == 200, resp.text
    body = resp.json()
    assert set(body) == {"id", "display_name", "locale", "created_at"}  # same as sign-in
    assert body["display_name"] == "Dana Levi"
    assert body["locale"] == "en"
    assert SESSION_COOKIE in resp.cookies
    me = client.get("/api/v1/users/me").json()
    assert me["id"] == body["id"]
    assert me["email"] == "dana.google@example.com"
    user = db.get(User, me["id"])
    assert user.password_hash is None  # no substitute password
    assert _counts(db) == (1, 1, 1)


def test_b1_returning_user_and_repeated_refresh_keep_one_account(client, google, db, make_client):
    first = sign_in_with_google(client, google, locale="he").json()
    for locale in ("en", "he", "en"):  # repeated visits, each from a fresh browser
        again = sign_in_with_google(make_client(), google, locale=locale)
        assert again.status_code == 200
        assert again.json()["id"] == first["id"]
        assert again.json()["locale"] == "he"  # the account's language is never rewritten
    assert _counts(db) == (1, 1, 1)


def test_b1_two_simultaneous_first_callbacks_make_one_user(google, db, make_client):
    browsers = [make_client(), make_client()]
    prepared = []
    for browser in browsers:
        challenge = start_challenge(browser, "en")
        prepared.append((browser, challenge, google.credential(challenge["nonce"])))
    barrier = threading.Barrier(len(prepared))

    def callback(item):
        browser, challenge, credential = item
        barrier.wait()
        return post_credential(browser, challenge, credential, "en")

    with ThreadPoolExecutor(len(prepared)) as pool:
        results = list(pool.map(callback, prepared))
    assert [r.status_code for r in results] == [200, 200]
    assert results[0].json()["id"] == results[1].json()["id"]
    assert _counts(db) == (1, 1, 1)  # one user, one identity, one subscription


def test_b1_sign_out_works_for_a_google_user(client, google):
    sign_in_with_google(client, google)
    assert client.delete("/api/v1/sessions/current").status_code == 204
    assert client.get("/api/v1/users/me").status_code == 401
    current = client.get("/api/v1/sessions/current")
    assert current.status_code == 200
    assert current.json() == {"user": None}


def test_b1_google_only_user_cannot_sign_in_with_any_password(client, google, make_client):
    sign_in_with_google(client, google)
    other = make_client()
    for password in ("", "!", " ", "None", "password123"):
        resp = other.post(
            "/api/v1/sessions", json={"email": "dana.google@example.com", "password": password}
        )
        assert resp.status_code == 401, password
        assert resp.json()["code"] == "invalid_credentials"


def test_b1_email_sign_up_and_sign_in_still_work_with_google_on(client, google, make_client):
    sign_up(client, email="email.user@example.com", password="right-password")
    other = make_client()
    resp = other.post(
        "/api/v1/sessions", json={"email": "email.user@example.com", "password": "right-password"}
    )
    assert resp.status_code == 200
    assert sign_in_with_google(make_client(), google).status_code == 200
    taker = make_client().post(
        "/api/v1/users",
        json={
            "email": "dana.google@example.com",
            "display_name": "Taker",
            "password": "password123",
        },
    )
    assert taker.status_code == 409  # a Google account's address is taken like any other
    assert taker.json()["code"] == "email_taken"


@pytest.mark.parametrize(
    ("name", "given_name", "expected"),
    [
        ("  Dana   Levi ", "Dana", "Dana Levi"),
        ("dana@example.com", "Dana", "Dana"),
        (None, None, "TurboBid member"),
        ("x" * 60, None, "x" * 40),
        ("D", "D", "TurboBid member"),
        # Email-shaped before truncation: the address must not survive as its first 40.
        ("a" * 45 + "@example.com", "Dana", "Dana"),
        ("dana.levi @ example.com", None, "TurboBid member"),
        # Unprintable text is not a name, and Postgres cannot store a NUL.
        ("Dana\x00Levi", "Dana", "Dana"),
        ("Dana\u200bLevi", None, "TurboBid member"),
    ],
)
def test_b1_display_name_follows_sign_up_rules_and_never_shows_the_email(
    client, google, name, given_name, expected
):
    resp = sign_in_with_google(client, google, locale="en", name=name, given_name=given_name)
    assert resp.json()["display_name"] == expected
    assert "@" not in resp.json()["display_name"]


def test_b1_display_name_fallback_is_localized(client, google):
    resp = sign_in_with_google(client, google, locale="he", name=None, given_name=None)
    assert resp.json()["display_name"] == "משתמש TurboBid"


RACE_EMAIL = "dana.google@example.com"
LOSING_SUBJECT, WINNING_SUBJECT = "google-subject-1", "another-subject"
LOSER_CODE = {"email": "email_taken", "Google": "account_link_required"}
RETURN_INTENT = {"action": "sell", "locale": "en", "text": "I want to sell my car 12-345-67"}


@contextmanager
def competing_registration_at_insert(
    engine: Engine, compete: Callable[[], Any]
) -> Iterator[list[Any]]:
    """Runs `compete` to completion just before the first registration inserts its user:
    after that registration found the address free, before it takes it."""
    fired = threading.Event()
    results: list[Any] = []

    def before_execute(conn, cursor, statement, parameters, context, executemany) -> None:
        inserting_user = statement.startswith(f"INSERT INTO {User.__table__.fullname} ")
        if inserting_user and not fired.is_set():
            fired.set()
            with ThreadPoolExecutor(1) as pool:
                results.append(pool.submit(compete).result(30))

    event.listen(engine, "before_cursor_execute", before_execute)
    try:
        yield results
    finally:
        event.remove(engine, "before_cursor_execute", before_execute)
    assert fired.is_set()


@contextmanager
def database_errors(engine: Engine) -> Iterator[list[BaseException]]:
    """Every error the database raised meanwhile. An expected collision must not be one:
    the server logs each failed statement with the values it rejected."""
    raised: list[BaseException] = []

    def record(context) -> None:
        raised.append(context.original_exception)

    event.listen(engine, "handle_error", record)
    try:
        yield raised
    finally:
        event.remove(engine, "handle_error", record)


def _identity_subjects(db) -> list[str]:
    db.expire_all()
    return list(db.scalars(select(UserIdentity.subject)))


def _claimed_returns(db) -> int:
    db.expire_all()
    return db.scalar(
        select(func.count()).select_from(ReturnIntent).where(ReturnIntent.user_id.is_not(None))
    )


def email_registration(browser) -> Callable[[], Any]:
    body = {"email": RACE_EMAIL, "display_name": "Racer", "password": "password123"}
    return lambda: browser.post("/api/v1/users", json=body)


def google_registration(browser, google, subject: str) -> Callable[[], Any]:
    challenge = start_challenge(browser)  # made up front, so only the callback races
    credential = google.credential(challenge["nonce"], subject=subject)
    return lambda: post_credential(browser, challenge, credential)


@pytest.mark.parametrize(
    ("loser", "winner"),
    [
        ("Google", "email"),
        ("Google", "Google"),  # two Google accounts with one address
        ("email", "email"),
        ("email", "Google"),
    ],
)
def test_b1_a_registration_race_at_the_insert_leaves_one_account(
    client, google, db, engine, make_client, caplog, loser, winner
):
    caplog.set_level(logging.DEBUG)

    def registration(kind: str, browser, subject: str) -> Callable[[], Any]:
        if kind == "email":
            return email_registration(browser)
        return google_registration(browser, google, subject)

    rival = make_client()  # made here: a test client is entered and left on one thread
    compete = registration(winner, rival, WINNING_SUBJECT)
    kept = client.post("/api/v1/sessions/return-intents", json=RETURN_INTENT, headers=ORIGIN)
    assert kept.status_code == 201, kept.text
    register = registration(loser, client, LOSING_SUBJECT)
    retry = registration(loser, make_client(), LOSING_SUBJECT)
    with database_errors(engine) as raised:
        with competing_registration_at_insert(engine, compete) as results:
            lost = register()
        retried = retry()  # the losing address, or Google account, tries again later
    won = results[0]
    assert won.status_code in (200, 201), won.text
    owner = db.scalar(select(User.id).where(User.email == RACE_EMAIL))
    assert str(owner) == won.json()["id"]  # the competitor took the address
    for resp in (lost, retried):
        _assert_failed(resp, LOSER_CODE[loser])
        assert resp.status_code == 409
        for private in ("dana.google", "duplicate", "constraint", "users_email"):
            assert private not in resp.text.lower()
    assert client.get("/api/v1/users/me").status_code == 401
    expected_subjects = [WINNING_SUBJECT] if winner == "Google" else []
    assert _identity_subjects(db) == expected_subjects
    assert _counts(db) == (1, len(expected_subjects), 1)  # one account, one subscription
    assert _claimed_returns(db) == 0  # the loser's waiting action is not claimed
    assert raised == []
    if winner == "Google":
        again = sign_in_with_google(make_client(), google, subject=WINNING_SUBJECT)
        assert again.status_code == 200
        assert again.json()["id"] == won.json()["id"]
    for record in caplog.records:
        rendered = f"{record.getMessage()} {record.__dict__}"
        assert RACE_EMAIL not in rendered
        assert "eyJ" not in rendered  # no Google credential (a JWT) either


@pytest.mark.parametrize(
    "email",
    [
        "",
        "   ",
        "not-an-address",
        "two@@example.com",
        "dana@example",
        "dana smith@example.com",
        "d" * 243 + "@example.com",  # 255 characters, over the sign-up limit of 254
    ],
)
def test_b2_an_unusable_verified_address_is_refused_before_storing(client, google, db, email):
    _assert_failed(sign_in_with_google(client, google, email=email))
    assert _counts(db) == (0, 0, 0)


def test_b1_a_google_address_is_stored_like_a_sign_up_address(client, google):
    sign_in_with_google(client, google, email="  Dana.Google@Example.COM ")
    assert client.get("/api/v1/users/me").json()["email"] == "dana.google@example.com"


# ---------- B2: every failed check ----------


def _wrong_signature(google: FakeGoogle, nonce: str) -> str:
    impostor = SigningKey(google.keys[0].key_id)  # same key ID, different key
    return google.credential(nonce, signing_key=impostor)


def _hs256(google: FakeGoogle, nonce: str) -> str:
    claims = jwt.decode(google.credential(nonce), options={"verify_signature": False})
    return jwt.encode(claims, "s" * 32, algorithm="HS256", headers={"kid": "key-1"})


BAD_CREDENTIALS = {
    "wrong issuer": lambda g, n: g.credential(n, iss="https://evil.example.com"),
    "wrong audience": lambda g, n: g.credential(n, aud="someone-else.apps.googleusercontent.com"),
    "wrong signature": _wrong_signature,
    "symmetric algorithm": _hs256,
    "wrong nonce": lambda g, n: g.credential("a-different-nonce"),
    "no nonce": lambda g, n: g.credential(None),
    "expired": lambda g, n: g.credential(
        n, iat=int(time.time()) - 7200, exp=int(time.time()) - 3600
    ),
    "issued in the future": lambda g, n: g.credential(n, iat=int(time.time()) + 3600),
    "unverified email": lambda g, n: g.credential(n, email_verified=False),
    "no email": lambda g, n: g.credential(n, email=None),
    "no subject": lambda g, n: g.credential(n, subject=None),
    "unknown key": lambda g, n: g.credential(n, signing_key=SigningKey("never-published")),
    "not a token": lambda g, n: "not-a-jwt",
}


@pytest.mark.parametrize("case", sorted(BAD_CREDENTIALS))
def test_b2_a_failed_check_creates_no_session_and_no_user(client, google, db, case):
    challenge = start_challenge(client)
    credential = BAD_CREDENTIALS[case](google, challenge["nonce"])
    _assert_failed(post_credential(client, challenge, credential))
    assert client.get("/api/v1/users/me").status_code == 401
    assert _counts(db) == (0, 0, 0)


def test_b2_replay_of_a_used_challenge_or_credential_fails(client, google, make_client, db):
    challenge = start_challenge(client)
    credential = google.credential(challenge["nonce"])
    assert post_credential(client, challenge, credential).status_code == 200
    _assert_failed(post_credential(client, challenge, credential))  # same challenge again
    fresh = start_challenge(client)
    _assert_failed(post_credential(client, fresh, credential))  # old nonce, new challenge
    assert _counts(db) == (1, 1, 1)


def test_b2_a_challenge_from_another_browser_fails(google, make_client, db):
    initiating, other = make_client(), make_client()
    challenge = start_challenge(initiating)
    _assert_failed(post_credential(other, challenge, google.credential(challenge["nonce"])))
    assert _counts(db) == (0, 0, 0)
    # The initiating browser can no longer use it either: a challenge is spent once.
    assert db.scalar(select(func.count()).select_from(SignInChallenge)) == 1


def test_b2_a_challenge_only_works_in_its_language(client, google):
    challenge = start_challenge(client, "he")
    _assert_failed(post_credential(client, challenge, google.credential(challenge["nonce"]), "en"))


def test_b2_an_expired_challenge_fails(client, google, clock):
    challenge = start_challenge(client)
    clock.advance(timedelta(minutes=10, seconds=1))
    _assert_failed(post_credential(client, challenge, google.credential(challenge["nonce"])))


def test_b2_requests_from_another_site_are_refused(client, google):
    for headers in ({}, {"Origin": "https://evil.example.com"}, {"Origin": "null"}):
        resp = client.post(
            "/api/v1/sessions/google/challenges", json={"locale": "he"}, headers=headers
        )
        assert resp.status_code == 403
        assert resp.json()["code"] == "origin_rejected"
    challenge = start_challenge(client)
    resp = client.post(
        "/api/v1/sessions/google",
        json={
            "challenge_id": challenge["challenge_id"],
            "credential": google.credential(challenge["nonce"]),
            "locale": "he",
        },
        headers={"Origin": "https://evil.example.com"},
    )
    assert resp.status_code == 403
    assert SESSION_COOKIE not in resp.cookies


def test_b2_challenge_cookie_is_http_only_and_nonce_stored_only_as_hash(client, google, db):
    resp = client.post("/api/v1/sessions/google/challenges", json={"locale": "en"}, headers=ORIGIN)
    set_cookie = resp.headers["set-cookie"].lower()
    assert "tb_handoff=" in set_cookie
    assert "httponly" in set_cookie
    assert "samesite=lax" in set_cookie
    body = resp.json()
    assert body["client_id"] == CLIENT_ID
    stored = db.get(SignInChallenge, body["challenge_id"])
    assert body["nonce"] not in stored.nonce_hash
    assert stored.locale == "en"


def test_b2_matching_email_alone_cannot_take_an_account(client, google, db, make_client):
    owner = sign_up(client, email="dana.google@example.com", password="owner-password")
    attacker = make_client()
    resp = sign_in_with_google(attacker, google, subject="someone-else")
    _assert_failed(resp, "account_link_required")
    assert attacker.get("/api/v1/users/me").status_code == 401
    assert _counts(db) == (1, 0, 1)
    # The owner's password still works and nothing about the account changed.
    again = make_client().post(
        "/api/v1/sessions", json={"email": "dana.google@example.com", "password": "owner-password"}
    )
    assert again.json() == owner


def test_b2_the_owner_links_google_explicitly_after_signing_in(client, google, db, make_client):
    owner = sign_up(client, email="dana.google@example.com", password="owner-password")
    _assert_failed(sign_in_with_google(make_client(), google), "account_link_required")
    challenge = start_challenge(client, "he", purpose="link")
    linked = post_credential(
        client,
        challenge,
        google.credential(challenge["nonce"]),
        path="/api/v1/users/me/identities/google",
    )
    assert linked.status_code == 200, linked.text
    assert linked.json()["id"] == owner["id"]
    later = sign_in_with_google(make_client(), google, locale="en")
    assert later.json()["id"] == owner["id"]
    assert later.json()["locale"] == "he"
    assert _counts(db) == (1, 1, 1)


def test_b2_linking_needs_a_session_and_its_own_challenge(client, google, make_client):
    resp = client.post(
        "/api/v1/sessions/google/challenges",
        json={"locale": "he", "purpose": "link"},
        headers=ORIGIN,
    )
    assert resp.status_code == 401
    sign_up(client)
    link_challenge = start_challenge(client, purpose="link")
    # A link challenge cannot sign anyone in, and a sign-in challenge cannot link.
    _assert_failed(
        post_credential(client, link_challenge, google.credential(link_challenge["nonce"]))
    )
    sign_in_challenge = start_challenge(client)
    resp = post_credential(
        client,
        sign_in_challenge,
        google.credential(sign_in_challenge["nonce"]),
        path="/api/v1/users/me/identities/google",
    )
    _assert_failed(resp)


def test_b2_a_google_account_already_used_cannot_be_linked_to_another(client, google, make_client):
    sign_in_with_google(make_client(), google)  # subject-1 belongs to its own account now
    sign_up(client, email="second@example.com")
    challenge = start_challenge(client, purpose="link")
    resp = post_credential(
        client,
        challenge,
        google.credential(challenge["nonce"], email="second@example.com"),
        path="/api/v1/users/me/identities/google",
    )
    assert resp.status_code == 409
    assert resp.json()["code"] == "identity_taken"
    other = start_challenge(client, purpose="link")
    second = post_credential(
        client,
        other,
        google.credential(other["nonce"], subject="subject-2", email="second@example.com"),
        path="/api/v1/users/me/identities/google",
    )
    assert second.status_code == 200
    third = start_challenge(client, purpose="link")
    resp = post_credential(
        client,
        third,
        google.credential(third["nonce"], subject="subject-3", email="second@example.com"),
        path="/api/v1/users/me/identities/google",
    )
    assert resp.status_code == 409
    assert resp.json()["code"] == "identity_already_linked"


# ---------- keys, outages and switching Google off ----------


def test_keys_are_cached_and_a_rotation_is_picked_up(client, google, make_client):
    assert sign_in_with_google(client, google).status_code == 200
    assert sign_in_with_google(make_client(), google).status_code == 200
    assert google.fetches == 1  # cached
    google.rotate()
    google.seconds += 11
    assert sign_in_with_google(make_client(), google).status_code == 200
    assert google.fetches == 2


def test_unknown_key_ids_do_not_cause_a_fetch_each(client, google):
    assert sign_in_with_google(client, google).status_code == 200
    google.seconds += 11
    for _ in range(3):
        challenge = start_challenge(client)
        bad = google.credential(challenge["nonce"], signing_key=SigningKey("made-up"))
        _assert_failed(post_credential(client, challenge, bad))
    assert google.fetches == 2  # one refresh for the first unknown ID, then rate-limited


def test_provider_outage_is_retryable_and_signs_nobody_in(client, google, db):
    google.down = True
    resp = sign_in_with_google(client, google)
    _assert_failed(resp, "provider_unavailable")
    assert resp.status_code == 503
    assert int(resp.headers["Retry-After"]) > 0
    assert _counts(db) == (0, 0, 0)
    google.down = False
    assert sign_in_with_google(client, google).status_code == 200


def test_cached_keys_survive_an_outage_until_they_expire(client, google, make_client):
    assert sign_in_with_google(client, google).status_code == 200
    google.down = True
    assert sign_in_with_google(make_client(), google).status_code == 200
    google.seconds += google.max_age + 1
    _assert_failed(sign_in_with_google(make_client(), google), "provider_unavailable")


def test_google_off_leaves_email_sign_in_working(client, make_client):
    resp = client.post("/api/v1/sessions/google/challenges", json={"locale": "he"}, headers=ORIGIN)
    assert resp.status_code == 503
    assert resp.json()["code"] == "provider_unavailable"
    sign_up(client, email="still@example.com", password="right-password")
    other = make_client()
    signed_in = other.post(
        "/api/v1/sessions", json={"email": "still@example.com", "password": "right-password"}
    )
    assert signed_in.status_code == 200


def test_the_session_check_says_google_sign_in_is_off(client):
    """With no client ID the page can skip Google without a failing challenge request."""
    resp = client.get("/api/v1/sessions/current")
    assert resp.status_code == 200
    assert resp.headers["X-Google-Sign-In"] == "disabled"
    assert resp.json() == {"user": None}


def test_the_session_check_says_google_sign_in_is_on(client, google):
    guest = client.get("/api/v1/sessions/current")
    assert guest.headers["X-Google-Sign-In"] == "enabled"
    assert guest.json() == {"user": None}  # the same body either way
    user = sign_up(client)
    signed_in = client.get("/api/v1/sessions/current")
    assert signed_in.headers["X-Google-Sign-In"] == "enabled"
    assert signed_in.json() == {"user": user}


# ---------- privacy and speed ----------


def test_no_credential_nonce_or_cookie_reaches_the_logs(client, google, caplog):
    caplog.set_level(logging.DEBUG)
    challenge = start_challenge(client)
    credential = google.credential(challenge["nonce"])
    post_credential(client, challenge, credential)
    bad_challenge = start_challenge(client)
    bad = google.credential(bad_challenge["nonce"], aud="other")
    post_credential(client, bad_challenge, bad)
    secrets = [credential, bad, challenge["nonce"], bad_challenge["nonce"]]
    secrets += [value for value in client.cookies.values()]
    for record in caplog.records:
        rendered = f"{record.getMessage()} {record.__dict__}"
        for secret in secrets:
            assert secret not in rendered


def test_nf_internal_processing_p95_under_one_second(client, google, make_client):
    sign_in_with_google(client, google)
    durations = []
    for _ in range(20):
        browser = make_client()
        challenge = start_challenge(browser)
        credential = google.credential(challenge["nonce"])
        started = time.perf_counter()
        assert post_credential(browser, challenge, credential).status_code == 200
        durations.append(time.perf_counter() - started)
    assert statistics.quantiles(durations, n=20)[18] < 1.0
