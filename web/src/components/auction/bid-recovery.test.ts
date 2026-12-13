import { describe, expect, it } from "vitest";
import type { ListingOut, MyBidPage } from "@/lib/api/types";
import { LISTING_A, LISTING_B, listingAt } from "@/lib/live/testkit";
import { allowsNewAttempt, decideRecovery, type BidRecovery } from "./bid-recovery";

/** 056 Demo G2 lost 201: what a fresh listing read, then the viewer's bids, decide. */

const VIEWER = "buyer-1";
const T0 = "2026-12-16T09:30:00+00:00";
const NO_BIDS: MyBidPage = { items: [], total: 0 };

function myBidsAt(count: number, leading: boolean, overrides: Partial<ListingOut> = {}): MyBidPage {
  const listing = { ...listingAt(count, T0), ...overrides } as unknown as ListingOut;
  const closed = listing.status === "closed";
  return {
    items: [{ listing, my_highest_bid: 1, my_last_bid_at: T0, is_highest_bidder: leading, is_winner: closed ? leading : null }],
    total: 1,
  };
}

function decided(status: "clear" | "leading" | "closed", bidCount: number): BidRecovery {
  return { status, viewerId: VIEWER, listingId: LISTING_A, bidCount };
}

describe("decideRecovery", () => {
  it("the lost 201 was accepted: the viewer leads, no new attempt", () => {
    expect(decideRecovery(listingAt(2, T0), myBidsAt(2, true), VIEWER)).toEqual(decided("leading", 2));
  });

  it("the bid was not accepted and the viewer has never bid here: clear at that count", () => {
    expect(decideRecovery(listingAt(1, T0), NO_BIDS, VIEWER)).toEqual(decided("clear", 1));
  });

  it("the viewer has bid but been outbid: clear", () => {
    expect(decideRecovery(listingAt(3, T0), myBidsAt(3, false), VIEWER)).toEqual(decided("clear", 3));
  });

  it("a missing listing on an incomplete page is unverified, never 'no bid'", () => {
    const otherListingOnly = { ...myBidsAt(4, false, { id: LISTING_B }), total: 101 };
    expect(decideRecovery(listingAt(1, T0), otherListingOnly, VIEWER)).toEqual({
      status: "unverified",
      reason: "incomplete",
    });
  });

  it("the viewer's bids describe a newer count than the listing read: unverified", () => {
    expect(decideRecovery(listingAt(2, T0), myBidsAt(3, false), VIEWER)).toEqual({
      status: "unverified",
      reason: "moved",
    });
  });

  it("closed, past the deadline on the server's clock, or closed in the viewer's bids: blocked", () => {
    expect(decideRecovery(listingAt(2, T0, { status: "closed" }), NO_BIDS, VIEWER)).toEqual(decided("closed", 2));
    const pastDeadline = listingAt(2, "2026-12-17T09:30:00+00:00");
    expect(decideRecovery(pastDeadline, NO_BIDS, VIEWER)).toEqual(decided("closed", 2));
    expect(decideRecovery(listingAt(2, T0), myBidsAt(2, false, { status: "closed" }), VIEWER)).toEqual(
      decided("closed", 2),
    );
  });
});

describe("allowsNewAttempt", () => {
  const live = { id: LISTING_A, bid_count: 1, status: "live" as const };

  it("holds only for clear, the same viewer and listing, the same count, live and before the deadline", () => {
    const clear = decided("clear", 1);
    expect(allowsNewAttempt(clear, live, VIEWER, false)).toBe(true);
    expect(allowsNewAttempt(clear, { ...live, bid_count: 2 }, VIEWER, false)).toBe(false);
    expect(allowsNewAttempt(clear, live, "buyer-2", false)).toBe(false);
    expect(allowsNewAttempt(clear, live, null, false)).toBe(false);
    expect(allowsNewAttempt(clear, { ...live, id: LISTING_B }, VIEWER, false)).toBe(false);
    expect(allowsNewAttempt(clear, { ...live, status: "closed" }, VIEWER, false)).toBe(false);
    expect(allowsNewAttempt(clear, live, VIEWER, true)).toBe(false);
  });

  it("never for leading, closed or unverified", () => {
    expect(allowsNewAttempt(decided("leading", 1), live, VIEWER, false)).toBe(false);
    expect(allowsNewAttempt(decided("closed", 1), live, VIEWER, false)).toBe(false);
    expect(allowsNewAttempt({ status: "unverified", reason: "failed" }, live, VIEWER, false)).toBe(false);
  });
});
