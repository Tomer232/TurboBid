import { act, renderHook } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SessionContext } from "@/components/session/SessionProvider";
import type { BidOut, ListingDetailOut, ListingOut, MyBidPage, UserOut } from "@/lib/api/types";
import { LiveFeed } from "@/lib/live/feed";
import {
  FakeEventSource,
  FakeTab,
  LISTING_A,
  LISTING_B,
  bidEvent,
  bidIdFor,
  bidRow,
  closedEvent,
  control,
  listingAt,
} from "@/lib/live/testkit";
import { jsonResponse } from "../../../test/render";
import { PULSE_MS, useLiveListing } from "./useLiveListing";

/** 056 Demo G1–G3: the detail page's auction state, fed by a real LiveFeed on a fake
 * EventSource and by a fake listing-service whose answers the test can hold back and
 * release in the worst order. Payloads follow the service's 201 and event schemas. */

const feedHarness = vi.hoisted(() => ({ feed: null as unknown }));
vi.mock("@/lib/live/feed", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/live/feed")>();
  return { ...actual, liveFeed: () => feedHarness.feed };
});

const T0 = "2026-12-16T09:30:00+00:00";
// The viewer's public name is the same as every other bidder's in the fixtures: leadership
// must never follow from it.
const BUYER: UserOut = { id: "buyer-1", display_name: "Dana", locale: "en" };
const SELLER: UserOut = { id: "seller", display_name: "Seller", locale: "he" };
// Priced above the first listing's rows, so a stray row from it would show.
const OTHER_LISTING = listingAt(3, T0, { id: LISTING_B });

interface Service {
  listing: ListingDetailOut;
  bids: BidOut[];
  myBids: MyBidPage;
  /** Every request fails as a network error. */
  down: boolean;
  /** Public reads wait in `held` until the test releases them. */
  holdPublicReads: boolean;
}

let service: Service;
let held: (() => void)[];
let requests: string[];
let sources: FakeEventSource[];
let tab: FakeTab;
let feed: LiveFeed;

/** The real 201 body of `POST /listings/{id}/bids`. */
function created(count: number, listingId = LISTING_A) {
  const price = 150_000 + (count - 1) * 500;
  return {
    id: bidIdFor(count),
    listing_id: listingId,
    amount: price,
    created_at: T0,
    current_price: price,
    bid_count: count,
    minimum_bid: price + 500,
  };
}

function myBids(listing: ListingDetailOut, standing: { leading: boolean; winner?: boolean | null } | null): MyBidPage {
  if (standing === null) return { items: [], total: 0 };
  const item = {
    listing: listing as unknown as ListingOut,
    my_highest_bid: 150_000,
    my_last_bid_at: T0,
    is_highest_bidder: standing.leading,
    is_winner: standing.winner ?? null,
  };
  return { items: [item], total: 1 };
}

function serveListingService() {
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
    const url = String(input);
    requests.push(url);
    if (service.down) throw new TypeError("Failed to fetch");
    // The answer as of the moment the request arrives; it may be delivered much later.
    const isOther = url.includes(LISTING_B);
    let body: unknown = isOther ? OTHER_LISTING : service.listing;
    if (url.includes("/users/me/bids")) body = service.myBids;
    else if (url.endsWith("/bids")) body = isOther ? { items: [], total: 0 } : { items: service.bids, total: service.bids.length };
    if (service.holdPublicReads && !url.includes("/users/me/")) {
      return new Promise<Response>((resolve) => held.push(() => resolve(jsonResponse(200, body))));
    }
    return jsonResponse(200, body);
  });
}

const publicReads = () => requests.filter((url) => url.endsWith(`/listings/${LISTING_A}`)).length;
const privateReads = () => requests.filter((url) => url.includes("/users/me/")).length;
const settle = () => act(() => vi.advanceTimersByTimeAsync(0));

async function releaseHeld(order: "oldest first" | "newest first" = "oldest first") {
  const waiting = order === "oldest first" ? held : [...held].reverse();
  held = [];
  for (const release of waiting) release();
  await settle();
}

