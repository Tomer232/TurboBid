import { describe, expect, it } from "vitest";
import type { BidPlacedOut } from "@/lib/api/types";
import {
  applyBidHistory,
  applyFeedEvents,
  applyListingSnapshot,
  applyOwnBid,
  liveAuction,
  pulsePrice,
} from "./auction-state";
import { parseFeedEvent, type ListingEvent } from "./events";
import { LISTING_B, bidEvent, bidIdFor, bidRow, closedEvent, listingAt } from "./testkit";

const T0 = "2026-12-16T09:30:00+00:00";
const T1 = "2026-12-16T09:30:05+00:00";
const T2 = "2026-12-16T09:30:10+00:00";

function events(...payloads: object[]): ListingEvent[] {
  return payloads.map((payload) => {
    const type = (payload as { type: string }).type;
    return parseFeedEvent(type, JSON.stringify(payload)) as ListingEvent;
  });
}

function placed(count: number): BidPlacedOut {
  const price = 150_000 + (count - 1) * 500;
  return { id: bidIdFor(count), amount: price, current_price: price, minimum_bid: price + 500, bid_count: count };
}

const opening = () => liveAuction(listingAt(0, T0), []);

describe("own 201 and its feed echo, in either order (G1)", () => {
  it("201 first: the price moves and pulses once; the echo adds the row without a second pulse", () => {
    const start = opening();
    const afterOwn = applyOwnBid(start, placed(1));
    expect(afterOwn.listing).toMatchObject({ current_price: 150_000, minimum_bid: 150_500, bid_count: 1 });
    expect(afterOwn.bids).toEqual([]);
    expect(pulsePrice(start, afterOwn)).toBe(150_000); // the first bid pulses even at the opening price

    const afterEcho = applyFeedEvents(afterOwn, events(bidEvent(1)));
    expect(afterEcho.bids.map((bid) => bid.id)).toEqual([bidIdFor(1)]);
    expect(pulsePrice(afterOwn, afterEcho)).toBeNull();
  });

  it("echo first: the 201 that follows changes nothing", () => {
    const start = opening();
    const afterEcho = applyFeedEvents(start, events(bidEvent(1)));
    expect(pulsePrice(start, afterEcho)).toBe(150_000);
    expect(applyOwnBid(afterEcho, placed(1))).toBe(afterEcho);
  });

  it("a 201 that lands after someone outbid it does not move the price back", () => {
    const outbid = applyFeedEvents(opening(), events(bidEvent(1), bidEvent(2)));
    expect(applyOwnBid(outbid, placed(1))).toBe(outbid);
  });
});

describe("late and repeated answers (G3: latest state wins, every bid once)", () => {
  it("drop the stream, miss three bids, reconnect twice and process an older HTTP response last", () => {
    let state = applyBidHistory(applyListingSnapshot(opening(), listingAt(2, T1)), [bidRow(2), bidRow(1)]);
    const beforeReplay = state;

    state = applyFeedEvents(state, events(bidEvent(3), bidEvent(4), bidEvent(5)));
    expect(pulsePrice(beforeReplay, state)).toBe(152_000); // one pulse, at the latest price

    const afterSecondReplay = applyFeedEvents(state, events(bidEvent(4), bidEvent(5)));
    expect(afterSecondReplay).toBe(state);

    const olderRead = listingAt(3, T0, { badges: [{ id: "stale" } as never] });
    state = applyBidHistory(applyListingSnapshot(state, olderRead), [bidRow(3), bidRow(2), bidRow(1)]);
    expect(state).toBe(afterSecondReplay);
    expect(state.listing).toMatchObject({ current_price: 152_000, minimum_bid: 152_500, bid_count: 5, badges: [] });
    expect(state.bids.map((bid) => bid.amount)).toEqual([152_000, 151_500, 151_000, 150_500, 150_000]);
  });

  it("a newer read with fewer bids than the feed keeps the feed's numbers and takes its facts", () => {
    const fed = applyFeedEvents(opening(), events(bidEvent(1), bidEvent(2)));
    const read = listingAt(1, T2, { badges: [{ id: "fresh" } as never] });
    const state = applyListingSnapshot(fed, read);
    expect(state.listing).toMatchObject({ bid_count: 2, current_price: 150_500, server_time: T2 });
    expect(state.listing.badges).toEqual([{ id: "fresh" }]);
  });

  it("a newer read with more bids moves the numbers forward", () => {
    const state = applyListingSnapshot(applyFeedEvents(opening(), events(bidEvent(1))), listingAt(4, T1));
    expect(state.listing).toMatchObject({ bid_count: 4, current_price: 151_500, minimum_bid: 152_000 });
  });

  it("a history page restores older rows without erasing newer ones", () => {
    const fed = applyFeedEvents(opening(), events(bidEvent(1), bidEvent(2), bidEvent(3)));
    const restored = applyBidHistory(fed, [bidRow(1)]);
    expect(restored).toBe(fed);
    const longer = applyBidHistory(liveAuction(listingAt(3, T1), [bidRow(3)]), [bidRow(2), bidRow(1)]);
    expect(longer.bids.map((bid) => bid.id)).toEqual([bidIdFor(3), bidIdFor(2), bidIdFor(1)]);
  });

  it("keeps two bidders with the same public name as two rows", () => {
    const state = applyFeedEvents(opening(), events(bidEvent(1), bidEvent(2)));
    expect(state.bids.map((bid) => bid.bidder.display_name)).toEqual(["Dana", "Dana"]);
    expect(new Set(state.bids.map((bid) => bid.id)).size).toBe(2);
  });

  it("ignores events and reads for another listing", () => {
    const start = opening();
    expect(applyFeedEvents(start, events(bidEvent(1, { listing_id: LISTING_B })))).toBe(start);
    expect(applyListingSnapshot(start, listingAt(3, T2, { id: LISTING_B }))).toBe(start);
  });
});

