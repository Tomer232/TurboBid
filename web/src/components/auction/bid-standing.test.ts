import { describe, expect, it } from "vitest";
import type { ListingOut, MyBidPage } from "@/lib/api/types";
import { LISTING_A, LISTING_B, listingAt } from "@/lib/live/testkit";
import {
  confirmedStanding,
  needsStandingCheck,
  newerStanding,
  standingFromMyBids,
  standingFromOwnBid,
  type StandingRecord,
} from "./bid-standing";

const VIEWER = "buyer-1";
const T0 = "2026-12-16T09:30:00+00:00";

function page(count: number, leading: boolean, overrides: Partial<ListingOut> = {}, total = 1): MyBidPage {
  const listing = { ...listingAt(count, T0), ...overrides } as unknown as ListingOut;
  const isClosed = listing.status === "closed";
  return {
    items: [{ listing, my_highest_bid: 1, my_last_bid_at: T0, is_highest_bidder: leading, is_winner: isClosed ? leading : null }],
    total,
  };
}

function record(standing: StandingRecord["standing"], bidCount: number, closed = false): StandingRecord {
  return { viewerId: VIEWER, listingId: LISTING_A, standing, bidCount, closed };
}

describe("standing from authorized answers (056 Demo G)", () => {
  it("reads leading, outbid, won and lost from the viewer's bids", () => {
    expect(standingFromMyBids(page(2, true), VIEWER, LISTING_A)?.standing).toBe("leading");
    expect(standingFromMyBids(page(2, false), VIEWER, LISTING_A)?.standing).toBe("outbid");
    expect(standingFromMyBids(page(2, true, { status: "closed" }), VIEWER, LISTING_A)).toMatchObject({ standing: "won", closed: true });
    expect(standingFromMyBids(page(2, false, { status: "closed" }), VIEWER, LISTING_A)?.standing).toBe("lost");
  });

  it("a listing missing from a complete page means no bid; from a partial page, unknown", () => {
    expect(standingFromMyBids({ items: [], total: 0 }, VIEWER, LISTING_A)?.standing).toBeNull();
    expect(standingFromMyBids(page(2, true, { id: LISTING_B }, 150), VIEWER, LISTING_A)).toBeNull();
  });

  it("keeps the answer that has seen more bids, whatever order they arrive in", () => {
    const own = standingFromOwnBid({ id: "b", amount: 1, current_price: 1, minimum_bid: 2, bid_count: 3 }, VIEWER, LISTING_A);
    const older = record("outbid", 2);
    expect(newerStanding(own, older)).toBe(own);
    expect(newerStanding(older, own)).toBe(own);
    expect(newerStanding(record("leading", 3, true), record("leading", 3))).toMatchObject({ closed: true });
  });

  it("shows a standing only for the bid count and state it describes", () => {
    const live = listingAt(3, T0);
    expect(confirmedStanding(record("leading", 3), live, VIEWER)).toBe("leading");
    expect(confirmedStanding(record("leading", 2), live, VIEWER)).toBeNull();
    expect(confirmedStanding(record("leading", 3), live, "someone-else")).toBeNull();
    expect(confirmedStanding(record("leading", 3), live, null)).toBeNull();
    expect(confirmedStanding(record("leading", 3), { ...live, status: "closed" }, VIEWER)).toBeNull();
  });

  it("re-reads a bidder when the auction moves on, never a viewer who has not bid", () => {
    const live = listingAt(3, T0);
    expect(needsStandingCheck(null, live, VIEWER)).toBe(true);
    expect(needsStandingCheck(record("leading", 2), live, VIEWER)).toBe(true);
    expect(needsStandingCheck(record("leading", 3), live, VIEWER)).toBe(false);
    expect(needsStandingCheck(record("leading", 3), { ...live, status: "closed" }, VIEWER)).toBe(true);
    expect(needsStandingCheck(record(null, 0), live, VIEWER)).toBe(false);
    expect(needsStandingCheck(null, live, null)).toBe(false);
  });
});
