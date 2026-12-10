"""The auction rules as pure functions (spec 002): no database, no clock of their own."""

from __future__ import annotations

import uuid
from dataclasses import dataclass
from datetime import datetime

from listing.models import Listing, ListingStatus, Outcome

MIN_INCREMENT = 500  # NIS (B-2)
MAXIMUM_BID = 5_000_000  # NIS (B-13): stops a typing slip from placing a bid of millions


def minimum_bid(starting_price: int, current_price: int | None) -> int:
    """B-2.a: starting_price with no bids, otherwise current_price + 500."""
    if current_price is None:
        return starting_price
    return current_price + MIN_INCREMENT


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
