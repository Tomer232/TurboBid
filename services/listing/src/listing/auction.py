"""Bids and the auction close (spec 002).

Race rules (B-4.a, NF-9). A bid and a close both start with `SELECT ... FOR UPDATE` on the
listing row, so they run one at a time per listing. Every check reads the row and the clock
*after* the lock is held: a bid that waited behind another bid sees the new
`current_price`, and a bid that waited behind the close sees `closed`. The close, in turn,
decides the outcome from the row it locked, which already holds every bid committed before
it. Nothing inside either transaction calls the network (NF-14).
"""

from __future__ import annotations

import uuid
from typing import Annotated

from fastapi import APIRouter, Query, Request
from sqlalchemy import func, select
from sqlalchemy.orm import Session
from tb_common.errors import ProblemError
from tb_common.openapi import errors
from tb_common.request_id import get_request_id

from listing.auction_rules import MAXIMUM_BID, accepts_bids, decide, minimum_bid
from listing.auth import DB, CurrentUser, OptionalUser
from listing.clock import Clock
from listing.gallery import cover_refs
from listing.gallery_gate import discard_proposal
from listing.listing_evidence import badge_colours
from listing.listings import (
    PUBLIC_STATUSES,
    add_event,
    load_for_update,
    load_seller_view,
    public_view,
    record_status,
    winner_of,
    winners_of,
)
from listing.models import Bid, Listing, ListingStatus, PublicEventType, User
from listing.public_events import (
    auction_closed_payload,
    bid_accepted_payload,
    record_public_event,
)
from listing.schemas import (
    BidderIdsOut,
    BidderRef,
    BidIn,
    BidOut,
    BidPage,
    BidPlacedOut,
    DueListingsOut,
    MyBidOut,
    MyBidPage,
    SellerListingOut,
)

router = APIRouter(tags=["bids"])
internal_router = APIRouter(tags=["internal"])

BID_PLACED = "bid.placed"
AUCTION_CLOSED = "auction.closed"

PageNo = Annotated[int, Query(ge=1, le=10_000)]
PageSize = Annotated[int, Query(ge=1, le=100)]


def _not_found() -> ProblemError:
    return ProblemError(404, "listing_not_found", "No such listing.")


def _visible(listing: Listing, viewer: User | None) -> bool:
    """001 L-V: only live and closed listings are public; the seller sees their own."""
    return listing.status in PUBLIC_STATUSES or (
        viewer is not None and viewer.id == listing.seller_id
    )


# ---------- public routes ----------


@router.post(
    "/listings/{listing_id}/bids",
    status_code=201,
    response_model=BidPlacedOut,
    responses=errors(
        (401, "not_authenticated"),
        (403, "own_listing"),
        (404, "listing_not_found"),
        (409, "bid_too_low"),
        (409, "already_highest_bidder"),
        (409, "auction_closed"),
        (422, "bid_too_high"),
        (422, "validation_error"),
    ),
)
def place_bid(
    listing_id: uuid.UUID, body: BidIn, user: CurrentUser, db: DB, clock: Clock
) -> BidPlacedOut:
    """B-1.a to B-4.a: check and write in one short transaction under the listing row lock."""
    if body.amount > MAXIMUM_BID:  # B-13: needs no listing state, so it runs before the lock
        raise ProblemError(
            422, "bid_too_high", "The bid is above the maximum.", extra={"maximum_bid": MAXIMUM_BID}
        )
    listing = load_for_update(db, listing_id)
    if not _visible(listing, user):
        raise _not_found()
    if listing.seller_id == user.id:
        raise ProblemError(403, "own_listing", "The seller cannot bid on their own listing.")
    now = clock()  # read after the lock: the wait behind another bid counts
    if not accepts_bids(listing, now):
        raise ProblemError(409, "auction_closed", "This auction is not taking bids.")
    if listing.highest_bidder_id == user.id:
        raise ProblemError(
            409, "already_highest_bidder", "You already hold the highest bid on this listing."
        )
    minimum = minimum_bid(listing.starting_price, listing.current_price)
    if body.amount < minimum:
        raise ProblemError(
            409, "bid_too_low", "The bid is below the minimum.", extra={"minimum_bid": minimum}
        )

    previous_bidder_id = listing.highest_bidder_id
    bid = Bid(
        id=uuid.uuid4(),
        listing_id=listing.id,
        bidder_id=user.id,
        amount=body.amount,
        created_at=now,
    )
    db.add(bid)
    listing.current_price = body.amount
    listing.bid_count = (listing.bid_count or 0) + 1
    listing.highest_bidder_id = user.id
    listing.updated_at = now
    add_event(
        db,
        BID_PLACED,
        {
            "listing_id": str(listing.id),
            "seller_id": str(listing.seller_id),
            "bid_id": str(bid.id),
            "bidder_id": str(user.id),
            "amount": body.amount,
            "previous_bidder_id": str(previous_bidder_id) if previous_bidder_id else None,
            "request_id": get_request_id(),
        },
        now,
    )
    record_public_event(  # 056 Demo F: last, so the commit order is the stream order
        db,
        PublicEventType.bid_accepted,
        listing.id,
        bid.id,
        bid_accepted_payload(listing, bid, user.display_name),
        now,
    )
    db.commit()
    return BidPlacedOut(
        id=bid.id,
        listing_id=listing.id,
        amount=bid.amount,
        created_at=bid.created_at,
        current_price=listing.current_price,
        bid_count=listing.bid_count,
        minimum_bid=minimum_bid(listing.starting_price, listing.current_price),
    )


