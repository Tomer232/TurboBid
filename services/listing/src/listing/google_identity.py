"""Verifying a Google ID token (056 Demo B), following Google's server-side guidance: the
signature against Google's published keys, the issuer, the audience, the lifetime, the
nonce this service issued and a verified email. The stable subject is the identity.

The token itself is never logged or stored."""

from __future__ import annotations

import hmac
import re
import threading
import time
from collections.abc import Callable
from dataclasses import dataclass
from typing import Any

import httpx
import jwt

from listing.handoff import hash_secret
from listing.schemas import normalized_email

GOOGLE_ISSUERS = ("accounts.google.com", "https://accounts.google.com")
ALGORITHM = "RS256"
CLOCK_SKEW_SECONDS = 60
DEFAULT_KEYS_LIFETIME_SECONDS = 3600
# An unknown key ID may mean Google rotated its keys, so the set is fetched again, but not
# more often than this: a stream of made-up key IDs must not become a stream of requests.
MIN_REFRESH_INTERVAL_SECONDS = 10
KEYS_TIMEOUT_SECONDS = 5
_MAX_AGE = re.compile(r"max-age=(\d+)")


class InvalidCredential(Exception):
    """The credential is not a valid Google ID token for this service and attempt."""


class ProviderUnavailable(Exception):
    """Google's keys could not be fetched, so no credential can be checked right now."""


@dataclass(frozen=True)
class GoogleIdentity:
    subject: str
    email: str
    name: str | None
    given_name: str | None


class GoogleKeys:
    """Google's public signing keys, cached for as long as Google's Cache-Control allows."""

    def __init__(
        self,
        jwks_url: str,
        transport: httpx.BaseTransport | None = None,
        clock: Callable[[], float] = time.monotonic,
    ) -> None:
        self._jwks_url = jwks_url
        self._client = httpx.Client(timeout=KEYS_TIMEOUT_SECONDS, transport=transport)
        self._clock = clock
        self._lock = threading.Lock()
        self._keys: dict[str, Any] = {}
        self._fresh_until = 0.0
        self._fetched_at: float | None = None

    def key_for(self, key_id: str) -> Any:
        with self._lock:
            now = self._clock()
            if now >= self._fresh_until or (key_id not in self._keys and self._may_refresh(now)):
                self._refresh(now)
            key = self._keys.get(key_id)
        if key is None:
            raise InvalidCredential("unknown signing key")
        return key

    def _may_refresh(self, now: float) -> bool:
        return self._fetched_at is None or now - self._fetched_at >= MIN_REFRESH_INTERVAL_SECONDS

    def _refresh(self, now: float) -> None:
        try:
            response = self._client.get(self._jwks_url)
            response.raise_for_status()
            key_set = jwt.PyJWKSet.from_dict(response.json())
        except (httpx.HTTPError, ValueError, jwt.PyJWTError) as exc:
            if self._keys and now < self._fresh_until:
                return  # keep the keys still in date
            raise ProviderUnavailable("Google's signing keys could not be fetched") from exc
        self._keys = {jwk.key_id: jwk.key for jwk in key_set.keys if jwk.key_id}
        self._fetched_at = now
        self._fresh_until = now + _lifetime(response.headers.get("Cache-Control", ""))

    def close(self) -> None:
        self._client.close()


def _lifetime(cache_control: str) -> int:
    match = _MAX_AGE.search(cache_control)
    return int(match.group(1)) if match else DEFAULT_KEYS_LIFETIME_SECONDS


def verify_google_credential(
    credential: str, *, keys: GoogleKeys, client_id: str, nonce_hash: str
) -> GoogleIdentity:
    """The identity in `credential`, or InvalidCredential for anything that fails a check."""
    try:
        header = jwt.get_unverified_header(credential)
    except jwt.PyJWTError as exc:
        raise InvalidCredential("malformed token") from exc
    key_id = header.get("kid")
    if header.get("alg") != ALGORITHM or not isinstance(key_id, str):
        raise InvalidCredential("unexpected token header")
    try:
        claims = jwt.decode(
            credential,
            keys.key_for(key_id),
            algorithms=[ALGORITHM],
            audience=client_id,
            issuer=GOOGLE_ISSUERS,
            leeway=CLOCK_SKEW_SECONDS,
            options={"require": ["iss", "aud", "exp", "iat", "sub"]},
        )
    except jwt.PyJWTError as exc:
        raise InvalidCredential("token failed verification") from exc
    return _identity(claims, nonce_hash)


def _identity(claims: dict[str, Any], nonce_hash: str) -> GoogleIdentity:
    nonce = claims.get("nonce")
    if not isinstance(nonce, str) or not hmac.compare_digest(hash_secret(nonce), nonce_hash):
        raise InvalidCredential("nonce mismatch")
    subject, email = claims.get("sub"), claims.get("email")
    if not isinstance(subject, str) or not subject or len(subject) > 255:
        raise InvalidCredential("missing subject")
    # Google sends a boolean; older tokens sent the string "true".
    if not isinstance(email, str) or claims.get("email_verified") not in (True, "true"):
        raise InvalidCredential("no verified email")
    usable_email = normalized_email(email)
    if usable_email is None:
        raise InvalidCredential("unusable email")
    return GoogleIdentity(
        subject=subject,
        email=usable_email,
        name=_text_claim(claims, "name"),
        given_name=_text_claim(claims, "given_name"),
    )


def _text_claim(claims: dict[str, Any], name: str) -> str | None:
    value = claims.get(name)
    return value if isinstance(value, str) else None
