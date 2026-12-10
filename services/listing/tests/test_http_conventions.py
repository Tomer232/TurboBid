"""Cross-cutting rules: NF-1, NF-22, NF-28, NF-30, NF-31, I-6 (AC-20, AC-21, AC-26)."""

from __future__ import annotations

import io
import logging
import re
from importlib.metadata import version

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient
from listing.app import create_app
from listing.db import make_engine, make_sessionmaker
from listing.settings import Settings
from listing_testkit import (
    AWS_REGION,
    FILES_BUCKET,
    create_listing,
    listing_body,
    make_live,
    sign_up,
    transition,
)
from tb_common.errors import GENERIC_CODES
from tb_common.logs import make_handler
from tb_common.session import SESSION_COOKIE
from tb_common.settings import SettingsError

# Every code listed in spec 001 section 4, plus the G-8 outcomes that can be a 422 code.
SECTION_4_CODES = {
    "validation_error",
    "email_taken",
    "not_authenticated",
    "invalid_plate",
    "invalid_credentials",
    "plate_not_found",
    "ok_personal_import",
    "vehicle_class_not_supported",
    "vehicle_inactive",
    "vehicle_cancelled",
    "reserve_below_start",
    "not_owner",
    "listing_not_found",
    "listing_not_editable",
    "invalid_transition",
    "plate_already_listed",
    "unhealthy",
}


@pytest.fixture
def log_stream():
    """Capture JSON log lines from every logger."""
    stream = io.StringIO()
    handler = make_handler("listing", stream)
    root = logging.getLogger()
    old_level = root.level
    root.addHandler(handler)
    root.setLevel(logging.INFO)
    yield stream
    root.removeHandler(handler)
    root.setLevel(old_level)


def _assert_problem(resp, request_id: str | None = None) -> dict:
    assert resp.headers["content-type"].startswith("application/problem+json"), resp.headers
    body = resp.json()
    for key in ("type", "title", "status", "detail", "code", "request_id"):
        assert key in body, key
    assert body["status"] == resp.status_code
    assert body["request_id"] == resp.headers["x-request-id"]
    if request_id:
        assert body["request_id"] == request_id
    assert "Traceback" not in resp.text
    return body


def test_ac20_route_errors_are_problem_json_with_section4_codes(client, make_client, add_vehicle):
    """AC-20 / NF-1: error responses are problem+json, code from section 4, request_id echoes."""
    add_vehicle()
    anon = make_client()
    responses = [
        anon.post("/api/v1/listings", json=listing_body()),  # 401
        anon.post("/api/v1/sessions", json={"email": "x@example.com", "password": "nope-nope"}),
        anon.post("/api/v1/users", json={"email": "bad"}),  # 422 validation_error
        anon.get("/api/v1/registry/plates/12"),  # 422 invalid_plate
        anon.get("/api/v1/listings", params={"year_min": "old"}),
        anon.get("/api/v1/listings/00000000-0000-0000-0000-000000000000"),
    ]
    sign_up(client)
    responses.append(client.post("/api/v1/listings", json=listing_body("7654321")))
    responses.append(
        client.post("/api/v1/listings", json=listing_body(starting_price=1000, reserve_price=500))
    )
    lid = make_live(client)["id"]
    responses.append(client.patch(f"/api/v1/listings/{lid}", json={"title": {"en": "Another one"}}))
    responses.append(client.post(f"/api/v1/listings/{lid}/submit"))
    other = make_client()
    sign_up(other)
    responses.append(other.post(f"/api/v1/listings/{lid}/submit"))
    responses.append(transition(client, lid, "check_failed"))
    sign_up(make_client(), email="e@example.com")
    responses.append(
        make_client().post(
            "/api/v1/users",
            json={"email": "e@example.com", "display_name": "Ee", "password": "12345678"},
        )
    )
    seen = set()
    for resp in responses:
        assert resp.status_code >= 400, resp.text
        body = _assert_problem(resp)
        assert body["code"] in SECTION_4_CODES, body
        seen.add(body["code"])
    assert {
        "not_authenticated",
        "invalid_credentials",
        "validation_error",
        "invalid_plate",
        "listing_not_found",
        "plate_not_found",
        "reserve_below_start",
        "listing_not_editable",
        "invalid_transition",
        "not_owner",
        "email_taken",
    } <= seen
    chosen = anon.get("/api/v1/registry/plates/12", headers={"X-Request-Id": "ac20-chosen"})
    _assert_problem(chosen, request_id="ac20-chosen")


def test_ac20_framework_errors_are_problem_json(client):
    """AC-20 / NF-1: unknown routes, wrong methods and bad JSON are problem+json too."""
    for resp in (
        client.get("/api/v1/nope"),
        client.put("/api/v1/listings"),
        client.post(
            "/api/v1/users", content=b"{not json", headers={"content-type": "application/json"}
        ),
    ):
        body = _assert_problem(resp)
        assert body["code"] in set(GENERIC_CODES.values()) | SECTION_4_CODES


def test_nf28_body_over_64kb_refused(client):
    """NF-28: request bodies over 64 KB are refused with 413."""
    big = {"email": "a@example.com", "display_name": "Big", "password": "x" * (65 * 1024)}
    resp = client.post("/api/v1/users", json=big)
    assert resp.status_code == 413
    body = _assert_problem(resp)
    assert body["code"] == "payload_too_large"

    def chunks():
        for _ in range(70):
            yield b"x" * 1024

    streamed = client.post(
        "/api/v1/users", content=chunks(), headers={"content-type": "application/json"}
    )
    assert streamed.status_code == 413


