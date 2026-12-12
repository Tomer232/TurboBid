"""What each notification kind says (spec 009 NB-3, N-1.a, I-9.d): the values its email is
filled with, read from the database when the record is created."""

from __future__ import annotations

import uuid
from typing import Any

from sqlalchemy import select
from sqlalchemy.orm import Session
from tb_common.errors import ProblemError

from listing.auction_rules import minimum_bid, reserve_met
from listing.email_text import (
    badge_change_line,
    badge_lines,
    document_names,
    email_catalogue,
    format_date_time,
    format_price,
    optional_section,
    phrase,
)
from listing.listing_evidence import badges_of
from listing.listings import mileage_nudges
from listing.models import Listing, NotificationKind, Question, User

UNKNOWN_CHECK_FAILURE = "unknown"
RESERVE_OUTCOMES = {None: "no_reserve", False: "not_met", True: "met"}


def notification_path(kind: str, listing_id: uuid.UUID) -> str:
    """NL-1 / I-9.d: the page shared by an email and its in-app notification."""
    if kind == NotificationKind.check_failed:
        return f"sell/{listing_id}"
    if kind == NotificationKind.question_for_seller:
        return f"listings/{listing_id}#questions-heading"
    return f"listings/{listing_id}"


def notification_link(site_base_url: str, locale: str, kind: str, listing_id: uuid.UUID) -> str:
    """I-9.d: a page of the site in the recipient's language."""
    return f"{site_base_url.rstrip('/')}/{locale}/{notification_path(kind, listing_id)}"


def kind_values(
    db: Session, kind: str, recipient: User, listing: Listing, params: dict[str, Any]
) -> dict[str, str]:
    """The values only this kind's text uses. `params` has been checked against the kind."""
    locale = recipient.locale
    match kind:
        case NotificationKind.listing_live:
            return _listing_live_values(db, locale, listing)
        case NotificationKind.check_failed:
            return {"reason": _check_failed_reason(locale, listing.status_reason)}
        case NotificationKind.outbid:
            amount = params["amount"]
            return {
                "price": format_price(locale, amount),
                "minimum_bid": format_price(locale, minimum_bid(listing.starting_price, amount)),
                "ends_at": format_date_time(locale, listing.ends_at),
            }
        case NotificationKind.bid_received:
            return _bid_received_values(db, locale, listing, params)
        case NotificationKind.listing_changed:
            return {"changes": _listing_changed_sections(locale, params)}
        case NotificationKind.question_for_seller:
            return {"question": _question_text(db, listing, uuid.UUID(params["question_id"]))}
        case NotificationKind.auction_won | NotificationKind.auction_sold:
            other = _other_party(db, kind, recipient, listing)
            return {
                "price": format_price(locale, listing.final_price),
                "other_name": other.display_name,
                "other_email": other.email,
            }
        case NotificationKind.auction_unsold:
            return {"outcome": phrase(locale, "unsold_outcomes", params["outcome"])}
        case NotificationKind.question_answered:
            return {}
    raise ValueError(f"unknown notification kind {kind}")


def _listing_live_values(db: Session, locale: str, listing: Listing) -> dict[str, str]:
    badges = badges_of(db, [listing.id]).get(listing.id, [])
    nudges = dict.fromkeys(
        [document_type for badge in badges for document_type in badge.nudges]
        + mileage_nudges(listing.advertised_mileage_label)
    )
    return {
        "ends_at": format_date_time(locale, listing.ends_at),
        "badges": badge_lines(locale, badges),
        "nudges": optional_section(locale, "nudge_section", document_names(locale, nudges)),
    }


def _bid_received_values(
    db: Session, locale: str, listing: Listing, params: dict[str, Any]
) -> dict[str, str]:
    bidder_id = uuid.UUID(params["bidder_id"])
    bidder_name = db.scalar(select(User.display_name).where(User.id == bidder_id))
    if bidder_name is None:
        raise ProblemError(404, "user_not_found", "No such user.")
    amount = params["amount"]
    outcome = RESERVE_OUTCOMES[reserve_met(listing.reserve_price, amount)]
    return {
        "price": format_price(locale, amount),
        "bidder_name": bidder_name,
        "reserve": phrase(locale, "reserve_outcomes", outcome),
        "ends_at": format_date_time(locale, listing.ends_at),
    }


def _listing_changed_sections(locale: str, params: dict[str, Any]) -> str:
    added = document_names(locale, params["documents_added"])
    removed = document_names(locale, params["documents_removed"])
    badges = [
        line
        for change in params["badge_changes"]
        if (line := badge_change_line(locale, change["badge"], change["from"], change["to"]))
    ]
    if params.get("evidence_changed"):
        badges.append(
            "פרטי הגילוי או ממצאי הרכב השתנו."
            if locale == "he"
            else "Seller disclosure or vehicle findings changed."
        )
    return (
        optional_section(locale, "documents_added_section", added)
        + optional_section(locale, "documents_removed_section", removed)
        + optional_section(locale, "badge_changes_section", badges)
    )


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


def _other_party(db: Session, kind: str, recipient: User, listing: Listing) -> User:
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
    return db.get(User, other_id)