function renderLive(user: UserOut | null = BUYER, listing = service.listing, bids = service.bids) {
  const wrapper = ({ children }: { children: ReactNode }) => (
    <SessionContext.Provider value={{ user, setUser: () => {} }}>{children}</SessionContext.Provider>
  );
  return renderHook(({ initial }) => useLiveListing(initial.listing, initial.bids), {
    wrapper,
    initialProps: { initial: { listing, bids } },
  });
}

function stream(index = sources.length - 1): FakeEventSource {
  return sources[index];
}

async function sendLive(type: string, data: object) {
  act(() => stream().send(type, data));
  await settle();
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(Date.parse(T0));
  service = {
    listing: listingAt(1, T0),
    bids: [bidRow(1)],
    myBids: { items: [], total: 0 },
    down: false,
    holdPublicReads: false,
  };
  held = [];
  requests = [];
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
  feedHarness.feed = feed;
  serveListingService();
});

afterEach(() => {
  vi.useRealTimers();
});

describe("own bid and its echo (G1)", () => {
  for (const order of ["201 first", "echo first"] as const) {
    it(`${order}: one state, one pulse, a lead confirmed by the 201`, async () => {
      const { result } = renderLive();
      await sendLive("ready", control("40"));

      const echo = bidEvent(2, { cursor: "41" });
      if (order === "echo first") await sendLive("bid.accepted", echo);
      act(() => result.current.applyBid(created(2)));
      if (order === "201 first") await sendLive("bid.accepted", echo);

      expect(result.current.listing).toMatchObject({ bid_count: 2, current_price: 150_500, minimum_bid: 151_000 });
      expect(result.current.bids.map((bid) => bid.id)).toEqual([bidIdFor(2), bidIdFor(1)]);
      expect(result.current.pulse).toEqual({ price: 150_500, key: 1 });
      expect(result.current.standing).toBe("leading");
    });
  }

  it("a 201 changes nothing until it arrives: no price is shown for a bid still in flight", async () => {
    const { result } = renderLive();
    await sendLive("ready", control("40"));
    const before = result.current.listing;
    await act(() => vi.advanceTimersByTimeAsync(2_000));
    expect(result.current.listing).toBe(before);
    expect(result.current.standing).toBeNull();
  });
});

describe("the price pulse (G1)", () => {
  it(`lasts ${PULSE_MS} ms and never comes on load, an unchanged read, a repeat or a replay`, async () => {
    const { result } = renderLive();
    expect(result.current.pulse).toBeNull();
    await sendLive("ready", control("40"));
    expect(publicReads()).toBe(1);
    expect(result.current.pulse).toBeNull();

    await sendLive("bid.accepted", bidEvent(2, { cursor: "41" }));
    expect(result.current.pulse).toEqual({ price: 150_500, key: 1 });
    await act(() => vi.advanceTimersByTimeAsync(PULSE_MS - 1));
    expect(result.current.pulse).not.toBeNull();
    await act(() => vi.advanceTimersByTimeAsync(1));
    expect(result.current.pulse).toBeNull();

    await sendLive("bid.accepted", bidEvent(2, { cursor: "41" }));
    act(() => stream().fail(2));
    await act(() => vi.advanceTimersByTimeAsync(5_000));
    await sendLive("bid.accepted", bidEvent(2, { cursor: "41" }));
    await sendLive("ready", control("41"));
    expect(result.current.pulse).toBeNull();
    expect(result.current.bids).toHaveLength(2);
  });

  it("a burst retargets one pulse at the latest price and keeps every row", async () => {
    const { result } = renderLive();
    await sendLive("ready", control("40"));
    await sendLive("bid.accepted", bidEvent(2, { cursor: "41" }));
    await act(() => vi.advanceTimersByTimeAsync(200));
    await sendLive("bid.accepted", bidEvent(3, { cursor: "42" }));
    expect(result.current.pulse).toEqual({ price: 151_000, key: 2 });

    // The first pulse's end does not cut the retargeted one short.
    await act(() => vi.advanceTimersByTimeAsync(PULSE_MS - 200));
    expect(result.current.pulse?.price).toBe(151_000);
    await act(() => vi.advanceTimersByTimeAsync(200));
    expect(result.current.pulse).toBeNull();
    expect(result.current.bids.map((bid) => bid.id)).toEqual([3, 2, 1].map(bidIdFor));
  });
});

