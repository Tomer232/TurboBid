"""Trust rank (C-16): one integer whose descending order is the browse order.

The key is written in decimal places, most important first:

    no red badge (0 or 1) | green badges (0-2) | sources present (0-9) | newest document day

The last part is the newest read document's issue date in days since 1970-01-01, five
digits until the year 2243. Every key is below 13 000 000, so it fits the integer column.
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


# Distinct fractions a/b and c/d differ by at least 1/(bd). Multiplying by
# 1096² before flooring therefore preserves every distinct three-year share.
_MAX_DAYS = 1096
_SHARE_SCALE = _MAX_DAYS**2
_VISIT_BASE = 2**31


def disclosure_rank(
    *, red: bool, seller_level: int | None, visits: int, covered: int, requested: int
) -> int:
    """C-16, AC-15. Inputs are deduplicated visits and actual union days.

    Each digit is smaller than its radix. The largest key is strictly below
    2 * 4 * 2**31 * (1096² + 1) < 2**63, including full coverage.
    Equal shares intentionally tie. SQL breaks ties by end time and ID.
    """
    if seller_level not in (None, 1, 2, 3) or not 0 <= visits < _VISIT_BASE:
        raise ValueError("Invalid disclosure level or visit count")
    if not 0 <= covered <= requested <= _MAX_DAYS:
        raise ValueError("Invalid coverage window")
    share = covered * _SHARE_SCALE // requested if requested else 0
    tier = int(not red) * 4 + (seller_level or 0)
    return (tier * _VISIT_BASE + visits) * (_SHARE_SCALE + 1) + share


# 065P: Find orders by the badge part of a key first and its documentation part only to
# break ties. A published key is a disclosure rank, an unpublished one a legacy rank key.
_TIER_PLACES = _VISIT_BASE * (_SHARE_SCALE + 1)


def badge_strength(key: int, published: bool) -> int:
    """The badge part of a key, stronger higher: no red, then the disclosure level for a
    published key, or the green badge count for a legacy one."""
    return key // (_TIER_PLACES if published else _GREEN_PLACES)


def documentation_strength(key: int, published: bool) -> int:
    """The rest of a key, better documented higher: routine visits and covered share for a
    published key, or sources present and the newest document day for a legacy one."""
    return key % (_TIER_PLACES if published else _GREEN_PLACES)
