"""Notification records (spec 009a): one email per event, user and kind, rendered once.

The worker decides who gets which kind; listing-service writes the text in the recipient's
language, stores it, and hands it back to publish (I-9). Users can read their own records.
"""

from __future__ import annotations

import logging
import uuid
from typing import Any

from fastapi import APIRouter, Request, Response
from sqlalchemy import func, select, update
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.orm import Session
from tb_common.errors import ProblemError
from tb_common.openapi import errors

from listing.auth import DB, CurrentUser
from listing.email_text import omit_removed_badge_lines, render
from listing.listings import PageNo, PageSize, utcnow
from listing.models import Listing, Notification, User
from listing.notification_content import kind_values, notification_link, notification_path
from listing.schemas import (
    LocalizedText,
    MyNotificationOut,
    MyNotificationPage,
    NotificationIn,
    NotificationOut,
    UnreadCountOut,
)

router = APIRouter(tags=["notifications"])
internal_router = APIRouter(tags=["internal"])

log = logging.getLogger("listing.notifications")


def _out(notification: Notification) -> NotificationOut:
    return NotificationOut(
        id=notification.id,
        sent=notification.sent_at is not None,
        subject=notification.subject,
        body=omit_removed_badge_lines(notification.kind, notification.body),
    )


def _find(db: Session, body: NotificationIn) -> Notification | None:
    return db.scalar(
        select(Notification).where(
            Notification.event_id == body.event_id,
            Notification.user_id == body.user_id,
            Notification.kind == body.kind,
        )
    )


def _new_record(db: Session, body: NotificationIn, site_base_url: str) -> dict[str, Any]:
    """The row to insert, its text rendered in the recipient's language (I-9.b)."""
    recipient = db.get(User, body.user_id)
    if recipient is None:
        raise ProblemError(404, "user_not_found", "No such user.")
    listing = db.get(Listing, body.listing_id)
    if listing is None:
        raise ProblemError(404, "listing_not_found", "No such listing.")
    values = {
        "title": listing.title_in(recipient.locale),
        "link": notification_link(site_base_url, recipient.locale, body.kind, listing.id),
        **kind_values(db, body.kind, recipient, listing, body.params),
    }
    text = render(body.kind, recipient.locale, values)
    return {
        "id": uuid.uuid4(),
        "event_id": body.event_id,
        "user_id": body.user_id,
        "kind": body.kind,
        "listing_id": body.listing_id,
        "subject": text.subject,
        "body": text.body,
    }


@internal_router.post(
    "/notifications",
    status_code=201,
    response_model=NotificationOut,
    responses={
        200: {"description": "The record already existed; returned as stored"},
        **errors(
            (404, "user_not_found"),
            (404, "listing_not_found"),
            (404, "question_not_found"),
            (409, "listing_not_sold"),
            (422, "wrong_recipient"),
            (422, "validation_error"),
        ),
    },
)
def create_notification(
    body: NotificationIn, request: Request, response: Response, db: DB
) -> NotificationOut:
    """N-8.a: create the record, or return the existing one with whether it was sent.

    Two simultaneous creates both insert with ON CONFLICT DO NOTHING on the unique key, so
    one row is left and both callers get it.
    """
    existing = _find(db, body)
    if existing is not None:
        response.status_code = 200
        return _out(existing)
    record = _new_record(db, body, request.app.state.settings.site_base_url)
    inserted_id = db.scalar(
        insert(Notification)
        .values(**record)
        .on_conflict_do_nothing(index_elements=["event_id", "user_id", "kind"])
        .returning(Notification.id)
    )
    db.commit()
    if inserted_id is None:  # a simultaneous create inserted it first
        response.status_code = 200
    else:
        log.info(
            "notification recorded",
            extra={
                "event_id": str(body.event_id),
                "user_id": str(body.user_id),
                "kind": body.kind,
            },
        )
    return _out(_find(db, body))


@internal_router.put(
    "/notifications/{notification_id}/sent",
    response_model=NotificationOut,
    responses=errors((404, "notification_not_found")),
)
def mark_sent(notification_id: uuid.UUID, db: DB) -> NotificationOut:
    """NA-3: marking twice keeps the first time."""
    notification = db.get(Notification, notification_id)
    if notification is None:
        raise ProblemError(404, "notification_not_found", "No such notification.")
    if notification.sent_at is None:
        notification.sent_at = utcnow()
        db.commit()
    return _out(notification)


def _unread_count(db: Session, user_id: uuid.UUID) -> int:
    return db.scalar(
        select(func.count())
        .select_from(Notification)
        .where(Notification.user_id == user_id, Notification.read_at.is_(None))
    )


@router.get(
    "/users/me/notifications",
    response_model=MyNotificationPage,
    responses=errors((401, "not_authenticated"), (422, "validation_error")),
)
def my_notifications(
    user: CurrentUser, db: DB, page: PageNo = 1, page_size: PageSize = 20
) -> MyNotificationPage:
    """N-7.a: the signed-in user's own records, newest first, with the unread count."""
    mine = Notification.user_id == user.id
    total = db.scalar(select(func.count()).select_from(Notification).where(mine))
    rows = db.execute(
        select(Notification, Listing.title_he, Listing.title_en)
        .join(Listing, Listing.id == Notification.listing_id)
        .where(mine)
        .order_by(Notification.created_at.desc(), Notification.id)
        .offset((page - 1) * page_size)
        .limit(page_size)
    )
    items = [
        MyNotificationOut(
            id=row.id,
            kind=row.kind,
            listing_id=row.listing_id,
            listing_title=LocalizedText(he=title_he, en=title_en),
            subject=row.subject,
            body=omit_removed_badge_lines(row.kind, row.body),
            read=row.read_at is not None,
            created_at=row.created_at,
            path=notification_path(row.kind, row.listing_id),
        )
        for row, title_he, title_en in rows
    ]
    return MyNotificationPage(
        items=items,
        page=page,
        page_size=page_size,
        total=total,
        unread_count=_unread_count(db, user.id),
    )


@router.post(
    "/users/me/notifications/read",
    response_model=UnreadCountOut,
    responses=errors((401, "not_authenticated")),
)
def mark_my_notifications_read(user: CurrentUser, db: DB) -> UnreadCountOut:
    """N-7.a: mark every one of the user's records read."""
    db.execute(
        update(Notification)
        .where(Notification.user_id == user.id, Notification.read_at.is_(None))
        .values(read_at=utcnow())
    )
    db.commit()
    return UnreadCountOut(unread_count=_unread_count(db, user.id))


@router.post(
    "/users/me/notifications/{notification_id}/read",
    response_model=UnreadCountOut,
    responses=errors((401, "not_authenticated"), (404, "notification_not_found")),
)
def mark_my_notification_read(
    notification_id: uuid.UUID, user: CurrentUser, db: DB
) -> UnreadCountOut:
    """NL-2.a: only the owner can mark an item; repeat presses keep its first read time."""
    marked_id = db.scalar(
        update(Notification)
        .where(Notification.id == notification_id, Notification.user_id == user.id)
        .values(read_at=func.coalesce(Notification.read_at, utcnow()))
        .returning(Notification.id)
    )
    if marked_id is None:
        raise ProblemError(404, "notification_not_found", "No such notification.")
    db.commit()
    return UnreadCountOut(unread_count=_unread_count(db, user.id))
