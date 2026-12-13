"""Who a signed-out visitor is, and how much they may ask for (056 Demo A, ADR 015).

A guest is known by a signed `tb_guest` cookie that names a random id and nothing else: it
grants no account access and has no user row. A request without a valid cookie is counted
under its address instead, so clearing cookies never escapes a limit. Every accepted guest
request is one `GuestQuotaEvent` row, counted over a rolling hour at three levels:

- the guest (or the address, without a cookie): searches with watch parses, private
  questions and plate lookups, each with its own allowance;
- the address, across all its guests: model requests and plate lookups;
- all guests together: model requests.

Signed-in users keep their own account limits and are never counted here.
"""

from __future__ import annotations

import base64
import binascii
import hashlib
import hmac
import logging
import secrets
import time
from dataclasses import dataclass
from datetime import datetime, timedelta
from enum import StrEnum

from fastapi import Request, Response
from sqlalchemy import ColumnElement, and_, delete, select
from sqlalchemy.orm import Session

from listing.models import GuestQuotaEvent
from listing.rate_limit import RATE_LIMIT_WINDOW, hourly_limit_wait, lock_requester, rate_limited
from listing.settings import Settings

log = logging.getLogger("listing.guest_quota")

GUEST_COOKIE = "tb_guest"
GUEST_SESSION_TTL_SECONDS = 12 * 3600
_FORMAT_VERSION = "g1"
_MAX_TOKEN_LENGTH = 256
# Rows outlive the hour they are counted in by this much, then go (056 A: under 24 h).
RETENTION = RATE_LIMIT_WINDOW + timedelta(hours=1)
# Each reservation deletes at most this many expired rows, so cleanup never grows a request.
CLEANUP_BATCH = 200


class Purpose(StrEnum):
    search = "search"
    watch = "watch"  # Demo I: a one-question watch is parsed by the find model
    question = "question"  # Demo D: a private guest answer
    plate = "plate"


MODEL_PURPOSES = ("search", "watch", "question")
# The guest's own allowance each purpose draws from: a watch parse is a search.
GUEST_ALLOWANCE_PURPOSES = {
    Purpose.search: ("search", "watch"),
    Purpose.watch: ("search", "watch"),
    Purpose.question: ("question",),
    Purpose.plate: ("plate",),
}


# ---------- the guest cookie ----------


def _b64e(raw: bytes) -> str:
    return base64.urlsafe_b64encode(raw).rstrip(b"=").decode("ascii")


class GuestTokens:
    """`g1.<random id>.<expiry>.<signature>`, signed with a key derived from the session
    secret for this purpose only, so a guest token can never verify as a session."""

    def __init__(self, session_secret: str) -> None:
        self._key = hmac.new(
            session_secret.encode("utf-8"), b"turbobid guest quota v1", hashlib.sha256
        ).digest()

    def _sign(self, signed_part: str) -> str:
        return _b64e(hmac.new(self._key, signed_part.encode("ascii"), hashlib.sha256).digest())

    def issue(self, now: float | None = None) -> str:
        expires_at = int(now if now is not None else time.time()) + GUEST_SESSION_TTL_SECONDS
        signed_part = f"{_FORMAT_VERSION}.{_b64e(secrets.token_bytes(16))}.{expires_at}"
        return f"{signed_part}.{self._sign(signed_part)}"

    def guest_id(self, token: str | None, now: float | None = None) -> str | None:
        """The id in a valid token; None for a missing, tampered or expired one."""
        if not token or len(token) > _MAX_TOKEN_LENGTH:
            return None
        parts = token.split(".")
        if len(parts) != 4 or parts[0] != _FORMAT_VERSION:
            return None
        signed_part = ".".join(parts[:3])
        if not hmac.compare_digest(self._sign(signed_part), parts[3]):
            return None
        try:
            expires_at = int(parts[2])
            base64.urlsafe_b64decode(parts[1] + "=" * (-len(parts[1]) % 4))
        except (ValueError, binascii.Error):
            return None
        if expires_at <= int(now if now is not None else time.time()):
            return None
        return parts[1]


def keep_guest_cookie(request: Request, response: Response) -> None:
    """ADR 015: reuse a valid guest cookie, otherwise issue a new one."""
    tokens: GuestTokens = request.app.state.guest_tokens
    if tokens.guest_id(request.cookies.get(GUEST_COOKIE)) is not None:
        return
    response.set_cookie(
        GUEST_COOKIE,
        tokens.issue(),
        max_age=GUEST_SESSION_TTL_SECONDS,
        httponly=True,
        samesite="lax",
        secure=request.app.state.settings.cookie_secure,
        path="/",
    )


# ---------- the address and the keys ----------


def client_address(request: Request) -> str:
    """Caddy, the one proxy in front of the service, appends the address it saw to
    X-Forwarded-For. Anything to the left of that entry was sent by the client and is never
    trusted. Without the header (a local run, no proxy) the peer's own address is used."""
    forwarded = request.headers.get("x-forwarded-for")
    if forwarded:
        return forwarded.split(",")[-1].strip()
    return request.client.host if request.client else ""


