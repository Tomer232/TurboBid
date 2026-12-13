"""Continue with Google (056 Demo B: AUTH-1, AUTH-3, U-2 to U-7).

The browser first asks for a challenge: a single-use nonce bound to this browser and its
language. Google's button returns a credential carrying that nonce, and the browser posts
both here. A verified credential signs in the user mapped to its stable subject, or
registers a new one. A matching email alone never grants an existing account: its owner
signs in the usual way and links Google explicitly.

Signing in changes nothing but the session: no account language, listing, bid or
notification is written."""

from __future__ import annotations

import logging
import uuid
from datetime import datetime, timedelta

from fastapi import APIRouter, Request, Response
from sqlalchemy import Select, delete, func, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session
from tb_common.errors import ProblemError
from tb_common.openapi import errors
from tb_common.request_id import get_request_id

from listing.auth import DB, CurrentUser, OptionalUser, set_session_cookie
from listing.google_identity import (
    GoogleIdentity,
    InvalidCredential,
    ProviderUnavailable,
    verify_google_credential,
)
from listing.handoff import (
    browser_key,
    ensure_browser_key,
    hash_secret,
    new_secret,
    require_site_origin,
)
from listing.listings import add_event, utcnow
from listing.models import SignInChallenge, User, UserIdentity
from listing.return_intents import claim_return_intent
from listing.schemas import GoogleChallengeIn, GoogleChallengeOut, GoogleCredentialIn, UserOut
from listing.users import USER_CREATED, user_out

router = APIRouter(tags=["users"])
logger = logging.getLogger(__name__)

PROVIDER = "google"
CHALLENGE_LIFETIME = timedelta(minutes=10)
PROVIDER_RETRY_AFTER_SECONDS = 30
DISPLAY_NAME_MIN, DISPLAY_NAME_MAX = 2, 40
# Used only when Google sends no usable name; never the email (U-6.a).
FALLBACK_DISPLAY_NAME = {"he": "משתמש TurboBid", "en": "TurboBid member"}


def _sign_in_failed() -> ProblemError:
    return ProblemError(401, "google_sign_in_failed", "Google sign-in did not succeed.")


def _client_id(request: Request) -> str:
    client_id: str | None = request.app.state.settings.google_client_id
    if not client_id:
        raise ProblemError(503, "provider_unavailable", "Google sign-in is not available.")
    return client_id


@router.post(
    "/sessions/google/challenges",
    status_code=201,
    response_model=GoogleChallengeOut,
    responses=errors(
        (401, "not_authenticated"),
        (403, "origin_rejected"),
        (422, "validation_error"),
        (503, "provider_unavailable"),
    ),
)
def start_google_sign_in(
    body: GoogleChallengeIn, request: Request, response: Response, visitor: OptionalUser, db: DB
) -> GoogleChallengeOut:
    require_site_origin(request)
    client_id = _client_id(request)
    if body.purpose == "link" and visitor is None:
        raise ProblemError(401, "not_authenticated", "A valid session is required.")
    now: datetime = request.app.state.clock()
    db.execute(delete(SignInChallenge).where(SignInChallenge.expires_at <= now))
    nonce = new_secret()
    challenge = SignInChallenge(
        id=uuid.uuid4(),
        purpose=body.purpose,
        browser_key=ensure_browser_key(request, response),
        nonce_hash=hash_secret(nonce),
        locale=body.locale,
        user_id=visitor.id if body.purpose == "link" and visitor else None,
        expires_at=now + CHALLENGE_LIFETIME,
    )
    db.add(challenge)
    db.commit()
    return GoogleChallengeOut(
        challenge_id=challenge.id, nonce=nonce, client_id=client_id, expires_at=challenge.expires_at
    )


@router.post(
    "/sessions/google",
    response_model=UserOut,
    responses=errors(
        (401, "google_sign_in_failed"),
        (403, "origin_rejected"),
        (409, "account_link_required"),
        (422, "validation_error"),
        (503, "provider_unavailable"),
    ),
)
def sign_in_with_google(
    body: GoogleCredentialIn, request: Request, response: Response, db: DB
) -> UserOut:
    require_site_origin(request)
    client_id = _client_id(request)
    nonce_hash = _redeem_challenge(db, request, body, purpose="sign_in", user_id=None)
    identity = _verified_identity(request, body.credential, client_id, nonce_hash)
    user = _account_for(db, identity, body.locale)
    claim_return_intent(db, request, user.id)
    db.commit()
    set_session_cookie(request, response, user.id)
    return user_out(user)


