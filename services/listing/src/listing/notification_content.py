"""What each notification kind says (spec 009 NB-3, N-1.a, I-9.d): the values its email is
filled with, read from the database when the record is created."""

from __future__ import annotations

import uuid
from typing import Any

from sqlalchemy.orm import Session
from tb_common.errors import ProblemError

from listing.email_text import (
    badge_lines,
    email_catalogue,
    format_date_time,
    format_price,
    phrase,
)
from listing.listing_evidence import badge_colours
from listing.models import Listing, NotificationKind, Question, User

UNKNOWN_CHECK_FAILURE = "unknown"


def notification_link(site_base_url: str, locale: str, kind: str, listing_id: uuid.UUID) -> str:
    """I-9.d: a page of the site in the recipient's language."""
    if kind == NotificationKind.check_failed:
        path = f"sell/{listing_id}"  # the seller's listing status page
    elif kind == NotificationKind.question_for_seller:
        path = f"listings/{listing_id}#questions-heading"
    else:
        path = f"listings/{listing_id}"
    return f"{site_base_url.rstrip('/')}/{locale}/{path}"


def kind_values(
    db: Session, kind: str, recipient: User, listing: Listing, params: dict[str, Any]
) -> dict[str, str]:
    """The values only this kind's text uses. `params` has been checked against the kind."""
    locale = recipient.locale
    match kind:
        case NotificationKind.listing_live:
            badges = badge_colours(db, [listing.id]).get(listing.id, [])
            return {
                "ends_at": format_date_time(locale, listing.ends_at),
                "badges": badge_lines(locale, [(b.badge, b.colour) for b in badges]),
            }
        case NotificationKind.check_failed:
            return {"reason": _check_failed_reason(locale, listing.status_reason)}
        case NotificationKind.outbid:
            return {"price": format_price(locale, params["amount"])}
        case NotificationKind.question_for_seller:
            return {"question": _question_text(db, listing, uuid.UUID(params["question_id"]))}
        case NotificationKind.auction_won | NotificationKind.auction_sold:
            other_email = _other_party_email(db, kind, recipient, listing)
            return {"price": format_price(locale, listing.final_price), "other_email": other_email}
        case NotificationKind.auction_unsold:
            return {"outcome": phrase(locale, "unsold_outcomes", params["outcome"])}
        case NotificationKind.question_answered:
            return {}
    raise ValueError(f"unknown notification kind {kind}")


def _check_failed_reason(locale: str, status_reason: dict[str, Any] | None) -> str:
    """The sentence for the reason code; a code the catalogue does not word reads as
    "the check did not finish", as on the web."""
    reasons = email_catalogue(locale)["check_failed_reasons"]
    code = (status_reason or {}).get("code")
    return reasons.get(code, reasons[UNKNOWN_CHECK_FAILURE])


def _question_text(db: Session, listing: Listing, question_id: uuid.UUID) -> str:
    """Spec 033 NF-24: a removed question's text is never written into an email."""
    question = db.get(Question, question_id)
    if question is None or question.listing_id != listing.id or question.removed_at is not None:
        raise ProblemError(404, "question_not_found", "No such question on this listing.")
    return question.text


def _other_party_email(db: Session, kind: str, recipient: User, listing: Listing) -> str:
    """NB-4: the only emails that carry another user's address, so the recipient must be
    the winner (`auction_won`) or the seller (`auction_sold`) of a sold listing."""
    if listing.winner_id is None or listing.final_price is None:
        raise ProblemError(409, "listing_not_sold", "This listing was not sold.")
    if kind == NotificationKind.auction_won:
        expected, other_id = listing.winner_id, listing.seller_id
    else:
        expected, other_id = listing.seller_id, listing.winner_id
    if recipient.id != expected:
        raise ProblemError(422, "wrong_recipient", f"{kind} goes to the other party.")
    return db.get(User, other_id).email
