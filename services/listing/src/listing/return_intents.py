"""The way back to a protected action after signing in (056 Demo B: AUTH-2, AUTH-3).

A guest who chose to sell, bid, publish a question or contact a seller leaves the page to
sign in, by email or with Google. The action's details wait here, not in a URL or in the
browser's storage: the browser keeps only an opaque handle. After signing in, the same
browser redeems the handle once, within ten minutes, and the page puts the action back
in front of the user for review. Nothing is sent on their behalf.

A browser keeps one action at a time. The first account that signs in there owns it; if a
different account signs in before it is redeemed, the action is gone for good, so one
person's draft never reaches another's account.

The destination follows from the action, so no request can name a page elsewhere."""

from __future__ import annotations

import uuid
from datetime import datetime, timedelta
from typing import Any

from fastapi import APIRouter, Request, Response
from sqlalchemy import delete, select
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.orm import Session
from tb_common.errors import ProblemError
from tb_common.openapi import errors

from listing.auth import DB, CurrentUser, OptionalUser
from listing.handoff import (
    browser_key,
    ensure_browser_key,
    hash_secret,
    new_secret,
    require_site_origin,
)
from listing.models import ReturnIntent
from listing.schemas import (
    ReturnIntentCreatedOut,
    ReturnIntentIn,
    ReturnIntentOut,
    ReturnIntentRedeemIn,
)

router = APIRouter(tags=["users"])

INTENT_LIFETIME = timedelta(minutes=10)


def destination_of(payload: dict[str, Any]) -> str:
    """Selling starts from the home chat; every other action from its car's page."""
    if payload["action"] == "sell":
        return "/"
    return f"/listings/{payload['listing_id']}"


@router.post(
    "/sessions/return-intents",
    status_code=201,
    response_model=ReturnIntentCreatedOut,
    responses=errors(
        (403, "origin_rejected"), (409, "already_signed_in"), (422, "validation_error")
    ),
)
def keep_return_intent(
    body: ReturnIntentIn, request: Request, response: Response, visitor: OptionalUser, db: DB
) -> ReturnIntentCreatedOut:
    """A guest's one chosen action. A newer one replaces it, in one statement, so two tabs
    keeping at once still leave a single action, unclaimed by any account."""
    require_site_origin(request)
    if visitor is not None:
        raise ProblemError(409, "already_signed_in", "Only a signed-out visitor needs this.")
    key = ensure_browser_key(request, response)
    handle = new_secret()
    expires_at: datetime = request.app.state.clock() + INTENT_LIFETIME
    replacement = {
        "handle_hash": hash_secret(handle),
        "user_id": None,
        "action": body.action,
        "payload": body.model_dump(mode="json"),
        "expires_at": expires_at,
    }
    db.execute(
        insert(ReturnIntent)
        .values(browser_key=key, **replacement)
        .on_conflict_do_update(index_elements=[ReturnIntent.browser_key], set_=replacement)
    )
    db.commit()
    return ReturnIntentCreatedOut(handle=handle, expires_at=expires_at)


@router.post(
    "/sessions/return-intents/redeem",
    response_model=ReturnIntentOut,
    responses=errors(
        (401, "not_authenticated"),
        (403, "origin_rejected"),
        (410, "return_expired"),
        (422, "validation_error"),
    ),
)
def redeem_return_intent(
    body: ReturnIntentRedeemIn, request: Request, user: CurrentUser, db: DB
) -> ReturnIntentOut:
    """Once, by the account that owns it, in the browser that kept it, before it expires.
    Expired, used and foreign handles get the same answer."""
    require_site_origin(request)
    key = browser_key(request)
    payload = None
    if key is not None:
        payload = db.scalar(
            delete(ReturnIntent)
            .where(
                ReturnIntent.handle_hash == hash_secret(body.handle),
                ReturnIntent.browser_key == key,
                ReturnIntent.user_id == user.id,
                ReturnIntent.expires_at > request.app.state.clock(),
            )
            .returning(ReturnIntent.payload)
        )
        db.commit()
    if payload is None:
        raise ProblemError(410, "return_expired", "That return has expired. Nothing was sent.")
    return ReturnIntentOut(**payload, destination=destination_of(payload))


def claim_return_intent(db: Session, request: Request, user_id: uuid.UUID) -> None:
    """Called on every successful sign-in or registration, before its commit. The first
    account claims this browser's waiting action; any other account voids it."""
    key = browser_key(request)
    if key is None:
        return
    intent = db.scalar(
        select(ReturnIntent).where(ReturnIntent.browser_key == key).with_for_update()
    )
    if intent is None or intent.user_id == user_id:
        return
    if intent.user_id is None and intent.expires_at > request.app.state.clock():
        intent.user_id = user_id
    else:
        db.delete(intent)


def forget_return_intents(db: Session, key: str) -> None:
    """Drop this browser's waiting action, on sign-out."""
    db.execute(delete(ReturnIntent).where(ReturnIntent.browser_key == key))