@router.post(
    "/users/me/identities/google",
    response_model=UserOut,
    responses=errors(
        (401, "not_authenticated"),
        (401, "google_sign_in_failed"),
        (403, "origin_rejected"),
        (409, "identity_taken"),
        (409, "identity_already_linked"),
        (422, "validation_error"),
        (503, "provider_unavailable"),
    ),
)
def link_google(body: GoogleCredentialIn, request: Request, user: CurrentUser, db: DB) -> UserOut:
    """The signed-in owner adds Google to their account, proving both sides at once."""
    require_site_origin(request)
    client_id = _client_id(request)
    nonce_hash = _redeem_challenge(db, request, body, purpose="link", user_id=user.id)
    identity = _verified_identity(request, body.credential, client_id, nonce_hash)
    _lock_subject(db, identity.subject)
    linked_to = db.scalar(_user_id_for(identity.subject))
    if linked_to == user.id:
        db.commit()
        return user_out(user)
    if linked_to is not None:
        raise ProblemError(409, "identity_taken", "This Google account belongs to another user.")
    db.add(
        UserIdentity(
            provider=PROVIDER,
            subject=identity.subject,
            user_id=user.id,
            created_at=utcnow(),
        )
    )
    try:
        db.commit()
    except IntegrityError as exc:  # the account already has a different Google identity
        db.rollback()
        raise ProblemError(
            409, "identity_already_linked", "This account is linked to another Google account."
        ) from exc
    return user_out(user)


def _redeem_challenge(
    db: Session,
    request: Request,
    body: GoogleCredentialIn,
    *,
    purpose: str,
    user_id: uuid.UUID | None,
) -> str:
    """Spend the challenge, whatever happens next: it works once, in the browser, language
    and account it was made for, before it expires. Returns its nonce hash."""
    key = browser_key(request)
    if key is None:
        raise _sign_in_failed()
    nonce_hash = db.scalar(
        delete(SignInChallenge)
        .where(
            SignInChallenge.id == body.challenge_id,
            SignInChallenge.browser_key == key,
            SignInChallenge.purpose == purpose,
            SignInChallenge.locale == body.locale,
            SignInChallenge.user_id.is_not_distinct_from(user_id),
            SignInChallenge.expires_at > request.app.state.clock(),
        )
        .returning(SignInChallenge.nonce_hash)
    )
    db.commit()
    if nonce_hash is None:
        raise _sign_in_failed()
    return nonce_hash


def _verified_identity(
    request: Request, credential: str, client_id: str, nonce_hash: str
) -> GoogleIdentity:
    try:
        return verify_google_credential(
            credential,
            keys=request.app.state.google_keys,
            client_id=client_id,
            nonce_hash=nonce_hash,
        )
    except InvalidCredential as exc:
        # The reason is a fixed phrase; the credential itself is never logged.
        logger.info("google credential rejected", extra={"reason": str(exc)})
        raise _sign_in_failed() from None
    except ProviderUnavailable:
        logger.warning("google signing keys unavailable")
        raise ProblemError(
            503,
            "provider_unavailable",
            "Google sign-in is not available right now.",
            headers={"Retry-After": str(PROVIDER_RETRY_AFTER_SECONDS)},
        ) from None


def _user_id_for(subject: str) -> Select[tuple[uuid.UUID]]:
    return select(UserIdentity.user_id).where(
        UserIdentity.provider == PROVIDER, UserIdentity.subject == subject
    )


def _lock_subject(db: Session, subject: str) -> None:
    """Two first sign-ins with one Google account wait for each other here, so exactly one
    registers and the other signs in to the same user."""
    db.execute(select(func.pg_advisory_xact_lock(func.hashtextextended(f"google:{subject}", 0))))


def _account_for(db: Session, identity: GoogleIdentity, locale: str) -> User:
    """The user this Google identity belongs to, registering one on the first sign-in."""
    _lock_subject(db, identity.subject)
    user_id = db.scalar(_user_id_for(identity.subject))
    if user_id is not None:
        db.commit()
        user = db.get(User, user_id)
        assert user is not None  # the identity row cascades away with its user
        return user
    if db.scalar(select(User.id).where(User.email == identity.email)) is not None:
        raise _link_required()
    user = User(
        id=uuid.uuid4(),
        email=identity.email,
        display_name=display_name_for(identity, locale),
        password_hash=None,
        locale=locale,
    )
    now = utcnow()
    db.add(user)
    try:
        # Another sign-up, by email or another Google account, may have taken the address
        # since the check above: the insert fails and nothing of this attempt is kept.
        db.flush()
        db.add(
            UserIdentity(
                provider=PROVIDER, subject=identity.subject, user_id=user.id, created_at=now
            )
        )
        # Spec 009 NA-1: the worker subscribes the new address, once, as for an email sign-up.
        add_event(db, USER_CREATED, {"user_id": str(user.id), "request_id": get_request_id()}, now)
        db.commit()
    except IntegrityError:
        db.rollback()
        # Not chained: the database error quotes the address.
        raise _link_required() from None
    db.refresh(user)
    return user


def _link_required() -> ProblemError:
    return ProblemError(
        409,
        "account_link_required",
        "An account with this email exists. Sign in to it, then link Google.",
    )


def display_name_for(identity: GoogleIdentity, locale: str) -> str:
    """Google's name under the sign-up rules (U-7.a), never the email address. A name is
    judged whole, before it is cut to length, so no part of an address can survive."""
    for candidate in (identity.name, identity.given_name):
        name = " ".join((candidate or "").split())
        if "@" in name or not name.isprintable():
            continue
        name = name[:DISPLAY_NAME_MAX].strip()
        if len(name) >= DISPLAY_NAME_MIN:
            return name
    return FALLBACK_DISPLAY_NAME[locale]
