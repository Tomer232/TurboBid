import type { ListingDetailOut } from "@/lib/api/types";
import { standingFromMyBids, type AuctionPosition, type MyBidLookup } from "./bid-standing";

/**
 * What a fresh read says after a bid request whose outcome is unknown (056 Demo G, G2 lost
 * 201): the 201 never arrived, so the bid may or may not have been accepted.
 *
 * - `clear`: at `bidCount` the viewer is not leading (outbid, or no bid at all): another
 *   attempt may be offered, after a fresh confirmation.
 * - `leading`: the bid, or a later one of theirs, was accepted. No new attempt.
 * - `closed`: the auction has closed or passed its deadline on the server's clock.
 * - `unverified`: the reads did not settle it. Never read as "no bid"; ask again.
 *
 * How the bid form uses it, with `live = useLiveListing(...)`:
 *
 * 1. `placeBid` rejects with no answer from the server (network error, timeout, 5xx, a
 *    response that cannot be read): the outcome is unknown. Keep submitting disabled and
 *    drop the confirmed amount. A 4xx with a structured error is a known rejection, not this.
 * 2. `const recovery = await live.recoverBid()`. It never places a bid.
 * 3. `live.canBidAfter(recovery)`: re-enable the form for a fresh amount and a fresh
 *    explicit confirmation. Check it again on every render: it turns false as soon as the
 *    count, the account, the listing or the close moves, and the normal minimum-changed
 *    path takes over.
 * 4. `leading` or `closed`: stay disabled; `live.standing` and `live.listing` already show
 *    why, from the same reads.
 * 5. `unverified`: stay disabled and offer an explicit "check again" that calls
 *    `recoverBid()` once more. Retry only on the person's action, never in a loop and never
 *    by posting again; after sign-in or reconnect, recover before re-enabling.
 */
export type BidRecovery = DecidedRecovery | UnverifiedRecovery;

export interface DecidedRecovery {
  status: "clear" | "leading" | "closed";
  viewerId: string;
  listingId: string;
  /** The listing's bid count that both the public and the private read describe. */
  bidCount: number;
}

export interface UnverifiedRecovery {
  status: "unverified";
  reason: UnverifiedReason;
}

/**
 * - `failed`: a read failed.
 * - `incomplete`: the viewer's bids could not all be read consistently (more pages than one
 *   search reads, or pages reordered by a bid placed meanwhile) and this listing was not found.
 * - `moved`: the auction moved on while it was being read.
 * - `superseded`: the account or listing changed, or the page closed, during the read.
 * - `no_viewer`: nobody who can bid is signed in.
 */
export type UnverifiedReason = "failed" | "incomplete" | "moved" | "superseded" | "no_viewer";

export function unverified(reason: UnverifiedReason): UnverifiedRecovery {
  return { status: "unverified", reason };
}

/**
 * Decides from a listing read and the viewer's bids read after it. Read in that order, a
 * viewer absent from every page had no bid among the listing's `bid_count` bids.
 */
export function decideRecovery(listing: ListingDetailOut, myBids: MyBidLookup, viewerId: string): BidRecovery {
  const decided = (status: DecidedRecovery["status"]): DecidedRecovery => ({
    status,
    viewerId,
    listingId: listing.id,
    bidCount: listing.bid_count,
  });
  if (listing.status === "closed" || pastDeadline(listing)) return decided("closed");

  const record = standingFromMyBids(myBids, viewerId, listing);
  if (record === null) return unverified("incomplete");
  if (record.closed) return decided("closed");
  if (record.bidCount !== listing.bid_count) return unverified("moved");
  return decided(record.standing === "leading" ? "leading" : "clear");
}

/** Whether a `clear` answer still holds for this viewer and the auction as it now stands. */
export function allowsNewAttempt(
  recovery: BidRecovery,
  listing: AuctionPosition,
  viewerId: string | null,
  hasEnded: boolean,
): boolean {
  return (
    recovery.status === "clear" &&
    recovery.viewerId === viewerId &&
    recovery.listingId === listing.id &&
    recovery.bidCount === listing.bid_count &&
    listing.status === "live" &&
    !hasEnded
  );
}

function pastDeadline(listing: ListingDetailOut): boolean {
  return listing.ends_at !== null && Date.parse(listing.server_time) >= Date.parse(listing.ends_at);
}
