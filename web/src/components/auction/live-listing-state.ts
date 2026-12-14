import type { BidOut, BidPlacedOut, ListingDetailOut } from "@/lib/api/types";
import {
  applyBidHistory,
  applyFeedEvents,
  applyListingSnapshot,
  applyOwnBid,
  liveAuction,
  pulsePrice,
  type LiveAuction,
} from "@/lib/live/auction-state";
import type { ListingEvent } from "@/lib/live/events";
import { newerStanding, type StandingRecord } from "./bid-standing";

/** The state behind `useLiveListing` (056 Demo G): the merged auction, the price pulse and
 * the viewer's standing, changed only by these actions so that every merge is pure. */

/** A newly accepted price. `key` grows with every pulse, so a burst retargets one pulse. */
export interface PricePulse {
  price: number;
  key: number;
}

export interface LiveListingState {
  auction: LiveAuction<ListingDetailOut>;
  pulse: PricePulse | null;
  pulseCount: number;
  standing: StandingRecord | null;
  /** A full read (listing and history) has seen the auction closed. A closing event alone
   * names no winner and may leave rows unseen, so until then the close is still read for. */
  closureRead: boolean;
  /** The bid count of the listing read that `reserve_met` was last taken from. No event
   * carries the reserve, so it lags behind a bid the feed brought until a read sees that bid. */
  reserveReadAt: number;
}

export type LiveListingAction =
  | { type: "opened"; listing: ListingDetailOut; bids: BidOut[] }
  | { type: "read"; listing: ListingDetailOut; bids: BidOut[] }
  /** A listing read without its history: badges, documents and facts have no event. */
  | { type: "facts"; listing: ListingDetailOut }
  | { type: "events"; events: readonly ListingEvent[] }
  | { type: "own_bid"; listingId: string; placed: BidPlacedOut }
  | { type: "standing"; record: StandingRecord }
  | { type: "pulse_ended"; key: number };

export function openLiveListing(listing: ListingDetailOut, bids: BidOut[]): LiveListingState {
  return {
    auction: liveAuction(listing, bids),
    pulse: null,
    pulseCount: 0,
    standing: null,
    closureRead: listing.status === "closed",
    reserveReadAt: listing.bid_count,
  };
}

export function liveListingReducer(state: LiveListingState, action: LiveListingAction): LiveListingState {
  switch (action.type) {
    case "opened":
      return openLiveListing(action.listing, action.bids);
    case "read": {
      if (action.listing.id !== state.auction.listing.id) return state;
      const merged = withAuction(state, applyBidHistory(applyListingSnapshot(state.auction, action.listing), action.bids));
      const read = withReadReserve(merged, state, action.listing);
      const closureRead = action.listing.status === "closed";
      return closureRead && !read.closureRead ? { ...read, closureRead } : read;
    }
    case "facts":
      if (action.listing.id !== state.auction.listing.id) return state;
      return withReadReserve(withAuction(state, applyListingSnapshot(state.auction, action.listing)), state, action.listing);
    case "events":
      return withAuction(state, applyFeedEvents(state.auction, action.events));
    case "own_bid":
      // A 201 that comes back after the page moved to another listing is not about this one.
      if (action.listingId !== state.auction.listing.id) return state;
      return withAuction(state, applyOwnBid(state.auction, action.placed));
    case "standing": {
      if (action.record.listingId !== state.auction.listing.id) return state;
      const standing = newerStanding(state.standing, action.record);
      return standing === state.standing ? state : { ...state, standing };
    }
    case "pulse_ended":
      return state.pulse?.key === action.key ? { ...state, pulse: null } : state;
  }
}

function withAuction(state: LiveListingState, auction: LiveAuction<ListingDetailOut>): LiveListingState {
  if (auction === state.auction) return state;
  const price = pulsePrice(state.auction, auction);
  if (price === null) return { ...state, auction };
  const key = state.pulseCount + 1;
  return { ...state, auction, pulse: { price, key }, pulseCount: key };
}

/**
 * Takes `reserve_met` from a listing read that has seen at least the bids the shown reserve
 * was read at; a read that started before a later bid keeps the shown one, so a late answer
 * never turns "met" back to "not met".
 */
function withReadReserve(merged: LiveListingState, before: LiveListingState, read: ListingDetailOut): LiveListingState {
  const isCurrent = read.bid_count >= before.reserveReadAt;
  const reserveMet = isCurrent ? read.reserve_met : before.auction.listing.reserve_met;
  const reserveReadAt = isCurrent ? read.bid_count : before.reserveReadAt;
  const listing = merged.auction.listing;
  if (listing.reserve_met === reserveMet && merged.reserveReadAt === reserveReadAt) return merged;
  const auction = listing.reserve_met === reserveMet ? merged.auction : { ...merged.auction, listing: { ...listing, reserve_met: reserveMet } };
  return { ...merged, auction, reserveReadAt };
}

/**
 * The history rows to show. A history read can be newer than the listing read beside it;
 * its rows above the current price wait until the price reaches them, so the history never
 * leads the price.
 */
export function bidsUpToPrice(auction: LiveAuction<ListingDetailOut>): BidOut[] {
  const price = auction.listing.current_price;
  if (price === null) return [];
  const shown = auction.bids.filter((bid) => bid.amount <= price);
  return shown.length === auction.bids.length ? auction.bids : shown;
}
