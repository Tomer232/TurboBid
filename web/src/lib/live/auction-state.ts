import type { BidOut, BidPlacedOut, ListingOut } from "@/lib/api/types";
import type { AuctionClosedEvent, BidAcceptedEvent, ListingEvent } from "./events";

/** One listing's auction as the browser shows it, merged from every source that reports it
 * (056 Demo G): listing reads, bid history reads, the bidder's own 201 and the live feed.
 * They arrive in any order and any of them can be late or repeated, so each merge keeps
 * whichever source has seen more of the auction:
 *
 * - Bids are never removed and each raises the count, so a higher `bid_count` is newer.
 *   Price, minimum and end time travel with the count; an older answer never lowers them.
 * - `closed` is final: nothing reopens the auction.
 * - History rows are merged by bid ID, so every accepted bid appears once.
 * - The rest of the listing (badges, documents, facts) comes from the latest listing read
 *   by `server_time`.
 *
 * A repeated event, history page or 201 returns the same object, so it costs no render. */

/** The listing fields this module reconciles; the rest of `L` passes through untouched. */
export type AuctionListing = Pick<
  ListingOut,
  | "id"
  | "status"
  | "current_price"
  | "minimum_bid"
  | "bid_count"
  | "ends_at"
  | "outcome"
  | "final_price"
  | "winner"
  | "server_time"
>;

export interface LiveAuction<L extends AuctionListing> {
  listing: L;
  /** Newest first, one row per bid ID. */
  bids: BidOut[];
}

/** The fields a bid moves. `ends_at` is absent from a 201, which leaves it as it was. */
type BidNumbers = Pick<AuctionListing, "current_price" | "minimum_bid" | "bid_count"> &
  Partial<Pick<AuctionListing, "ends_at">>;

export function liveAuction<L extends AuctionListing>(listing: L, bids: BidOut[]): LiveAuction<L> {
  return { listing, bids: mergeBids([], bids) };
}

/** A listing read: an initial load, a 5 s fallback poll, a refresh on recovery. */
export function applyListingSnapshot<L extends AuctionListing>(
  state: LiveAuction<L>,
  incoming: L,
): LiveAuction<L> {
  const current = state.listing;
  if (incoming.id !== current.id) return state;
  const isLate = Date.parse(incoming.server_time) < Date.parse(current.server_time);
  let listing = isLate ? current : incoming;
  if (incoming.bid_count < current.bid_count) listing = withNumbers(listing, current);
  else if (incoming.bid_count > current.bid_count) listing = withNumbers(listing, incoming);
  if (current.status === "closed" && incoming.status !== "closed") {
    listing = withClosure(listing, current);
  } else if (incoming.status === "closed" && listing.status !== "closed") {
    listing = withClosure(listing, incoming);
  }
  // A late read that changed nothing must not cost a render.
  return withListing(state, isLate && sameAuction(listing, current) ? current : listing);
}

/** A bid history read. It adds rows only: its `total` and amounts do not move the price,
 * which comes with its minimum from the listing read or the feed. */
export function applyBidHistory<L extends AuctionListing>(
  state: LiveAuction<L>,
  bids: BidOut[],
): LiveAuction<L> {
  const merged = mergeBids(state.bids, bids);
  return merged === state.bids ? state : { ...state, bids: merged };
}

/** This browser's accepted bid (201). It moves the numbers only; the row, with its time and
 * the bidder's public name, comes from the feed or the next history read. */
export function applyOwnBid<L extends AuctionListing>(
  state: LiveAuction<L>,
  placed: BidPlacedOut,
): LiveAuction<L> {
  if (placed.bid_count <= state.listing.bid_count) return state;
  return withListing(state, withNumbers(state.listing, placed));
}

/** Feed events for this listing, in commit order; a replayed batch at once. */
export function applyFeedEvents<L extends AuctionListing>(
  state: LiveAuction<L>,
  events: readonly ListingEvent[],
): LiveAuction<L> {
  let next = state;
  for (const event of events) {
    if (event.listing_id !== state.listing.id) continue;
    next = event.type === "bid.accepted" ? applyBidAccepted(next, event) : applyClosed(next, event);
  }
  return next;
}

