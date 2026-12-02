"""Passwords (argon2id) and the session cookie (U-7)."""

from __future__ import annotations

import uuid
from typing import Annotated

from argon2 import PasswordHasher
from argon2.exceptions import InvalidHashError, VerificationError
from fastapi import Depends, Request, Response
from sqlalchemy.orm import Session
from tb_common.errors import ProblemError
from tb_common.session import SESSION_COOKIE, SessionCodec

from listing.db import get_db
from listing.models import User

_hasher = PasswordHasher()  # argon2id with the library's recommended parameters
# Verified against when the email is unknown, so both failures take the same time (U-7.d).
_DUMMY_HASH = _hasher.hash("not-a-real-password-used-for-timing-only")


def hash_password(password: str) -> str:
    return _hasher.hash(password)


def verify_password(password_hash: str | None, password: str) -> bool:
    try:
        return _hasher.verify(password_hash or _DUMMY_HASH, password) and bool(password_hash)
    except (VerificationError, InvalidHashError):
        return False


def set_session_cookie(request: Request, response: Response, user_id: uuid.UUID) -> None:
    codec: SessionCodec = request.app.state.session_codec
    token, _expires_at = codec.issue(user_id)
    response.set_cookie(
        SESSION_COOKIE,
        token,
        max_age=codec.ttl_seconds,
        httponly=True,
        samesite="lax",
        secure=request.app.state.settings.cookie_secure,
        path="/",
    )


def clear_session_cookie(request: Request, response: Response) -> None:
    response.delete_cookie(
        SESSION_COOKIE,
        path="/",
        httponly=True,
        samesite="lax",
        secure=request.app.state.settings.cookie_secure,
    )


def _user_from_cookie(request: Request, db: Session) -> User | None:
    codec: SessionCodec = request.app.state.session_codec
    claims = codec.verify(request.cookies.get(SESSION_COOKIE))
    if claims is None:
        return None
    return db.get(User, claims.user_id)


def current_user(request: Request, db: Annotated[Session, Depends(get_db)]) -> User:
    user = _user_from_cookie(request, db)
    if user is None:
        raise ProblemError(401, "not_authenticated", "A valid session is required.")
    return user


def optional_user(request: Request, db: Annotated[Session, Depends(get_db)]) -> User | None:
    return _user_from_cookie(request, db)


CurrentUser = Annotated[User, Depends(current_user)]
OptionalUser = Annotated[User | None, Depends(optional_user)]
DB = Annotated[Session, Depends(get_db)]