@router.get(
    "/listings/{listing_id}/bids",
    response_model=BidPage,
    responses=errors((404, "listing_not_found"), (422, "validation_error")),
)
def bid_history(
    listing_id: uuid.UUID,
    viewer: OptionalUser,
    db: DB,
    page: PageNo = 1,
    page_size: PageSize = 50,
) -> BidPage:
    """B-6.b: display name, amount and time, newest first. No emails (AC-18)."""
    listing = db.get(Listing, listing_id)
    if listing is None or not _visible(listing, viewer):
        raise _not_found()
    total = db.scalar(select(func.count()).where(Bid.listing_id == listing_id)) or 0
    rows = db.execute(
        select(Bid, User.display_name)
        .join(User, User.id == Bid.bidder_id)
        .where(Bid.listing_id == listing_id)
        .order_by(Bid.created_at.desc(), Bid.amount.desc())
        .offset((page - 1) * page_size)
        .limit(page_size)
    )
    return BidPage(
        items=[
            BidOut(
                id=bid.id,
                bidder=BidderRef(display_name=name),
                amount=bid.amount,
                created_at=bid.created_at,
            )
            for bid, name in rows
        ],
        page=page,
        page_size=page_size,
        total=total,
    )


@router.get(
    "/users/me/bids",
    response_model=MyBidPage,
    tags=["users"],
    responses=errors((401, "not_authenticated"), (422, "validation_error")),
)
def my_bids(
    user: CurrentUser, db: DB, clock: Clock, page: PageNo = 1, page_size: PageSize = 20
) -> MyBidPage:
    """W-6.a: the listings I bid on, my highest bid, and whether I lead or won."""
    mine = (
        select(
            Bid.listing_id.label("listing_id"),
            func.max(Bid.amount).label("my_highest_bid"),
            func.max(Bid.created_at).label("my_last_bid_at"),
        )
        .where(Bid.bidder_id == user.id)
        .group_by(Bid.listing_id)
        .subquery()
    )
    total = db.scalar(select(func.count()).select_from(mine)) or 0
    rows = db.execute(
        select(Listing, User, mine.c.my_highest_bid, mine.c.my_last_bid_at)
        .join(mine, mine.c.listing_id == Listing.id)
        .join(User, User.id == Listing.seller_id)
        .order_by(mine.c.my_last_bid_at.desc(), Listing.id)
        .offset((page - 1) * page_size)
        .limit(page_size)
    ).all()
    winners = winners_of(db, [row[0] for row in rows])
    ids = [row[0].id for row in rows]
    covers = cover_refs(db, ids)
    colours = badge_colours(db, ids)
    now = clock()
    items = []
    for listing, seller, highest, last_at in rows:
        closed = listing.status == ListingStatus.closed.value
        items.append(
            MyBidOut(
                listing=public_view(
                    listing,
                    seller,
                    now,
                    winners.get(listing.winner_id),
                    photos=covers[listing.id],
                    badges=colours.get(listing.id, []),
                ),
                my_highest_bid=highest,
                my_last_bid_at=last_at,
                is_highest_bidder=listing.highest_bidder_id == user.id,
                is_winner=(listing.winner_id == user.id) if closed else None,
            )
        )
    return MyBidPage(items=items, page=page, page_size=page_size, total=total)


