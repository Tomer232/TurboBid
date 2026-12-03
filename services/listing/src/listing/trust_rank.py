"""Trust rank (C-16): one integer whose descending order is the browse order.

The key is written in decimal places, most important first:

    no red badge (0 or 1) | green badges (0-3) | sources present (0-7) | newest document day

The last part is the newest read document's issue date in days since 1970-01-01, five
digits until the year 2243. Every key is below 14 000 000, so it fits the integer column.
"""

from __future__ import annotations

from collections.abc import Iterable
from datetime import date

from listing.badge_rules import GREEN, RED, BadgeResult

_EPOCH = date(1970, 1, 1)
_DAY_PLACES = 100_000
_COVERAGE_PLACES = 10 * _DAY_PLACES
_GREEN_PLACES = 10 * _COVERAGE_PLACES
_NO_RED_PLACES = 10 * _GREEN_PLACES


def rank_key(badges: Iterable[BadgeResult], newest_document: date | None) -> int:
    badges = list(badges)
    no_red = all(badge.colour != RED for badge in badges)
    greens = sum(badge.colour == GREEN for badge in badges)
    present = sum(badge.coverage.present for badge in badges)
    days = (newest_document - _EPOCH).days if newest_document is not None else 0
    return no_red * _NO_RED_PLACES + greens * _GREEN_PLACES + present * _COVERAGE_PLACES + days
