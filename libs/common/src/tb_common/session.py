"""Session tokens: issued by listing-service, verified by every service.

Format: ``v1.<payload>.<signature>`` where payload is base64url JSON
``{"uid": "<uuid>", "exp": <unix seconds>}`` and signature is base64url
HMAC-SHA256 over ``v1.<payload>`` with the shared ``SESSION_SECRET``.
"""

from __future__ import annotations

import base64
import binascii
import hashlib
import hmac
import json
import time
import uuid
from dataclasses import dataclass

from tb_common.settings import SettingsError

SESSION_COOKIE = "tb_session"
SESSION_TTL_SECONDS = 7 * 24 * 3600
MIN_SECRET_LENGTH = 32
_VERSION = "v1"


@dataclass(frozen=True)
class SessionClaims:
    user_id: uuid.UUID
    expires_at: int


def _b64e(raw: bytes) -> str:
    return base64.urlsafe_b64encode(raw).rstrip(b"=").decode("ascii")


def _b64d(text: str) -> bytes:
    return base64.urlsafe_b64decode(text + "=" * (-len(text) % 4))


class SessionCodec:
    def __init__(self, secret: str, ttl_seconds: int = SESSION_TTL_SECONDS) -> None:
        if not secret or len(secret) < MIN_SECRET_LENGTH:
            raise SettingsError(
                f"SESSION_SECRET is required and must be at least {MIN_SECRET_LENGTH} characters"
            )
        self._key = secret.encode("utf-8")
        self.ttl_seconds = ttl_seconds

    def _sign(self, signed_part: str) -> str:
        return _b64e(hmac.new(self._key, signed_part.encode("ascii"), hashlib.sha256).digest())

    def issue(self, user_id: uuid.UUID, now: float | None = None) -> tuple[str, int]:
        expires_at = int(now if now is not None else time.time()) + self.ttl_seconds
        payload = _b64e(
            json.dumps({"uid": str(user_id), "exp": expires_at}, separators=(",", ":")).encode()
        )
        signed_part = f"{_VERSION}.{payload}"
        return f"{signed_part}.{self._sign(signed_part)}", expires_at

    def verify(self, token: str | None, now: float | None = None) -> SessionClaims | None:
        """Return the claims, or None for a missing, tampered or expired token."""
        # Issued tokens are pure base64url; non-ASCII cannot be signed or compared.
        if not token or len(token) > 512 or not token.isascii():
            return None
        parts = token.split(".")
        if len(parts) != 3 or parts[0] != _VERSION:
            return None
        signed_part = f"{parts[0]}.{parts[1]}"
        if not hmac.compare_digest(self._sign(signed_part), parts[2]):
            return None
        try:
            data = json.loads(_b64d(parts[1]))
            user_id = uuid.UUID(data["uid"])
            expires_at = int(data["exp"])
        except (ValueError, KeyError, TypeError, binascii.Error):
            return None
        if expires_at <= int(now if now is not None else time.time()):
            return None
        return SessionClaims(user_id=user_id, expires_at=expires_at)
