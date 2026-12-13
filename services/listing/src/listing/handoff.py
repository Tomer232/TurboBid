"""The browser a sign-in started in (056 Demo B).

A Google challenge and a return intent belong to the browser that created them: an
HttpOnly cookie holds a random value, and the database keeps only its hash. A request from
another browser, or after the cookie expired, cannot use either. Every write here also
requires the site's own origin, so another site cannot start or finish one."""

from __future__ import annotations

import hashlib
import re
import secrets
from urllib.parse import urlsplit

from fastapi import Request, Response
from tb_common.errors import ProblemError

HANDOFF_COOKIE = "tb_handoff"
HANDOFF_LIFETIME_SECONDS = 10 * 60
_TOKEN_BYTES = 32
_TOKEN = re.compile(r"^[A-Za-z0-9_-]{43}$")


def hash_secret(value: str) -> str:
    """How nonces, handles and the handoff cookie are stored: SHA-256, hex."""
    return hashlib.sha256(value.encode("utf-8")).hexdigest()


def new_secret() -> str:
    return secrets.token_urlsafe(_TOKEN_BYTES)


def browser_key(request: Request) -> str | None:
    """The hash of this browser's handoff cookie, or None without a well-formed one."""
    token = request.cookies.get(HANDOFF_COOKIE)
    if token is None or not _TOKEN.match(token):
        return None
    return hash_secret(token)


def ensure_browser_key(request: Request, response: Response) -> str:
    """This browser's key, issuing the cookie when it has none. Each use renews its
    ten minutes, so it outlives the challenge or intent just made."""
    token = request.cookies.get(HANDOFF_COOKIE)
    if token is None or not _TOKEN.match(token):
        token = new_secret()
    response.set_cookie(
        HANDOFF_COOKIE,
        token,
        max_age=HANDOFF_LIFETIME_SECONDS,
        httponly=True,
        samesite="lax",
        secure=request.app.state.settings.cookie_secure,
        path="/",
    )
    return hash_secret(token)


def require_site_origin(request: Request) -> None:
    """Refuse a write that does not come from a page of this site (CSRF)."""
    site = urlsplit(request.app.state.settings.site_base_url)
    expected = f"{site.scheme}://{site.netloc}".lower()
    if (request.headers.get("origin") or "").lower() != expected:
        raise ProblemError(403, "origin_rejected", "This request must come from the site.")