def test_ac21_request_id_in_logs_and_header(client, log_stream):
    """AC-21: X-Request-Id: abc appears in the response header and in log lines."""
    resp = client.get("/healthz", headers={"X-Request-Id": "abc"})
    assert resp.status_code == 200
    assert resp.headers["x-request-id"] == "abc"
    lines = [line for line in log_stream.getvalue().splitlines() if line]
    import json

    parsed = [json.loads(line) for line in lines]
    mine = [p for p in parsed if p["request_id"] == "abc"]
    assert mine, lines
    for p in mine:
        assert p["service"] == "listing"
        assert {"service", "request_id", "level", "message"} <= set(p)


def test_ac21_request_id_created_when_missing(client):
    """A request without X-Request-Id gets one, returned in the header and error body."""
    resp = client.get("/api/v1/users/me")
    rid = resp.headers["x-request-id"]
    assert re.fullmatch(r"[0-9a-f]{32}", rid)
    assert resp.json()["request_id"] == rid


def test_nf30_no_password_or_cookie_in_logs(client, log_stream):
    """NF-30: password and cookie values never appear in logs."""
    password = "very-secret-pass-123"
    client.post(
        "/api/v1/users",
        json={"email": "log@example.com", "display_name": "Log", "password": password},
    )
    client.post("/api/v1/sessions", json={"email": "log@example.com", "password": "wrong-pass"})
    token = client.cookies.get(SESSION_COOKIE)
    client.get("/api/v1/users/me")
    out = log_stream.getvalue()
    assert out
    assert password not in out
    assert token not in out
    assert "$argon2" not in out


def test_app_reports_installed_version(app: FastAPI) -> None:
    assert app.version == version("turbobid-listing")
    assert app.version != "0.1.0"


def test_nf31_healthz(client):
    """NF-31: GET /healthz returns 200 when the service and database are reachable."""
    resp = client.get("/healthz")
    assert resp.status_code == 200
    assert resp.json() == {"status": "ok"}


def test_nf31_healthz_unhealthy_when_db_down(settings: Settings) -> None:
    """NF-31: GET /healthz returns 503 unhealthy when the database is unreachable."""
    app = create_app(settings, configure_logs=False)
    down = make_engine("postgresql+psycopg://nobody:x@127.0.0.1:1/none")
    # MG-2 needs the database during startup. Simulate the connection failing afterwards.
    try:
        with TestClient(app) as client:
            app.state.sessionmaker = make_sessionmaker(down)
            resp = client.get("/healthz")
    finally:
        down.dispose()
        app.state.engine.dispose()
    assert resp.status_code == 503
    assert _assert_problem(resp)["code"] == "unhealthy"


@pytest.mark.nodb
def test_nf22_refuses_to_start_without_session_secret(monkeypatch):
    """NF-22: the service refuses to start without SESSION_SECRET."""
    monkeypatch.delenv("SESSION_SECRET", raising=False)
    with pytest.raises(SettingsError):
        Settings.from_env()
    with pytest.raises(SettingsError):
        create_app(configure_logs=False)
    monkeypatch.setenv("SESSION_SECRET", "too-short")
    with pytest.raises(SettingsError):
        Settings.from_env()


@pytest.mark.nodb
def test_nf22_api_refuses_to_start_without_bucket_or_region(monkeypatch):
    """NF-22 (spec 003): the API needs FILES_BUCKET and AWS_REGION from settings."""
    monkeypatch.setenv("SESSION_SECRET", "s" * 40)
    monkeypatch.setenv("AWS_REGION", AWS_REGION)
    monkeypatch.delenv("FILES_BUCKET", raising=False)
    with pytest.raises(SettingsError, match="FILES_BUCKET"):
        create_app(configure_logs=False)
    monkeypatch.setenv("FILES_BUCKET", FILES_BUCKET)
    monkeypatch.delenv("AWS_REGION")
    with pytest.raises(SettingsError, match="AWS_REGION"):
        create_app(configure_logs=False)


def test_u7c_secure_cookie_behind_https(settings, add_vehicle):
    """U-7.c: Secure is set when COOKIE_SECURE is on."""
    app = create_app(
        Settings(
            database_url=settings.database_url,
            session_secret=settings.session_secret,
            cookie_secure=True,
            files_bucket=settings.files_bucket,
            aws_region=settings.aws_region,
            address_hash_salt=settings.address_hash_salt,
        ),
        configure_logs=False,
    )
    with TestClient(app, base_url="https://testserver") as c:
        resp = c.post(
            "/api/v1/users",
            json={"email": "s@example.com", "display_name": "Sec", "password": "12345678"},
        )
    assert "secure" in resp.headers["set-cookie"].lower()
    app.state.engine.dispose()


def test_ac26_no_translated_sentences(client, add_vehicle):
    """AC-26 / I-6: errors carry a code; detail is plain English for developers only."""
    add_vehicle()
    sign_up(client)
    create_listing(client)
    samples = [
        client.post("/api/v1/listings", json=listing_body("7654321")),
        client.post("/api/v1/listings", json=listing_body("12")),
        client.get("/api/v1/listings/00000000-0000-0000-0000-000000000000"),
        client.patch("/api/v1/users/me", json={"locale": "fr"}),
    ]
    for resp in samples:
        body = resp.json()
        assert re.fullmatch(r"[a-z_]+", body["code"])
        assert body["detail"].isascii()
        assert body["title"].isascii()
        assert not re.search(r"[֐-׿]", resp.text)  # no Hebrew in error bodies
