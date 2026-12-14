import type { ListingOut } from "@/lib/api/types";
import {
  applyFeedEvents,
  applyListingSnapshot,
  pulsePrice,
  type AuctionListing,
  type LiveAuction,
} from "@/lib/live/auction-state";
import type { ListingEvent } from "@/lib/live/events";

/** The auction figures a private row shows: what `auction-state` reconciles, plus the
 * opening price shown before the first bid. */
export type AuctionFigures = AuctionListing & Pick<ListingOut, "starting_price">;

/** 056 Demo G: the auctions of a private page (My bids, My listings, the seller view), merged
 * from its authorized reads and the public feed's events. A read never moves a price back or
 * reopens an auction an event already closed. */
export interface LiveAuctions {
  figures: ReadonlyMap<string, AuctionFigures>;
  /** Grows by one with each newly accepted price of that listing. */
  pulseKeys: ReadonlyMap<string, number>;
}

export const NO_AUCTIONS: LiveAuctions = { figures: new Map(), pulseKeys: new Map() };

/** Only the figures are kept, so the state stays the size of the list, not of its listings. */
function figuresOf(listing: AuctionFigures): AuctionFigures {
  return {
    id: listing.id,
    status: listing.status,
    starting_price: listing.starting_price,
    current_price: listing.current_price,
    minimum_bid: listing.minimum_bid,
    bid_count: listing.bid_count,
    ends_at: listing.ends_at,
    outcome: listing.outcome,
    final_price: listing.final_price,
    winner: listing.winner,
    server_time: listing.server_time,
  };
}

function asAuction(figures: AuctionFigures): LiveAuction<AuctionFigures> {
  return { listing: figures, bids: [] };
}

function gainedBid(before: AuctionFigures, after: AuctionFigures): boolean {
  return pulsePrice(asAuction(before), asAuction(after)) !== null;
}

/** A whole-list read. Its listings replace the set followed, so a listing that left the
 * list leaves the state too; one already known keeps whichever source has seen more bids. */
export function withReadListings(state: LiveAuctions, listings: readonly AuctionFigures[]): LiveAuctions {
  const figures = new Map<string, AuctionFigures>();
  const pulseKeys = new Map<string, number>();
  for (const listing of listings) {
    const known = state.figures.get(listing.id);
    const read = figuresOf(listing);
    const merged = known ? applyListingSnapshot(asAuction(known), read).listing : read;
    figures.set(listing.id, merged);
    const pulseKey = (state.pulseKeys.get(listing.id) ?? 0) + (known && gainedBid(known, merged) ? 1 : 0);
    if (pulseKey > 0) pulseKeys.set(listing.id, pulseKey);
  }
  return { figures, pulseKeys };
}

/** Feed events, in commit order. An event for a listing the page does not show is ignored;
 * a repeat or a stale replay returns the same state. */
export function withFeedEvents(state: LiveAuctions, events: readonly ListingEvent[]): LiveAuctions {
  let figures = state.figures;
  let pulseKeys = state.pulseKeys;
  for (const listingId of new Set(events.map((event) => event.listing_id))) {
    const known = figures.get(listingId);
    if (!known) continue;
    const merged = applyFeedEvents(asAuction(known), events).listing;
    if (merged === known) continue;
    figures = new Map(figures).set(listingId, merged);
    if (gainedBid(known, merged)) pulseKeys = new Map(pulseKeys).set(listingId, (pulseKeys.get(listingId) ?? 0) + 1);
  }
  return figures === state.figures ? state : { figures, pulseKeys };
}
