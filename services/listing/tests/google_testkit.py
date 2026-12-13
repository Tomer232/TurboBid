"""A stand-in for Google in the 056 Demo B tests: local RSA keys, a key set served through a
mocked HTTP transport, and ID tokens signed like Google's. Nothing leaves the machine."""

from __future__ import annotations

import json
import time
import uuid
from dataclasses import dataclass, field
from typing import Any

import httpx
import jwt
from cryptography.hazmat.primitives.asymmetric import rsa
from fastapi.testclient import TestClient
from jwt.algorithms import RSAAlgorithm

CLIENT_ID = "test-client.apps.googleusercontent.com"
SITE_ORIGIN = "http://localhost:3000"  # Settings.site_base_url's default
ORIGIN = {"Origin": SITE_ORIGIN}
JWKS_URL = "https://keys.example.test/certs"


@dataclass
class SigningKey:
    key_id: str
    private_key: rsa.RSAPrivateKey = field(
        default_factory=lambda: rsa.generate_private_key(public_exponent=65537, key_size=2048)
    )

    def public_jwk(self) -> dict[str, Any]:
        jwk = json.loads(RSAAlgorithm.to_jwk(self.private_key.public_key()))
        return {**jwk, "kid": self.key_id, "alg": "RS256", "use": "sig"}


class FakeGoogle:
    """Serves the current key set, counts fetches and can fail like an outage."""

    def __init__(self) -> None:
        self.keys = [SigningKey("key-1")]
        self.fetches = 0
        self.down = False
        self.max_age = 3600
        self.seconds = 0.0  # the key cache's clock, moved by hand

    def clock(self) -> float:
        return self.seconds

    def transport(self) -> httpx.MockTransport:
        return httpx.MockTransport(self._handle)

    def _handle(self, request: httpx.Request) -> httpx.Response:
        assert str(request.url) == JWKS_URL
        self.fetches += 1
        if self.down:
            return httpx.Response(503)
        return httpx.Response(
            200,
            json={"keys": [key.public_jwk() for key in self.keys]},
            headers={"Cache-Control": f"public, max-age={self.max_age}"},
        )

    def rotate(self) -> SigningKey:
        """Google publishes a new key and drops the old one."""
        new = SigningKey(f"key-{uuid.uuid4().hex[:6]}")
        self.keys = [new]
        return new

    def credential(
        self,
        nonce: str,
        *,
        subject: str = "google-subject-1",
        email: str = "dana.google@example.com",
        signing_key: SigningKey | None = None,
        **overrides: Any,
    ) -> str:
        now = int(time.time())
        claims: dict[str, Any] = {
            "iss": "https://accounts.google.com",
            "aud": CLIENT_ID,
            "sub": subject,
            "email": email,
            "email_verified": True,
            "name": "Dana Levi",
            "given_name": "Dana",
            "iat": now,
            "exp": now + 3600,
            "nonce": nonce,
        }
        claims.update(overrides)
        claims = {name: value for name, value in claims.items() if value is not None}
        key = signing_key or self.keys[0]
        return jwt.encode(claims, key.private_key, algorithm="RS256", headers={"kid": key.key_id})


def start_challenge(
    client: TestClient, locale: str = "he", purpose: str = "sign_in"
) -> dict[str, Any]:
    resp = client.post(
        "/api/v1/sessions/google/challenges",
        json={"locale": locale, "purpose": purpose},
        headers=ORIGIN,
    )
    assert resp.status_code == 201, resp.text
    return resp.json()


def post_credential(
    client: TestClient,
    challenge: dict[str, Any],
    credential: str,
    locale: str = "he",
    path: str = "/api/v1/sessions/google",
) -> httpx.Response:
    return client.post(
        path,
        json={
            "challenge_id": challenge["challenge_id"],
            "credential": credential,
            "locale": locale,
        },
        headers=ORIGIN,
    )


def sign_in_with_google(
    client: TestClient, google: FakeGoogle, locale: str = "he", **claims: Any
) -> httpx.Response:
    challenge = start_challenge(client, locale)
    return post_credential(
        client, challenge, google.credential(challenge["nonce"], **claims), locale
    )