describe("closure is terminal (B-9, ADR 015 Recovery)", () => {
  it("a late live read never reopens a closed auction", () => {
    const closed = applyFeedEvents(applyListingSnapshot(opening(), listingAt(2, T1)), events(closedEvent(2)));
    expect(closed.listing).toMatchObject({ status: "closed", outcome: "sold", final_price: 150_500 });
    const late = applyListingSnapshot(closed, listingAt(2, T0));
    expect(late).toBe(closed);
    const laterButStale = applyListingSnapshot(closed, listingAt(2, T2));
    expect(laterButStale.listing).toMatchObject({ status: "closed", outcome: "sold", server_time: T2 });
  });

  it("the canonical closed read brings the winner the event does not carry", () => {
    const closed = applyFeedEvents(applyListingSnapshot(opening(), listingAt(2, T1)), events(closedEvent(2)));
    const read = listingAt(2, T2, {
      status: "closed",
      outcome: "sold",
      final_price: 150_500,
      winner: { display_name: "Dana" },
    });
    expect(applyListingSnapshot(closed, read).listing.winner).toEqual({ display_name: "Dana" });
  });

  it("a closed read before a replayed bid keeps the bid's numbers and stays closed", () => {
    const closedRead = listingAt(1, T2, { status: "closed", outcome: "sold", final_price: 150_000 });
    const state = applyFeedEvents(applyListingSnapshot(opening(), closedRead), events(bidEvent(1)));
    expect(state.listing).toMatchObject({ status: "closed", bid_count: 1 });
    expect(state.bids).toHaveLength(1);
  });

  it("a closure that reports bids never seen takes its final price, and does not pulse", () => {
    const start = applyListingSnapshot(opening(), listingAt(1, T1));
    const closed = applyFeedEvents(start, events(closedEvent(3)));
    expect(closed.listing).toMatchObject({ status: "closed", bid_count: 3, current_price: 151_000 });
    expect(pulsePrice(start, closed)).toBeNull();
    expect(applyFeedEvents(closed, events(closedEvent(3)))).toBe(closed);
  });

  it("an auction with no bids closes without a price", () => {
    const closed = applyFeedEvents(opening(), events(closedEvent(0)));
    expect(closed.listing).toMatchObject({ status: "closed", outcome: "no_bids", current_price: null });
    expect(pulsePrice(opening(), closed)).toBeNull();
  });
});

describe("pulse eligibility (G: no pulse on load, poll, repeat, rejection, stale replay)", () => {
  it("an unchanged poll does not pulse", () => {
    const loaded = applyListingSnapshot(opening(), listingAt(2, T1));
    const polled = applyListingSnapshot(loaded, listingAt(2, T2));
    expect(polled.listing.server_time).toBe(T2);
    expect(pulsePrice(loaded, polled)).toBeNull();
  });

  it("a fallback poll that finds a new bid pulses, at the polled price", () => {
    const loaded = applyListingSnapshot(opening(), listingAt(2, T1));
    expect(pulsePrice(loaded, applyListingSnapshot(loaded, listingAt(3, T2)))).toBe(151_000);
  });

  it("a stale replay, a history page and a repeated closure do not pulse", () => {
    const state = applyFeedEvents(opening(), events(bidEvent(1), bidEvent(2)));
    expect(pulsePrice(state, applyFeedEvents(state, events(bidEvent(1))))).toBeNull();
    expect(pulsePrice(state, applyBidHistory(state, [bidRow(1)]))).toBeNull();
    expect(pulsePrice(state, applyFeedEvents(state, events(closedEvent(2))))).toBeNull();
  });
});
