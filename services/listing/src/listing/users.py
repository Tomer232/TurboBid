"""Users and sessions: sign-up, sign-in, the current session (ADR 015), sign-out, me
(U-1 to U-7, I-2), and a user's contact details for the worker (spec 009 NA-4). Google
sign-in is in google_sign_in, the return to a protected action in return_intents."""

from __future__ import annotations

import uuid

from fastapi import APIRouter, Request, Response
from sqlalchemy import select
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.orm import Session
from tb_common.errors import ProblemError
from tb_common.openapi import errors
from tb_common.request_id import get_request_id

from listing.auth import (
    DB,
    CurrentUser,
    OptionalUser,
    clear_session_cookie,
    hash_password,
    set_session_cookie,
    verify_password,
)
from listing.guest_quota import keep_guest_cookie
from listing.handoff import browser_key
from listing.listings import add_event, utcnow
from listing.models import User
from listing.return_intents import claim_return_intent, forget_return_intents
from listing.schemas import (
    CurrentSessionOut,
    SignInIn,
    SignUpIn,
    UserContactOut,
    UserMeOut,
    UserOut,
    UserPatchIn,
)

router = APIRouter(tags=["users"])
internal_router = APIRouter(tags=["internal"])

USER_CREATED = "user.created"
GOOGLE_SIGN_IN_HEADER = "X-Google-Sign-In"


def register_user(
    db: Session, *, email: str, display_name: str, password_hash: str | None, locale: str
) -> User | None:
    """Inserts a new user, or returns None when the address is taken, including by a
    registration that committed after the caller's own check. A taken address is an
    expected answer, so it is settled in the insert rather than raised as a database error,
    which the server would log with the address in it."""
    return db.scalar(
        insert(User)
        .values(
            id=uuid.uuid4(),
            email=email,
            display_name=display_name,
            password_hash=password_hash,
            locale=locale,
        )
        .on_conflict_do_nothing(index_elements=[User.email])
        .returning(User)
    )


def user_out(user: User) -> UserOut:
    return UserOut(
        id=user.id, display_name=user.display_name, locale=user.locale, created_at=user.created_at
    )


@router.post(
    "/users",
    status_code=201,
    response_model=UserOut,
    responses=errors((409, "email_taken"), (422, "validation_error")),
)
def sign_up(body: SignUpIn, request: Request, response: Response, db: DB) -> UserOut:
    if db.scalar(select(User.id).where(User.email == body.email)) is not None:
        raise _email_taken()
    user = register_user(
        db,
        email=body.email,
        display_name=body.display_name,
        password_hash=hash_password(body.password),
        locale=body.locale,
    )
    if user is None:  # the address was taken since the check above
        raise _email_taken()
    # Spec 009 NA-1: the worker subscribes the new address to email notifications.
    add_event(db, USER_CREATED, {"user_id": str(user.id), "request_id": get_request_id()}, utcnow())
    claim_return_intent(db, request, user.id)
    db.commit()
    set_session_cookie(request, response, user.id)
    return user_out(user)


def _email_taken() -> ProblemError:
    return ProblemError(409, "email_taken", "An account with this email exists.")


@router.post(
    "/sessions",
    response_model=UserOut,
    responses=errors((401, "invalid_credentials"), (422, "validation_error")),
)
def sign_in(body: SignInIn, request: Request, response: Response, db: DB) -> UserOut:
    email = body.email.strip().lower()
    user = db.scalar(select(User).where(User.email == email))
    if not verify_password(user.password_hash if user else None, body.password) or user is None:
        raise ProblemError(401, "invalid_credentials", "Email or password is wrong.")
    claim_return_intent(db, request, user.id)
    db.commit()
    set_session_cookie(request, response, user.id)
    return user_out(user)


@router.get(
    "/sessions/current",
    response_model=CurrentSessionOut,
    responses={
        200: {
            "headers": {
                GOOGLE_SIGN_IN_HEADER: {
                    "description": (
                        "Whether Continue with Google is configured, so the page can skip it "
                        "without a failing request. Email sign-in works either way."
                    ),
                    "schema": {"type": "string", "enum": ["enabled", "disabled"]},
                }
            }
        }
    },
)
def current_session(
    visitor: OptionalUser, request: Request, response: Response
) -> CurrentSessionOut:
    """ADR 015: the browser's one session check. Always 200: the user for a valid session,
    otherwise null and a guest cookie that only names a quota bucket (056 Demo A)."""
    response.headers["Cache-Control"] = "private, no-store"
    google_on = bool(request.app.state.settings.google_client_id)
    response.headers[GOOGLE_SIGN_IN_HEADER] = "enabled" if google_on else "disabled"
    if visitor is not None:
        return CurrentSessionOut(user=user_out(visitor))
    keep_guest_cookie(request, response)
    return CurrentSessionOut(user=None)


@router.delete("/sessions/current", status_code=204, responses=errors((401, "not_authenticated")))
def sign_out(user: CurrentUser, request: Request, db: DB) -> Response:
    """056 Demo B: an action kept for after sign-in never outlives the session."""
    key = browser_key(request)
    if key is not None:
        forget_return_intents(db, key)
        db.commit()
    response = Response(status_code=204)
    clear_session_cookie(request, response)
    return response


@router.get("/users/me", response_model=UserMeOut, responses=errors((401, "not_authenticated")))
def me(user: CurrentUser) -> UserMeOut:
    return UserMeOut(**user_out(user).model_dump(), email=user.email)


@router.patch(
    "/users/me",
    response_model=UserOut,
    responses=errors((401, "not_authenticated"), (422, "validation_error")),
)
def patch_me(body: UserPatchIn, user: CurrentUser, db: DB) -> UserOut:
    user.locale = body.locale
    db.commit()
    return user_out(user)


@internal_router.get(
    "/users/{user_id}", response_model=UserContactOut, responses=errors((404, "user_not_found"))
)
def user_contact(user_id: uuid.UUID, db: DB) -> UserContactOut:
    """NA-4: the only route besides GET /users/me that returns an email (AC-3)."""
    user = db.get(User, user_id)
    if user is None:
        raise ProblemError(404, "user_not_found", "No such user.")
    return UserContactOut(id=user.id, email=user.email, display_name=user.display_name)
