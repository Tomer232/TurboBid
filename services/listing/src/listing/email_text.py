"""Email text (spec 009 I-9): one notification's subject and body in the recipient's language.

The words come from `web/messages/email/{he,en}.json`, badge colours from the shared catalogue
the listing card reads, and numbers and dates are formatted by Babel (I-9.c).
"""

from __future__ import annotations

import json
import re
from collections.abc import Iterable, Mapping
from dataclasses import dataclass
from datetime import datetime
from functools import cache
from typing import Any

from babel.dates import format_date, format_datetime, get_timezone
from babel.numbers import format_decimal

from listing.badge_rules import as_date
from listing.disclosure_text import description
from listing.listing_card import MESSAGES_DIR, label, reason_text, ui_label
from listing.models import Badge
from listing.schemas import ReasonOut

TIME_ZONE = get_timezone("Asia/Jerusalem")
BABEL_LOCALES = {"he": "he_IL", "en": "en_IL"}
# Spec 010 I-5.a: numeric fields only, the same dates the web shows.
DATE_PATTERNS = {"he": "d.M.yyyy", "en": "dd/MM/yyyy"}
ISO_DATE = re.compile(r"\d{4}-\d{2}-\d{2}")
# I-9.e: SNS refuses a Subject of 100 characters or more, or one with a line break.
MAX_SUBJECT_LENGTH = 99
ELLIPSIS = "…"
REMOVED_BADGE_NAMES = {
    "en": ("Identity", "History", "Condition"),
    "he": ("זהות", "היסטוריה", "מצב"),
}


@cache
def email_catalogue(locale: str) -> dict[str, Any]:
    return json.loads((MESSAGES_DIR / "email" / f"{locale}.json").read_text(encoding="utf-8"))


@dataclass(frozen=True)
class EmailText:
    subject: str  # in the recipient's language, and the SNS Subject (I-9.e)
    body: str  # starts with the subject line


def format_price(locale: str, amount: int) -> str:
    grouped = format_decimal(amount, locale=BABEL_LOCALES[locale])
    return email_catalogue(locale)["price"].format(amount=grouped)


def format_date_time(locale: str, moment: datetime) -> str:
    """Israel time, for example `5.12.2026, 17:09` in Hebrew and `05/12/2026, 17:09` in
    English."""
    return format_datetime(
        moment, f"{DATE_PATTERNS[locale]}, HH:mm", tzinfo=TIME_ZONE, locale=BABEL_LOCALES[locale]
    )


def _email_value(locale: str, value: Any) -> Any:
    """An ISO date in the email's numeric pattern; any other value, a plate's digits
    included, as it is."""
    on = as_date(value) if isinstance(value, str) and ISO_DATE.fullmatch(value) else None
    if on is None:
        return value
    return format_date(on, DATE_PATTERNS[locale], locale=BABEL_LOCALES[locale])


def _email_reason_params(locale: str, params: dict[str, Any]) -> dict[str, Any]:
    formatted = params.copy()
    for name in ("from", "to", "date"):
        if name in params:
            formatted[name] = _email_value(locale, params[name])
    if "gaps" in params:
        formatted["gaps"] = [
            {edge: _email_value(locale, gap[edge]) for edge in ("from", "to")}
            for gap in params["gaps"]
        ]
    if "different" in params:
        formatted["different"] = [
            item | {side: _email_value(locale, item[side]) for side in ("licence", "registry")}
            for item in params["different"]
        ]
    return formatted


def badge_lines(locale: str, badges: list[Badge]) -> str:
    """N-1.a: the badge, its colour and reasons in the recipient's language. Only the
    listing's seller receives them (listing_live)."""
    catalogue = email_catalogue(locale)
    lines = []
    for badge in badges:
        if badge.badge not in catalogue["badge_names"]:
            continue
        heading = catalogue["badge_line"].format(
            badge=catalogue["badge_names"][badge.badge],
            colour=label(locale, f"badge_colours.{badge.colour}"),
        )
        reasons = " ".join(
            (
                description(locale, ReasonOut(**reason))
                if "severity" in reason
                else reason_text(
                    locale,
                    reason["rule_id"],
                    _email_reason_params(locale, reason["params"]),
                    for_seller=True,
                )
            ).rstrip(".")
            + "."
            for reason in badge.reasons
        )
        lines.append(f"{heading}. {reasons}")
    return "\n".join(lines)


def document_names(locale: str, document_types: Iterable[str]) -> list[str]:
    return [ui_label(locale, f"document_types.{document_type}") for document_type in document_types]


def badge_change_line(locale: str, badge: str, previous: str, new: str) -> str | None:
    catalogue = email_catalogue(locale)
    if badge not in catalogue["badge_names"]:
        return None
    return catalogue["badge_change_line"].format(
        badge=catalogue["badge_names"][badge],
        previous=label(locale, f"badge_colours.{previous}"),
        new=label(locale, f"badge_colours.{new}"),
    )


def _removed_badge_pattern(locale: str, template: str) -> re.Pattern[str]:
    colours = "|".join(
        re.escape(label(locale, f"badge_colours.{colour}"))
        for colour in ("red", "yellow", "green", "grey")
    )
    names = "|".join(re.escape(name) for name in REMOVED_BADGE_NAMES[locale])
    pattern = re.escape(email_catalogue(locale)[template])
    pattern = pattern.replace(re.escape("{badge}"), f"(?:{names})")
    for key in ("colour", "previous", "new"):
        pattern = pattern.replace(re.escape(f"{{{key}}}"), f"(?:{colours})")
    return re.compile(rf"^{pattern}(?:\n|$)", flags=re.MULTILINE)


_REMOVED_BADGE_LINES = {
    kind: tuple(_removed_badge_pattern(locale, template) for locale in REMOVED_BADGE_NAMES)
    for kind, template in (("listing_live", "badge_line"), ("listing_changed", "badge_change_line"))
}


def omit_removed_badge_lines(kind: str, body: str) -> str:
    """SF-3: omit old badge lines from earlier listing notification records."""
    for pattern in _REMOVED_BADGE_LINES.get(kind, ()):
        body = pattern.sub("", body)
    return body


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
