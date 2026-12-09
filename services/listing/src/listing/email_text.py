"""Email text (spec 009 I-9): one notification's subject and body in the recipient's language.

The words come from `web/messages/email/{he,en}.json`, badge colours from the shared catalogue
the listing card reads, and numbers and dates are formatted by Babel (I-9.c).
"""

from __future__ import annotations

import json
from collections.abc import Iterable, Mapping
from dataclasses import dataclass
from datetime import datetime
from functools import cache
from typing import Any

from babel.dates import format_datetime, get_timezone
from babel.numbers import format_decimal

from listing.listing_card import MESSAGES_DIR, label, ui_catalogue

EMAIL_MESSAGES_DIR = MESSAGES_DIR / "email"
TIME_ZONE = get_timezone("Asia/Jerusalem")
BABEL_LOCALES = {"he": "he_IL", "en": "en_IL"}
# Spec 010 I-5.a: numeric fields only, the same dates the web shows.
DATE_TIME_PATTERNS = {"he": "d.M.yyyy, HH:mm", "en": "dd/MM/yyyy, HH:mm"}
# I-9.e: SNS refuses a Subject of 100 characters or more, or one with a line break.
MAX_SUBJECT_LENGTH = 99
ELLIPSIS = "…"


@dataclass(frozen=True)
class EmailText:
    subject: str  # in the recipient's language, and the SNS Subject (I-9.e)
    body: str  # starts with the subject line


@cache
def email_catalogue(locale: str) -> dict[str, Any]:
    return json.loads((EMAIL_MESSAGES_DIR / f"{locale}.json").read_text(encoding="utf-8"))


def format_price(locale: str, amount: int) -> str:
    grouped = format_decimal(amount, locale=BABEL_LOCALES[locale])
    return email_catalogue(locale)["price"].format(amount=grouped)


def format_date_time(locale: str, moment: datetime) -> str:
    """Israel time, for example `5.12.2026, 17:09` in Hebrew and `05/12/2026, 17:09` in
    English."""
    return format_datetime(
        moment, DATE_TIME_PATTERNS[locale], tzinfo=TIME_ZONE, locale=BABEL_LOCALES[locale]
    )


def badge_lines(locale: str, badges: list[tuple[str, str]]) -> str:
    """N-1.a: one line per `(badge, colour)`, each in the recipient's language."""
    catalogue = email_catalogue(locale)
    return "\n".join(
        catalogue["badge_line"].format(
            badge=catalogue["badge_names"][badge], colour=label(locale, f"badge_colours.{colour}")
        )
        for badge, colour in badges
    )


def document_names(locale: str, document_types: Iterable[str]) -> list[str]:
    names = ui_catalogue(locale)["document_types"]
    return [names[document_type] for document_type in document_types]


def badge_change_line(locale: str, badge: str, previous: str, new: str) -> str:
    catalogue = email_catalogue(locale)
    return catalogue["badge_change_line"].format(
        badge=catalogue["badge_names"][badge],
        previous=label(locale, f"badge_colours.{previous}"),
        new=label(locale, f"badge_colours.{new}"),
    )


def optional_section(locale: str, key: str, lines: Iterable[str]) -> str:
    body = "\n".join(lines)
    if not body:
        return ""
    return "\n\n" + email_catalogue(locale)[key].format(lines=body)


def phrase(locale: str, group: str, key: str) -> str:
    """A sentence from one of the catalogue's groups, for example `unsold_outcomes.no_bids`."""
    return email_catalogue(locale)[group][key]


def fit_subject(subject: str) -> str:
    """One line under 100 characters, so SNS accepts it. A long listing title can push the
    subject over, so it is cut with an ellipsis."""
    one_line = " ".join(subject.split())
    if len(one_line) <= MAX_SUBJECT_LENGTH:
        return one_line
    return one_line[: MAX_SUBJECT_LENGTH - len(ELLIPSIS)].rstrip() + ELLIPSIS


def render(kind: str, locale: str, values: Mapping[str, str]) -> EmailText:
    """Fill the kind's templates. A placeholder without a value raises KeyError: a catalogue
    bug, which must not reach a user as a raw `{placeholder}`."""
    templates = email_catalogue(locale)[kind]
    subject = fit_subject(templates["subject"].format_map(values))
    body = templates["body"].format_map(values)
    return EmailText(subject=subject, body=f"{subject}\n\n{body}")
