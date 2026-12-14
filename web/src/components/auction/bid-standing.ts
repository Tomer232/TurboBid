import type { BidPlacedOut, ListingDetailOut, MyBidOut } from "@/lib/api/types";

/** Where the signed-in viewer stands in one auction (056 Demo G). It comes only from the
 * viewer's own authorized answers, `GET /users/me/bids` and their own 201, never from a bid
 * row's display name, which two bidders can share. */
export type BidStanding = "leading" | "outbid" | "won" | "lost";

/** The part of the auction a standing depends on. */
export type AuctionPosition = Pick<ListingDetailOut, "id" | "bid_count" | "status">;

/** One authorized answer, and the auction state it describes. */
export interface StandingRecord {
  viewerId: string;
  listingId: string;
  /** null: the viewer has not bid on this listing. */
  standing: BidStanding | null;
  /** The listing's bid count when the answer was read. */
  bidCount: number;
  closed: boolean;
}

/** What every page of the viewer's bids says about one listing: their entry for it, no entry
 * on any page, or pages that could not all be read consistently (see findMyBid). */
export type MyBidLookup = { kind: "found"; item: MyBidOut } | { kind: "absent" } | { kind: "incomplete" };

/** The record for one listing in the viewer's bids, or null when the pages cannot tell.
 * `seen` is the auction as this browser knew it when the read started: a viewer absent from
 * every page had not bid by then, so a later bid, theirs from another tab included, calls for
 * a new read. */
export function standingFromMyBids(
  lookup: MyBidLookup,
  viewerId: string,
  seen: AuctionPosition,
): StandingRecord | null {
  const listingId = seen.id;
  if (lookup.kind === "incomplete") return null;
  if (lookup.kind === "absent") {
    return { viewerId, listingId, standing: null, bidCount: seen.bid_count, closed: seen.status === "closed" };
  }
  const { item } = lookup;
  const closed = item.listing.status === "closed";
  const live: BidStanding = item.is_highest_bidder ? "leading" : "outbid";
  return {
    viewerId,
    listingId,
    standing: closed ? (item.is_winner ? "won" : "lost") : live,
    bidCount: item.listing.bid_count,
    closed,
  };
}

/** An accepted bid is the highest at the count it produced. */
export function standingFromOwnBid(placed: BidPlacedOut, viewerId: string, listingId: string): StandingRecord {
  return { viewerId, listingId, standing: "leading", bidCount: placed.bid_count, closed: false };
}

/** Keeps the answer that has seen more of the auction; answers arrive in any order. */
export function newerStanding(current: StandingRecord | null, incoming: StandingRecord): StandingRecord {
  if (current === null || current.viewerId !== incoming.viewerId || current.listingId !== incoming.listingId) {
    return incoming;
  }
  if (incoming.bidCount !== current.bidCount) return incoming.bidCount > current.bidCount ? incoming : current;
  return current.closed && !incoming.closed ? current : incoming;
}

function describes(record: StandingRecord | null, listing: AuctionPosition, viewerId: string): record is StandingRecord {
  return record !== null && record.viewerId === viewerId && record.listingId === listing.id;
}

function describesNow(record: StandingRecord | null, listing: AuctionPosition, viewerId: string): record is StandingRecord {
  return (
    describes(record, listing, viewerId) &&
    record.bidCount === listing.bid_count &&
    record.closed === (listing.status === "closed")
  );
}

/** The standing to show, or null while it is unknown or describes an older auction state. */
export function confirmedStanding(
  record: StandingRecord | null,
  listing: AuctionPosition,
  viewerId: string | null,
): BidStanding | null {
  if (viewerId === null || !describesNow(record, listing, viewerId)) return null;
  return record.standing;
}

/** Whether an authorized answer covers the auction as it stands now, "no bid" included: until
 * then a signed-in bidder's standing is unknown, which is not the same as having no bid. */
export function isStandingSettled(
  record: StandingRecord | null,
  listing: AuctionPosition,
  viewerId: string | null,
): boolean {
  return viewerId === null || describesNow(record, listing, viewerId);
}

/** Whether to read the viewer's bids again: the answer held is for someone else, or the
 * auction has moved on since it was read. Every new bid counts, since one placed from the
 * viewer's other tab reaches this one as an anonymous event. */
export function needsStandingCheck(
  record: StandingRecord | null,
  listing: AuctionPosition,
  viewerId: string | null,
): boolean {
  if (viewerId === null) return false;
  if (!describes(record, listing, viewerId)) return true;
  return record.bidCount < listing.bid_count || (listing.status === "closed" && !record.closed);
}