describe("recovery (G3)", () => {
  it("drop, three missed bids, two reconnects and an older read last: the latest state wins, once", async () => {
    const { result } = renderLive();
    service.holdPublicReads = true;
    await sendLive("ready", control("40")); // its read is held and will answer last
    await sendLive("bid.accepted", bidEvent(2, { cursor: "41" }));

    act(() => stream().fail(0));
    expect(result.current.connection).toBe("reconnecting");
    act(() => stream().fail(2));
    await act(() => vi.advanceTimersByTimeAsync(5_000));
    act(() => stream().fail(2));
    await act(() => vi.advanceTimersByTimeAsync(10_000));
    expect(stream().url).toBe("/api/listing/live/events?after=41");
    for (const [count, cursor] of [[3, "42"], [4, "43"], [5, "44"]] as const) {
      act(() => stream().send("bid.accepted", bidEvent(count, { cursor })));
    }
    await sendLive("ready", control("44"));
    expect(result.current.connection).toBe("live");
    expect(result.current.pulse).toEqual({ price: 152_000, key: 2 });

    await releaseHeld("newest first");
    expect(result.current.listing).toMatchObject({ bid_count: 5, current_price: 152_000, minimum_bid: 152_500 });
    expect(result.current.bids.map((bid) => bid.id)).toEqual([5, 4, 3, 2, 1].map(bidIdFor));
    expect(result.current.pulse?.key).toBe(2);
  });

  it("a reset reads canonical data again", async () => {
    const { result } = renderLive();
    await sendLive("ready", control("40"));
    service.listing = listingAt(3, "2026-12-16T09:30:10+00:00");
    service.bids = [bidRow(3), bidRow(2), bidRow(1)];
    await sendLive("reset", control("90"));
    expect(publicReads()).toBe(2);
    expect(result.current.listing.bid_count).toBe(3);
    expect(result.current.bids).toHaveLength(3);
  });

  it("while the stream is down, a poll shows a new bid within 6 s; polling stops once live", async () => {
    const { result } = renderLive();
    await sendLive("ready", control("40"));
    act(() => stream().fail(0));
    service.listing = listingAt(2, "2026-12-16T09:30:02+00:00");
    service.bids = [bidRow(2), bidRow(1)];

    await act(() => vi.advanceTimersByTimeAsync(5_000));
    expect(result.current.listing.bid_count).toBe(2);
    expect(result.current.bids).toHaveLength(2);

    await sendLive("ready", control("41"));
    const readsWhenLive = publicReads();
    await act(() => vi.advanceTimersByTimeAsync(14_000));
    expect(publicReads()).toBe(readsWhenLive);
  });

  it("two failed refreshes in a row mark the figures stale until one succeeds", async () => {
    const { result } = renderLive();
    await sendLive("ready", control("40"));
    service.down = true;
    act(() => stream().fail(0));
    await act(() => vi.advanceTimersByTimeAsync(5_000));
    expect(result.current.stale).toBe(false);
    await act(() => vi.advanceTimersByTimeAsync(5_000));
    expect(result.current.stale).toBe(true);

    service.down = false;
    await act(() => vi.advanceTimersByTimeAsync(5_000));
    expect(result.current.stale).toBe(false);
  });

  it("a failed recovery read is retried every 5 s even while the stream is live", async () => {
    renderLive();
    await sendLive("ready", control("40"));
    service.down = true;
    await sendLive("reset", control("90"));
    service.down = false;
    const afterFailure = publicReads();
    await act(() => vi.advanceTimersByTimeAsync(5_000));
    expect(publicReads()).toBe(afterFailure + 1);
    await act(() => vi.advanceTimersByTimeAsync(10_000));
    expect(publicReads()).toBe(afterFailure + 1);
  });

  it("requests during a read in flight are answered by one more read, not one each", async () => {
    const { result } = renderLive();
    service.holdPublicReads = true;
    await sendLive("ready", control("40"));
    await sendLive("reset", control("90"));
    await sendLive("reset", control("91"));
    act(() => {
      void result.current.refresh();
    });
    expect(publicReads()).toBe(1);
    await releaseHeld();
    expect(publicReads()).toBe(2);
    await releaseHeld();
    expect(publicReads()).toBe(2);
  });

  it("history newer than the listing read beside it never leads the price", async () => {
    const { result } = renderLive();
    service.bids = [bidRow(2), bidRow(1)]; // the listing read still says one bid
    await sendLive("ready", control("40"));
    expect(result.current.bids.map((bid) => bid.id)).toEqual([bidIdFor(1)]);
    await sendLive("bid.accepted", bidEvent(2, { cursor: "41" }));
    expect(result.current.bids.map((bid) => bid.id)).toEqual([bidIdFor(2), bidIdFor(1)]);
  });
});