def address_hash(address: str, salt: str) -> str:
    """FB-1: only this is stored, never the address itself."""
    return hashlib.sha256(f"{salt}{address}".encode()).hexdigest()


@dataclass(frozen=True)
class GuestKeys:
    guest_key: str
    address_key: str
    has_cookie: bool


def guest_keys(request: Request) -> GuestKeys:
    """The salted keys a signed-out request is counted under. Without a valid cookie the
    guest key is derived from the address, so all such requests share one allowance."""
    salt: str = request.app.state.settings.address_hash_salt
    tokens: GuestTokens = request.app.state.guest_tokens
    address = client_address(request)
    guest_id = tokens.guest_id(request.cookies.get(GUEST_COOKIE))
    if guest_id is not None:
        guest_key = address_hash(f"guest:{guest_id}", salt)
    else:
        guest_key = address_hash(f"address-fallback:{address}", salt)
    return GuestKeys(
        guest_key=guest_key,
        address_key=address_hash(address, salt),
        has_cookie=guest_id is not None,
    )


# ---------- the limits ----------


@dataclass(frozen=True)
class GuestLimits:
    searches: int
    questions: int
    plate_lookups: int
    address_model_requests: int
    address_plate_lookups: int
    all_guest_model_requests: int

    @classmethod
    def from_settings(cls, settings: Settings) -> GuestLimits:
        return cls(
            searches=settings.guest_searches_per_hour,
            questions=settings.guest_questions_per_hour,
            plate_lookups=settings.guest_plate_lookups_per_hour,
            address_model_requests=settings.address_guest_model_requests_per_hour,
            address_plate_lookups=settings.address_plate_lookups_per_hour,
            all_guest_model_requests=settings.all_guest_model_requests_per_hour,
        )

    def guest_allowance(self, purpose: Purpose) -> int:
        if purpose is Purpose.question:
            return self.questions
        if purpose is Purpose.plate:
            return self.plate_lookups
        return self.searches


@dataclass(frozen=True)
class Scope:
    """One limit a request is checked against: its name for logs, its lock and its rows."""

    name: str
    lock_key: str
    counted_by: ColumnElement[bool]
    limit: int


def scopes_for(keys: GuestKeys, purpose: Purpose, limits: GuestLimits) -> list[Scope]:
    """Narrowest first. Every caller takes the locks in this order, so they never deadlock."""
    events = GuestQuotaEvent
    model = purpose in MODEL_PURPOSES
    same_kind = events.purpose.in_(MODEL_PURPOSES) if model else events.purpose == "plate"
    scopes = [
        Scope(
            "guest",
            f"guest:{keys.guest_key}",
            and_(
                events.guest_key == keys.guest_key,
                events.purpose.in_(GUEST_ALLOWANCE_PURPOSES[purpose]),
            ),
            limits.guest_allowance(purpose),
        ),
        Scope(
            "address",
            f"guest-address:{keys.address_key}",
            and_(events.address_key == keys.address_key, same_kind),
            limits.address_model_requests if model else limits.address_plate_lookups,
        ),
    ]
    if model:
        scopes.append(Scope("all_guests", "all-guests", same_kind, limits.all_guest_model_requests))
    return scopes


def reserve(
    db: Session, keys: GuestKeys, purpose: Purpose, now: datetime, limits: GuestLimits
) -> None:
    """Count one guest request, or refuse it with 429 and the longest wait among the full
    limits. Locks, counts and adds the row in the caller's transaction; the caller commits
    before any model work, so a refused request never reaches a model and concurrent
    requests never share a last slot."""
    scopes = scopes_for(keys, purpose, limits)
    for scope in scopes:
        lock_requester(db, scope.lock_key)
    waits = {}
    for scope in scopes:
        wait = hourly_limit_wait(db, GuestQuotaEvent.created_at, scope.counted_by, now, scope.limit)
        if wait is not None:
            waits[scope.name] = wait
    if waits:
        longest = max(waits.values())
        log.info(
            "guest quota refused",
            extra={
                "purpose": purpose.value,
                "full": sorted(waits),
                "retry_after_seconds": round(longest.total_seconds()),
                "cookie": keys.has_cookie,
            },
        )
        raise rate_limited(longest, "Too many requests from this visitor. Try again later.")
    forget_expired(db, now)
    db.add(
        GuestQuotaEvent(
            purpose=purpose.value,
            guest_key=keys.guest_key,
            address_key=keys.address_key,
            created_at=now,
        )
    )
    log.info("guest quota accepted", extra={"purpose": purpose.value, "cookie": keys.has_cookie})


def forget_expired(db: Session, now: datetime) -> None:
    """Delete a bounded batch of rows no limit can count any more."""
    expired = (
        select(GuestQuotaEvent.id)
        .where(GuestQuotaEvent.created_at < now - RETENTION)
        .order_by(GuestQuotaEvent.created_at)
        .limit(CLEANUP_BATCH)
    )
    db.execute(
        delete(GuestQuotaEvent)
        .where(GuestQuotaEvent.id.in_(expired.scalar_subquery()))
        .execution_options(synchronize_session=False)
    )