/**
 * The price to pulse after a merge, or null. A pulse means a running auction gained at
 * least one bid since `before`: never on the first load, an unchanged poll, a repeat, a
 * stale replay, a history page or a closed auction. Pass the state from before a whole
 * batch, so a burst or a replay pulses once, at its latest price.
 */
export function pulsePrice<L extends AuctionListing>(
  before: LiveAuction<L>,
  after: LiveAuction<L>,
): number | null {
  const grew = after.listing.bid_count > before.listing.bid_count;
  return grew && after.listing.status !== "closed" ? after.listing.current_price : null;
}

function applyBidAccepted<L extends AuctionListing>(
  state: LiveAuction<L>,
  event: BidAcceptedEvent,
): LiveAuction<L> {
  const row: BidOut = {
    id: event.bid_id,
    amount: event.price,
    created_at: event.accepted_at,
    bidder: { display_name: event.bidder_display_name },
  };
  const withRow = applyBidHistory(state, [row]);
  if (event.bid_count <= state.listing.bid_count) return withRow;
  const numbers = {
    current_price: event.price,
    minimum_bid: event.minimum_bid,
    bid_count: event.bid_count,
    ends_at: event.ends_at,
  };
  return withListing(withRow, withNumbers(withRow.listing, numbers));
}

function applyClosed<L extends AuctionListing>(
  state: LiveAuction<L>,
  event: AuctionClosedEvent,
): LiveAuction<L> {
  let listing = state.listing;
  if (event.bid_count > listing.bid_count) {
    // Bids this browser never saw: the final price is the only one known, and a full read
    // brings the rows.
    const price = event.final_price ?? listing.current_price;
    listing = { ...listing, current_price: price, bid_count: event.bid_count };
  }
  if (listing.status !== "closed") {
    listing = {
      ...listing,
      status: "closed",
      outcome: event.outcome,
      final_price: event.final_price,
      ends_at: event.ends_at,
    };
  }
  return withListing(state, listing);
}

function withNumbers<L extends AuctionListing>(listing: L, numbers: BidNumbers): L {
  return {
    ...listing,
    current_price: numbers.current_price,
    minimum_bid: numbers.minimum_bid,
    bid_count: numbers.bid_count,
    ends_at: numbers.ends_at === undefined ? listing.ends_at : numbers.ends_at,
  };
}

function withClosure<L extends AuctionListing>(listing: L, closed: AuctionListing): L {
  return {
    ...listing,
    status: closed.status,
    outcome: closed.outcome,
    final_price: closed.final_price,
    winner: closed.winner,
    ends_at: closed.ends_at,
  };
}

function withListing<L extends AuctionListing>(state: LiveAuction<L>, listing: L): LiveAuction<L> {
  return listing === state.listing ? state : { ...state, listing };
}

function sameAuction(a: AuctionListing, b: AuctionListing): boolean {
  return (
    a.status === b.status &&
    a.current_price === b.current_price &&
    a.minimum_bid === b.minimum_bid &&
    a.bid_count === b.bid_count &&
    a.ends_at === b.ends_at &&
    a.outcome === b.outcome &&
    a.final_price === b.final_price &&
    a.winner?.display_name === b.winner?.display_name
  );
}

/** Rows newest first. Within one listing each accepted bid is above the one before, so the
 * amount orders them even when two clocks disagree. */
function mergeBids(rows: BidOut[], incoming: BidOut[]): BidOut[] {
  const known = new Set(rows.map((row) => row.id));
  const added = incoming.filter((row) => {
    if (known.has(row.id)) return false;
    known.add(row.id);
    return true;
  });
  if (added.length === 0) return rows;
  return [...rows, ...added].sort((a, b) => b.amount - a.amount);
}
