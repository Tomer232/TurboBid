"""The auction rules as pure functions (spec 002): no database, no clock of their own."""

from __future__ import annotations

import uuid
from dataclasses import dataclass
from datetime import datetime

from listing.models import Listing, ListingStatus, Outcome

MIN_INCREMENT = 500  # NIS (B-2)
MAXIMUM_BID = 5_000_000  # NIS (B-13): stops a typing slip from placing a bid of millions
MINIMUM_STARTING_PRICE = 500  # NIS (L-20)
MAXIMUM_STARTING_PRICE = MAXIMUM_BID  # L-20: a higher start could never take a bid
MAXIMUM_RESERVE_PRICE = MAXIMUM_BID  # L-20: a higher reserve could never be met


def minimum_bid(starting_price: int, current_price: int | None) -> int:
    """B-2.a: starting_price with no bids, otherwise current_price + 500."""
    if current_price is None:
        return starting_price
    return current_price + MIN_INCREMENT


def starting_price_problem(starting_price: int) -> str | None:
    """L-20: the problem code for a starting price outside the bounds, else None."""
    if starting_price < MINIMUM_STARTING_PRICE:
        return "starting_price_too_low"
    if starting_price > MAXIMUM_STARTING_PRICE:
        return "starting_price_too_high"
    return None


def reserve_price_too_high(reserve_price: int | None) -> bool:
    """L-20: a reserve above the highest possible bid."""
    return reserve_price is not None and reserve_price > MAXIMUM_RESERVE_PRICE


def reserve_met(reserve_price: int | None, current_price: int | None) -> bool | None:
    """B-12.a: None when there is no reserve; otherwise current_price at or above it."""
    if reserve_price is None:
        return None
    return current_price is not None and current_price >= reserve_price


def accepts_bids(listing: Listing, now: datetime) -> bool:
    """B-3.a: live, and strictly before ends_at. The close job need not have run."""
    return (
        listing.status == ListingStatus.live.value
        and listing.ends_at is not None
        and now < listing.ends_at
    )


@dataclass(frozen=True)
class Result:
    outcome: Outcome
    winner_id: uuid.UUID | None
    final_price: int | None


def decide(listing: Listing) -> Result:
    """B-9.a: the outcome table."""
    if listing.bid_count == 0 or listing.current_price is None:
        return Result(Outcome.no_bids, None, None)
    if listing.reserve_price is not None and listing.current_price < listing.reserve_price:
        return Result(Outcome.reserve_not_met, None, None)
    return Result(Outcome.sold, listing.highest_bidder_id, listing.current_price)
