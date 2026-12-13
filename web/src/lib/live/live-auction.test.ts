import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ListingDetailOut } from "@/lib/api/types";
import {
  applyBidHistory,
  applyFeedEvents,
  applyListingSnapshot,
  applyOwnBid,
  liveAuction,
  pulsePrice,
  type LiveAuction,
} from "./auction-state";
import { LiveFeed, type FeedStatus } from "./feed";
import { FakeEventSource, FakeTab, LISTING_A, bidEvent, bidIdFor, bidRow, control, listingAt } from "./testkit";

/** The feed and the reconciliation together, the way a page uses them: several views of one
 * listing on one tab, each holding its own state, fed by one stream and by HTTP reads that
 * the test resolves in the worst order. */

type State = LiveAuction<ListingDetailOut>;

let sources: FakeEventSource[];
let tab: FakeTab;
let feed: LiveFeed;

beforeEach(() => {
  vi.useFakeTimers();
  sources = [];
  tab = new FakeTab();
  feed = new LiveFeed({
    url: "/api/listing/live/events",
    openSource: (url) => {
      const source = new FakeEventSource(url);
      sources.push(source);
      return source;
    },
    visibility: tab,
  });
});

afterEach(() => {
  vi.useRealTimers();
});

/** One view of the listing: a card, the detail page, the seller's view. */
function view(initial: State) {
  const record = {
    state: initial,
    pulses: [] as number[],
    refreshes: 0,
    status: "idle" as FeedStatus,
  };
  const apply = (next: State) => {
    const pulse = pulsePrice(record.state, next);
    if (pulse !== null) record.pulses.push(pulse);
    record.state = next;
  };
  const unsubscribe = feed.subscribe(LISTING_A, {
    onEvents: (events) => apply(applyFeedEvents(record.state, events)),
    onRecover: () => {
      record.refreshes += 1;
    },
    onStatus: (status) => {
      record.status = status;
    },
  });
  return { record, apply, unsubscribe };
}

describe("several views of one listing on one stream (G1, G3)", () => {
  it("agree on price, count, minimum and history through a reconnect and a late read", () => {
    const loaded = liveAuction(listingAt(1, "2026-12-16T09:30:00+00:00"), [bidRow(1)]);
    const card = view(loaded);
    const detail = view(loaded);
    const stream = sources[0];
    expect(sources).toHaveLength(1);
    stream.send("ready", control("40"));
    expect([card.record.refreshes, detail.record.refreshes]).toEqual([1, 1]);

    // The detail page's refresh goes out now and answers last, older than what follows.
    const slowRead = listingAt(1, "2026-12-16T09:30:01+00:00");

    // This tab bids; another bidder's echo arrives before this tab's 201.
    stream.send("bid.accepted", bidEvent(2, { cursor: "41" }));
    detail.apply(applyOwnBid(detail.record.state, {
      id: bidIdFor(2), amount: 150_500, current_price: 150_500, minimum_bid: 151_000, bid_count: 2,
    }));

    // The stream drops; three bids are committed meanwhile; the browser reconnects twice.
    stream.fail(0);
    expect(card.record.status).toBe("reconnecting");
    stream.send("bid.accepted", bidEvent(3, { cursor: "42" }));
    stream.fail(2);
    vi.advanceTimersByTime(5_000);
    const resumed = sources[1];
    expect(resumed.url).toBe("/api/listing/live/events?after=42");
    for (const [count, cursor] of [[3, "42"], [4, "43"], [5, "44"]] as const) {
      resumed.send("bid.accepted", bidEvent(count, { cursor }));
    }
    resumed.send("ready", control("44"));
    expect(card.record.status).toBe("live");

    detail.apply(applyBidHistory(applyListingSnapshot(detail.record.state, slowRead), [bidRow(1)]));

    for (const { record } of [card, detail]) {
      expect(record.state.listing).toMatchObject({ bid_count: 5, current_price: 152_000, minimum_bid: 152_500 });
      expect(record.state.bids.map((bid) => bid.id)).toEqual([5, 4, 3, 2, 1].map(bidIdFor));
      expect(record.pulses).toEqual([150_500, 151_000, 152_000]);
    }
    expect(card.record.state.bids).toEqual(detail.record.state.bids);
  });

  it("a view that unmounts stops hearing events while the others carry on", () => {
    const loaded = liveAuction(listingAt(0, "2026-12-16T09:30:00+00:00"), []);
    const card = view(loaded);
    const detail = view(loaded);
    sources[0].send("ready", control("40"));
    card.unsubscribe();
    sources[0].send("bid.accepted", bidEvent(1));
    expect(card.record.state).toBe(loaded);
    expect(detail.record.state.listing.bid_count).toBe(1);
    expect(feed.subscriberCount).toBe(1);
  });
});