describe("hidden tab and closure (G3)", () => {
  it("pauses while hidden, catches up on return, and a phone that slept finds the auction closed", async () => {
    service.myBids = myBids(service.listing, { leading: true });
    const { result } = renderLive();
    await sendLive("ready", control("40"));
    expect(result.current.standing).toBe("leading");

    act(() => tab.show("hidden"));
    expect(result.current.connection).toBe("paused");
    expect(stream().closed).toBe(true);
    const readsBeforeSleep = requests.length;
    await act(() => vi.advanceTimersByTimeAsync(60_000));
    expect(requests).toHaveLength(readsBeforeSleep);

    const closed = listingAt(1, "2026-12-17T10:00:00+00:00", {
      status: "closed",
      outcome: "sold",
      final_price: 150_000,
      winner: { display_name: "Dana" },
    });
    service.listing = closed;
    service.myBids = myBids(closed, { leading: true, winner: true });
    vi.setSystemTime(Date.parse("2026-12-17T10:00:00+00:00"));
    act(() => tab.show("visible"));
    await settle();

    expect(result.current.listing.status).toBe("closed");
    expect(result.current.connection).toBe("idle");
    expect(result.current.hasEnded).toBe(false);
    expect(result.current.standing).toBe("won");
    const readsAfterClose = requests.length;
    await act(() => vi.advanceTimersByTimeAsync(30_000));
    expect(requests).toHaveLength(readsAfterClose);
    expect(feed.subscriberCount).toBe(0);
  });

  it("a closing event reads once for the winner and a late live read cannot reopen", async () => {
    const { result } = renderLive();
    await sendLive("ready", control("40"));
    service.holdPublicReads = true;
    await sendLive("reset", control("90")); // a read of the still-live auction, held

    service.holdPublicReads = false;
    service.listing = listingAt(1, "2026-12-17T09:30:01+00:00", {
      status: "closed",
      outcome: "sold",
      final_price: 150_000,
      winner: { display_name: "Dana" },
    });
    await sendLive("auction.closed", closedEvent(1));
    expect(result.current.listing).toMatchObject({ status: "closed", outcome: "sold", winner: null });

    // The held live read answers first, then the closing read that waited behind it.
    await releaseHeld();
    expect(result.current.listing).toMatchObject({ status: "closed", outcome: "sold", bid_count: 1 });
    expect(result.current.listing.winner).toEqual({ display_name: "Dana" });
    expect(result.current.connection).toBe("idle");
  });

  it("closing is counted on the server's clock, whatever the device's says", async () => {
    vi.setSystemTime(Date.parse(T0) + 60 * 60 * 1000);
    const { result } = renderLive(BUYER, listingAt(1, T0, { ends_at: "2026-12-16T09:30:02+00:00" }));
    expect(result.current.hasEnded).toBe(false);
    await act(() => vi.advanceTimersByTimeAsync(2_000));
    expect(result.current.nowMs).toBe(Date.parse("2026-12-16T09:30:02+00:00"));
    expect(result.current.hasEnded).toBe(true);
    expect(result.current.listing.status).toBe("live");
  });
});