# ---------- internal routes (the worker, spec 005) ----------


@internal_router.get(
    "/listings/{listing_id}/bidders",
    response_model=BidderIdsOut,
    responses=errors((404, "listing_not_found")),
)
def listing_bidders(listing_id: uuid.UUID, db: DB) -> BidderIdsOut:
    """ME-9: include everyone who bid, even if they no longer hold the highest bid."""
    if db.get(Listing, listing_id) is None:
        raise _not_found()
    bidder_ids = db.scalars(
        select(Bid.bidder_id).where(Bid.listing_id == listing_id).distinct().order_by(Bid.bidder_id)
    )
    return BidderIdsOut(user_ids=list(bidder_ids))


def _closed_view(db: Session, listing: Listing, now) -> SellerListingOut:
    seller = db.get(User, listing.seller_id)
    return load_seller_view(db, listing, seller, now, winner_of(db, listing))


@internal_router.post(
    "/listings/{listing_id}/close",
    response_model=SellerListingOut,
    responses=errors(
        (404, "listing_not_found"),
        (409, "not_due"),
        (409, "invalid_transition"),
        (422, "validation_error"),
    ),
)
def close_listing(
    listing_id: uuid.UUID, db: DB, clock: Clock, request: Request
) -> SellerListingOut:
    """B-9.a / B-10: close a live listing whose `ends_at` has passed, exactly once.

    Already closed: 200 and nothing changes. Before `ends_at`: 409 not_due with `ends_at`
    in the body. Never live: 409 invalid_transition.
    """
    listing = load_for_update(db, listing_id)
    now = clock()
    if listing.status == ListingStatus.closed.value:
        db.rollback()
        return _closed_view(db, listing, now)
    if listing.status != ListingStatus.live.value or listing.ends_at is None:
        raise ProblemError(
            409, "invalid_transition", f"Cannot close a listing in {listing.status}."
        )
    if now < listing.ends_at:
        raise ProblemError(
            409,
            "not_due",
            "The auction has not reached ends_at.",
            extra={"ends_at": listing.ends_at.isoformat()},
        )

    result = decide(listing)
    listing.status = ListingStatus.closed.value
    listing.closed_at = now
    listing.updated_at = now
    listing.outcome = result.outcome.value
    listing.winner_id = result.winner_id
    listing.final_price = result.final_price
    record_status(
        db,
        listing,
        ListingStatus.live.value,
        ListingStatus.closed.value,
        {"code": "auction_ended", "message": "", "details": {"outcome": result.outcome.value}},
        now,
    )
    add_event(
        db,
        AUCTION_CLOSED,
        {
            "listing_id": str(listing.id),
            "seller_id": str(listing.seller_id),
            "outcome": result.outcome.value,
            "winner_id": str(result.winner_id) if result.winner_id else None,
            "final_price": result.final_price,
            "request_id": get_request_id(),
        },
        now,
    )
    record_public_event(
        db,
        PublicEventType.auction_closed,
        listing.id,
        listing.id,
        auction_closed_payload(listing),
        now,
    )
    # 056 J2: a closed auction cannot promote a pending proposal.
    staged_keys = discard_proposal(db, listing, now)
    db.commit()
    for key in staged_keys:
        request.app.state.file_store.delete_or_log(key)
    return _closed_view(db, listing, now)


@internal_router.get("/listings/due", response_model=DueListingsOut)
def due_listings(db: DB, clock: Clock) -> DueListingsOut:
    """The `live` listings whose `ends_at` has passed, soonest first (the worker's sweeper)."""
    ids = db.scalars(
        select(Listing.id)
        .where(Listing.status == ListingStatus.live.value, Listing.ends_at <= clock())
        .order_by(Listing.ends_at, Listing.id)
    ).all()
    return DueListingsOut(listing_ids=list(ids))
