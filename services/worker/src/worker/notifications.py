"""Email notifications (spec 009b): who gets which kind for each event, and sending it once.

listing-service writes the text in the recipient's language (I-9); the worker records the
notification, publishes what comes back, and marks it sent (N-8.b).
"""

from __future__ import annotations

import logging
from dataclasses import dataclass, field
from typing import TYPE_CHECKING, Any

from botocore.exceptions import BotoCoreError, ClientError
from tb_common.settings import SettingsError

from worker.listing_client import UnexpectedResponse
from worker.messages import InvalidPayload, Message, payload_id
from worker.service_client import RejectedRequest, ServiceUnavailable
from worker.visibility import keep_visible

if TYPE_CHECKING:
    from worker.handlers import Deps

log = logging.getLogger("worker.notifications")

SOLD = "sold"
UNSOLD_OUTCOMES = ("no_bids", "reserve_not_met")


@dataclass(frozen=True)
class Notice:
    """One email to send: who, about what, and the event it comes from."""

    event_id: str
    user_id: str
    kind: str
    listing_id: str
    params: dict[str, Any] = field(default_factory=dict)


def send_notification(notice: Notice, deps: Deps) -> None:
    """N-8.b: record; stop if already sent; publish; mark sent. A crash between publish and
    mark sent sends the email twice, the accepted limit of "once"."""
    context = {
        "event_id": notice.event_id,
        "user_id": notice.user_id,
        "kind": notice.kind,
        "listing_id": notice.listing_id,
    }
    record = deps.listing.create_notification(
        notice.event_id, notice.user_id, notice.kind, notice.listing_id, notice.params
    )
    if record.sent:
        log.info("notification already sent", extra=context)
        return
    deps.email.publish(notice.user_id, record.subject, record.body)
    log.info("notification sent", extra=context)  # NF-30: ids only, never the body
    deps.listing.mark_notification_sent(record.id)


def _notice(message: Message, recipient_field: str, kind: str, **params: Any) -> Notice:
    return Notice(
        event_id=payload_id(message, "event_id"),
        user_id=payload_id(message, recipient_field),
        kind=kind,
        listing_id=payload_id(message, "listing_id"),
        params=params,
    )


def handle_user_created(message: Message, deps: Deps) -> None:
    """NB-2: subscribe the new user's email to the topic, filtered to their user id.

    Twice is harmless: SNS returns the existing subscription for the same address and
    filter policy.
    """
    user_id = payload_id(message, "user_id")
    email = deps.listing.user_email(user_id)
    if email is None:
        log.warning("user not found; not subscribed", extra={"user_id": user_id})
        return
    deps.email.subscribe(user_id, email)
    log.info("user subscribed to email", extra={"user_id": user_id})


def notify_listing_live(message: Message, deps: Deps) -> None:
    """NB-3: tell the seller the listing is live.

    Twice is harmless: the record is unique per event, user and kind; a sent one stops.
    """
    send_notification(_notice(message, "seller_id", "listing_live"), deps)


def notify_check_failed(message: Message, deps: Deps) -> None:
    """NB-3: tell the seller why the listing failed its checks.

    Twice is harmless: the record is unique per event, user and kind; a sent one stops.
    """
    send_notification(_notice(message, "seller_id", "check_failed"), deps)


def notify_outbid(message: Message, deps: Deps) -> None:
    """NB-3: tell the previous highest bidder the new price. A first bid outbids nobody.

    Twice is harmless: the record is unique per event, user and kind; a sent one stops.
    """
    if message.payload.get("previous_bidder_id") is None:
        return
    amount = message.payload.get("amount")
    if not isinstance(amount, int):
        raise InvalidPayload("payload.amount is missing")
    send_notification(_notice(message, "previous_bidder_id", "outbid", amount=amount), deps)


def notify_bid_received(message: Message, deps: Deps) -> None:
    """ME-2: send each bid to the seller. Twice is harmless: a sent record is skipped."""
    if "seller_id" not in message.payload:
        return  # Queued bids from before ME-1 still have to reach the outbid handler.
    amount = message.payload.get("amount")
    if type(amount) is not int:
        raise InvalidPayload("payload.amount must be an integer")
    bidder_id = payload_id(message, "bidder_id")
    send_notification(
        _notice(message, "seller_id", "bid_received", amount=amount, bidder_id=bidder_id), deps
    )


def notify_listing_changed(message: Message, deps: Deps) -> None:
    """ME-9: notify all bidders. Twice is harmless: sent records are skipped per bidder."""
    listing_id = payload_id(message, "listing_id")
    event_id = payload_id(message, "event_id")
    params = {"evidence_changed": True} if message.payload.get("evidence_changed") else {}
    for key in ("documents_added", "documents_removed", "badge_changes"):
        changes = message.payload.get(key)
        if not isinstance(changes, list):
            raise InvalidPayload(f"payload.{key} must be a list")
        params[key] = changes

    with keep_visible(message, deps.visibility_every_seconds):
        bidder_ids = deps.listing.listing_bidders(listing_id)
        log.info(
            "found bidders for listing change",
            extra={"event_id": event_id, "listing_id": listing_id, "bidder_count": len(bidder_ids)},
        )
        _send_listing_change(event_id, listing_id, bidder_ids, params, deps)


def _send_listing_change(
    event_id: str, listing_id: str, bidder_ids: list[str], params: dict[str, Any], deps: Deps
) -> None:
    errors: list[Exception] = []
    for user_id in bidder_ids:
        notice = Notice(event_id, user_id, "listing_changed", listing_id, params)
        try:
            send_notification(notice, deps)
        except (
            BotoCoreError,
            ClientError,
            RejectedRequest,
            ServiceUnavailable,
            SettingsError,
            UnexpectedResponse,
        ) as exc:
            errors.append(exc)
    if errors:
        raise errors[0]


def notify_question_for_seller(message: Message, deps: Deps) -> None:
    """NB-3: a question the assistant could not answer goes to the seller.

    Twice is harmless: the record is unique per event, user and kind; a sent one stops.
    A question removed before its email was written is dropped (spec 033 QM-4, NF-24):
    retrying cannot bring it back.
    """
    question_id = payload_id(message, "question_id")
    notice = _notice(message, "seller_id", "question_for_seller", question_id=question_id)
    try:
        send_notification(notice, deps)
    except RejectedRequest as exc:
        if (exc.status_code, exc.code) != (404, "question_not_found"):
            raise
        log.info("question removed; not notified", extra={"question_id": question_id})


def notify_question_answered(message: Message, deps: Deps) -> None:
    """NB-3: tell the buyer who asked that the seller replied.

    Twice is harmless: the record is unique per event, user and kind; a sent one stops.
    """
    send_notification(_notice(message, "asker_id", "question_answered"), deps)


def notify_auction_closed(message: Message, deps: Deps) -> None:
    """NB-3: sold, the winner and the seller each get the other's email; not sold, the
    seller gets the reason.

    Twice is harmless: each record is unique per event, user and kind, so a redelivery
    after the first email went out sends only the one still unsent.
    """
    outcome = message.payload.get("outcome")
    if outcome == SOLD:
        send_notification(_notice(message, "winner_id", "auction_won"), deps)
        send_notification(_notice(message, "seller_id", "auction_sold"), deps)
    elif outcome in UNSOLD_OUTCOMES:
        notice = _notice(message, "seller_id", "auction_unsold", outcome=outcome)
        send_notification(notice, deps)
    else:
        raise InvalidPayload(f"payload.outcome is not one of sold, {', '.join(UNSOLD_OUTCOMES)}")