describe("the viewer's standing (G1, G2)", () => {
  it("follows the authorized read when someone with the same display name outbids", async () => {
    service.myBids = myBids(service.listing, { leading: true });
    const { result } = renderLive();
    await sendLive("ready", control("40"));
    expect(result.current.standing).toBe("leading");

    let answerStanding: () => void = () => {};
    vi.mocked(globalThis.fetch).mockImplementationOnce(
      () =>
        new Promise<Response>((resolve) => {
          answerStanding = () => resolve(jsonResponse(200, myBids(listingAt(2, T0), { leading: false })));
        }),
    );
    await sendLive("bid.accepted", bidEvent(2, { cursor: "41", bidder_display_name: BUYER.display_name }));
    expect(result.current.standing).toBeNull();

    answerStanding();
    await settle();
    expect(result.current.standing).toBe("outbid");
  });

  it("guests and the seller make no private request", async () => {
    for (const user of [null, SELLER]) {
      const { result, unmount } = renderLive(user);
      await sendLive("ready", control("40"));
      await sendLive("bid.accepted", bidEvent(2, { cursor: "41" }));
      await act(() => result.current.refresh());
      expect(result.current.standing).toBeNull();
      unmount();
    }
    expect(privateReads()).toBe(0);
  });

  it("after a lost 201, a refresh shows the accepted bid and the confirmed lead", async () => {
    const { result } = renderLive();
    await sendLive("ready", control("40"));
    // The server accepted the bid; the 201 never arrived and the echo has not either.
    service.listing = listingAt(2, "2026-12-16T09:30:03+00:00");
    service.bids = [bidRow(2, BUYER.display_name), bidRow(1)];
    service.myBids = myBids(service.listing, { leading: true });
    expect(result.current.listing.bid_count).toBe(1);

    await act(() => result.current.refresh());
    expect(result.current.listing.bid_count).toBe(2);
    expect(result.current.bids[0].id).toBe(bidIdFor(2));
    expect(result.current.standing).toBe("leading");
  });
});

describe("lifecycle", () => {
  it("switching listing starts over and ignores the old listing's late answers", async () => {
    const { result, rerender } = renderLive();
    await sendLive("ready", control("40"));
    service.holdPublicReads = true;
    await sendLive("reset", control("90"));
    const applyOldBid = result.current.applyBid;

    rerender({ initial: { listing: OTHER_LISTING, bids: [] } });
    expect(result.current.listing.id).toBe(LISTING_B);
    expect(result.current.bids).toEqual([]);

    await releaseHeld();
    act(() => applyOldBid(created(2)));
    await sendLive("bid.accepted", bidEvent(2, { cursor: "41" }));
    expect(result.current.listing).toMatchObject({ id: LISTING_B, bid_count: 3, current_price: 151_000 });
    expect(result.current.bids).toEqual([]);
    expect(result.current.pulse).toBeNull();
    expect(feed.subscriberCount).toBe(1);
  });

  it("unmounting unsubscribes, stops timers and ignores answers still in flight", async () => {
    const { unmount } = renderLive();
    await sendLive("ready", control("40"));
    service.holdPublicReads = true;
    await sendLive("reset", control("90"));
    unmount();
    expect(feed.subscriberCount).toBe(0);
    await releaseHeld();
    const requestsAtUnmount = requests.length;
    await act(() => vi.advanceTimersByTimeAsync(60_000));
    expect(requests).toHaveLength(requestsAtUnmount);
  });
});
