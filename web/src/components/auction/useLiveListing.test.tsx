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
import type { BidRecovery } from "./bid-recovery";
import { FACTS_REFRESH_MS, PULSE_MS, RECOVERY_DELAYS_MS, useLiveListing } from "./useLiveListing";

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
  /** When set, `GET /users/me/bids?page=N` answers with entry N - 1 (or fails past the end),
   * in place of `myBids`. */
  myBidPages: MyBidPage[] | null;
  /** Only this page of the viewer's bids waits in `held`. */
  holdMyBidPage: number | null;
  /** Only this page of the viewer's bids fails as a network error. */
  downMyBidPage: number | null;
  /** Every request fails as a network error. */
  down: boolean;
  /** Public reads wait in `held` until the test releases them. */
  holdPublicReads: boolean;
  /** The viewer's own bids fail as a network error; public reads still answer. */
  privateDown: boolean;
  /** Public reads fail as a network error; the viewer's own bids still answer. */
  publicDown: boolean;
  /** Reads of the viewer's own bids wait in `held` too. */
  holdPrivateReads: boolean;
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

/** The viewer's bids on 150 listings over two pages of 100, `mine` (this listing, if given)
 * on the second. */
function twoPagesOfBids(mine: MyBidPage["items"][number] | null): MyBidPage[] {
  const elsewhere = (index: number) => ({
    ...myBids(listingAt(1, T0, { id: `other-${index}` }), { leading: false }).items[0],
  });
  const first = Array.from({ length: 100 }, (_, index) => elsewhere(index));
  const second = Array.from({ length: mine === null ? 50 : 49 }, (_, index) => elsewhere(100 + index));
  if (mine !== null) second.splice(10, 0, mine);
  return [
    { items: first, total: 150 },
    { items: second, total: 150 },
  ];
}

function serveListingService() {
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
    const url = String(input);
    requests.push(url);
    const isPrivate = url.includes("/users/me/");
    if (service.down || (isPrivate ? service.privateDown : service.publicDown)) throw new TypeError("Failed to fetch");
    // The answer as of the moment the request arrives; it may be delivered much later.
    const isOther = url.includes(LISTING_B);
    let body: unknown = isOther ? OTHER_LISTING : service.listing;
    const myBidPage = Number(new URL(url, "http://local").searchParams.get("page") ?? "1");
    if (url.includes("/users/me/bids")) {
      if (myBidPage === service.downMyBidPage) throw new TypeError("Failed to fetch");
      body = service.myBidPages === null ? service.myBids : service.myBidPages[myBidPage - 1];
      if (body === undefined) throw new TypeError("Failed to fetch");
      if (myBidPage === service.holdMyBidPage) {
        return new Promise<Response>((resolve) => held.push(() => resolve(jsonResponse(200, body))));
      }
    } else if (url.endsWith("/bids")) body = isOther ? { items: [], total: 0 } : { items: service.bids, total: service.bids.length };
    if (isPrivate ? service.holdPrivateReads : service.holdPublicReads) {
      return new Promise<Response>((resolve) => held.push(() => resolve(jsonResponse(200, body))));
    }
    return jsonResponse(200, body);
  });
}

const publicReads = () => requests.filter((url) => url.endsWith(`/listings/${LISTING_A}`)).length;
const privateReads = () => requests.filter((url) => url.includes("/users/me/")).length;
const laterPageReads = () => requests.filter((url) => url.includes("/users/me/bids?page=")).length;
const historyReads = () => requests.filter((url) => url.endsWith(`/listings/${LISTING_A}/bids`)).length;
const settle = () => act(() => vi.advanceTimersByTimeAsync(0));

async function releaseHeld(order: "oldest first" | "newest first" = "oldest first") {
  const waiting = order === "oldest first" ? held : [...held].reverse();
  held = [];
  for (const release of waiting) release();
  await settle();
}

/** The signed-in account; a rerender after changing it is a sign-in as someone else. */
let sessionUser: UserOut | null;

function renderLive(user: UserOut | null = BUYER, listing = service.listing, bids = service.bids) {
  sessionUser = user;
  const wrapper = ({ children }: { children: ReactNode }) => (
    <SessionContext.Provider value={{ user: sessionUser, setUser: () => {} }}>{children}</SessionContext.Provider>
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
    myBidPages: null,
    holdMyBidPage: null,
    downMyBidPage: null,
    down: false,
    holdPublicReads: false,
    privateDown: false,
    publicDown: false,
    holdPrivateReads: false,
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
  Reflect.deleteProperty(document, "visibilityState");
});

/** Shows or hides the page for the hook's own retries; the feed watches `tab`. */
function showDocument(state: DocumentVisibilityState) {
  Object.defineProperty(document, "visibilityState", { configurable: true, get: () => state });
  act(() => {
    document.dispatchEvent(new Event("visibilitychange"));
  });
}

/** Lets time pass on a healthy stream: the server's heartbeat keeps it from being judged dead. */
async function advanceHealthy(ms: number) {
  for (let left = ms; left > 0; left -= 10_000) {
    await act(() => vi.advanceTimersByTimeAsync(Math.min(10_000, left)));
    act(() => stream().send("heartbeat", control("40")));
  }
}

function closedListing(serverTime = "2026-12-17T09:30:01+00:00"): ListingDetailOut {
  return listingAt(1, serverTime, {
    status: "closed",
    outcome: "sold",
    final_price: 150_000,
    winner: { display_name: "Dana" },
  });
}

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

describe("standing reconciliation (G1, G2)", () => {
  const OTHER_BUYER: UserOut = { id: "buyer-2", display_name: "Dana", locale: "he" };

  it("a first bid from another tab on the same account is found when the count moves", async () => {
    const { result } = renderLive();
    await sendLive("ready", control("40"));
    expect(result.current.standing).toBeNull();
    const readsBefore = privateReads();

    service.myBids = myBids(listingAt(2, T0), { leading: true });
    await sendLive("bid.accepted", bidEvent(2, { cursor: "41" }));
    expect(privateReads()).toBe(readsBefore + 1);
    expect(result.current.standing).toBe("leading");
  });

  it("a viewer who has not bid is read once per new count, never in a loop", async () => {
    renderLive();
    await sendLive("ready", control("40"));
    const readsBefore = privateReads();
    await sendLive("bid.accepted", bidEvent(2, { cursor: "41" }));
    await sendLive("bid.accepted", bidEvent(3, { cursor: "42" }));
    expect(privateReads()).toBe(readsBefore + 2);
    await advanceHealthy(FACTS_REFRESH_MS * 2);
    expect(privateReads()).toBe(readsBefore + 2);
  });

  it("a burst while a private read is in flight costs one more read, not one per bid", async () => {
    renderLive();
    await sendLive("ready", control("40"));
    service.holdPrivateReads = true;
    const readsBefore = privateReads();
    for (const [count, cursor] of [[2, "41"], [3, "42"], [4, "43"], [5, "44"]] as const) {
      await sendLive("bid.accepted", bidEvent(count, { cursor }));
    }
    expect(privateReads()).toBe(readsBefore + 1);
    await releaseHeld();
    expect(privateReads()).toBe(readsBefore + 2);
    await releaseHeld();
    expect(privateReads()).toBe(readsBefore + 2);
  });

  it("a failed private read is retried and never stands in for 'no bid'", async () => {
    service.myBids = myBids(service.listing, { leading: true });
    const { result } = renderLive();
    await sendLive("ready", control("40"));
    expect(result.current.standing).toBe("leading");

    service.privateDown = true;
    await sendLive("bid.accepted", bidEvent(2, { cursor: "41" }));
    expect(result.current.standing).toBeNull();
    const afterFailure = privateReads();

    service.privateDown = false;
    service.myBids = myBids(listingAt(2, T0), { leading: false });
    await act(() => vi.advanceTimersByTimeAsync(RECOVERY_DELAYS_MS[0]));
    expect(privateReads()).toBe(afterFailure + 1);
    expect(result.current.standing).toBe("outbid");
    await advanceHealthy(FACTS_REFRESH_MS * 2);
    expect(privateReads()).toBe(afterFailure + 1);
  });

  it("a private read that keeps failing is retried a bounded number of times", async () => {
    renderLive();
    await sendLive("ready", control("40"));
    service.privateDown = true;
    await sendLive("bid.accepted", bidEvent(2, { cursor: "41" }));
    const afterFailure = privateReads();
    await advanceHealthy(5 * 60_000);
    expect(privateReads()).toBe(afterFailure + RECOVERY_DELAYS_MS.length);
  });

  it("a 'no bid' answer read before the viewer's own 201 cannot erase the lead", async () => {
    const { result } = renderLive();
    await sendLive("ready", control("40"));
    service.holdPrivateReads = true;
    act(() => {
      void result.current.refresh();
    });
    act(() => result.current.applyBid(created(2)));
    await releaseHeld();
    expect(result.current.standing).toBe("leading");
  });

  it("a late answer for the previous account never shows for the next one", async () => {
    const initial = { listing: service.listing, bids: service.bids };
    const { result, rerender } = renderLive();
    await sendLive("ready", control("40"));

    service.myBids = myBids(listingAt(2, T0), { leading: true });
    service.holdPrivateReads = true;
    await sendLive("bid.accepted", bidEvent(2, { cursor: "41" }));
    const lateAnswerForBuyer = held;
    held = [];

    service.holdPrivateReads = false;
    service.myBids = myBids(listingAt(2, T0), { leading: false });
    sessionUser = OTHER_BUYER;
    rerender({ initial });
    await settle();
    expect(result.current.standing).toBe("outbid");

    for (const release of lateAnswerForBuyer) release();
    await settle();
    expect(result.current.standing).toBe("outbid");
  });
});

describe("facts with no event of their own (G3)", () => {
  it(`reads the listing alone every ${FACTS_REFRESH_MS / 1000} s on a healthy stream, never the history`, async () => {
    const { result } = renderLive();
    await sendLive("ready", control("40"));
    const listingReads = publicReads();
    const history = historyReads();
    service.listing = listingAt(1, "2026-12-16T09:31:00+00:00", { mileage_label: "confirmed_by_document" });

    await advanceHealthy(FACTS_REFRESH_MS);
    expect(publicReads()).toBe(listingReads + 1);
    expect(historyReads()).toBe(history);
    expect(result.current.listing.mileage_label).toBe("confirmed_by_document");
    expect(result.current.pulse).toBeNull();
  });

  it("makes no read while the tab is hidden", async () => {
    renderLive();
    await sendLive("ready", control("40"));
    act(() => tab.show("hidden"));
    const readsWhenHidden = requests.length;
    await act(() => vi.advanceTimersByTimeAsync(FACTS_REFRESH_MS * 3));
    expect(requests).toHaveLength(readsWhenHidden);
  });
});

describe("recovering the close (G3)", () => {
  it("a failed closing read is retried until the winner is known, then stops", async () => {
    const { result } = renderLive();
    await sendLive("ready", control("40"));
    service.listing = closedListing();
    service.down = true;
    await sendLive("auction.closed", closedEvent(1));
    expect(result.current.listing).toMatchObject({ status: "closed", winner: null });

    service.down = false;
    await act(() => vi.advanceTimersByTimeAsync(RECOVERY_DELAYS_MS[0]));
    expect(result.current.listing.winner).toEqual({ display_name: "Dana" });
    const readsAfterRecovery = requests.length;
    await act(() => vi.advanceTimersByTimeAsync(5 * 60_000));
    expect(requests).toHaveLength(readsAfterRecovery);
  });

  it("a closing read that keeps failing is retried a bounded number of times", async () => {
    renderLive();
    await sendLive("ready", control("40"));
    service.down = true;
    await sendLive("auction.closed", closedEvent(1));
    const afterFailure = publicReads();
    await act(() => vi.advanceTimersByTimeAsync(10 * 60_000));
    expect(publicReads()).toBe(afterFailure + RECOVERY_DELAYS_MS.length);
  });

  it("a hidden tab waits to be shown before it retries", async () => {
    const { result } = renderLive();
    await sendLive("ready", control("40"));
    service.listing = closedListing();
    service.down = true;
    await sendLive("auction.closed", closedEvent(1));
    service.down = false;
    showDocument("hidden");
    const readsWhenHidden = requests.length;
    await act(() => vi.advanceTimersByTimeAsync(5 * 60_000));
    expect(requests).toHaveLength(readsWhenHidden);

    showDocument("visible");
    await settle();
    expect(result.current.listing.winner).toEqual({ display_name: "Dana" });
  });

  it("a healthy stream past the deadline with no closing event reads for the close, a bounded number of times", async () => {
    service.listing = listingAt(1, T0, { ends_at: "2026-12-16T09:30:02+00:00" });
    const { result } = renderLive();
    await sendLive("ready", control("40"));
    const before = publicReads();
    await act(() => vi.advanceTimersByTimeAsync(2_000));
    expect(result.current.hasEnded).toBe(true);
    // Still under the facts interval, so every read here is a closing read.
    await advanceHealthy(RECOVERY_DELAYS_MS.reduce((total, delay) => total + delay, 0) + 3_000);
    expect(publicReads()).toBe(before + RECOVERY_DELAYS_MS.length);
  });

  it("a healthy stream past the deadline shows the close once a read finds it", async () => {
    service.listing = listingAt(1, T0, { ends_at: "2026-12-16T09:30:02+00:00" });
    const { result } = renderLive();
    await sendLive("ready", control("40"));
    service.listing = closedListing("2026-12-16T09:30:03+00:00");
    await act(() => vi.advanceTimersByTimeAsync(2_000));
    expect(result.current.hasEnded).toBe(true);
    await act(() => vi.advanceTimersByTimeAsync(RECOVERY_DELAYS_MS[0]));
    expect(result.current.listing).toMatchObject({ status: "closed", winner: { display_name: "Dana" } });
    expect(result.current.connection).toBe("idle");
  });
});

describe("recovering from a bid request with an unknown outcome (G2 lost 201)", () => {
  const OTHER_BUYER: UserOut = { id: "buyer-2", display_name: "Dana", locale: "he" };
  type Live = ReturnType<typeof renderLive>["result"];

  /** Starts a recovery; `answer()` is its result once the reads it waits for have answered. */
  function startRecovery(result: Live) {
    let answer: BidRecovery | undefined;
    act(() => {
      void result.current.recoverBid().then((recovery) => {
        answer = recovery;
      });
    });
    return () => answer;
  }

  async function recover(result: Live): Promise<BidRecovery> {
    const answer = startRecovery(result);
    await settle();
    const recovery = answer();
    if (recovery === undefined) throw new Error("the recovery did not answer");
    return recovery;
  }

  const posts = () =>
    vi.mocked(globalThis.fetch).mock.calls.filter(([, init]) => (init?.method ?? "GET") !== "GET").length;

  it("the lost 201 was accepted: leading, the bid shown, no new attempt and no request but reads", async () => {
    const { result } = renderLive();
    await sendLive("ready", control("40"));
    service.listing = listingAt(2, "2026-12-16T09:30:03+00:00");
    service.bids = [bidRow(2, BUYER.display_name), bidRow(1)];
    service.myBids = myBids(service.listing, { leading: true });

    const recovery = await recover(result);
    expect(recovery).toEqual({ status: "leading", viewerId: BUYER.id, listingId: LISTING_A, bidCount: 2 });
    expect(result.current.canBidAfter(recovery)).toBe(false);
    expect(result.current.listing.bid_count).toBe(2);
    expect(result.current.bids[0].id).toBe(bidIdFor(2));
    expect(result.current.standing).toBe("leading");
    expect(posts()).toBe(0);
  });

  it("not accepted and no bid of theirs here: clear at the current count, until the count moves", async () => {
    const { result } = renderLive();
    await sendLive("ready", control("40"));

    const recovery = await recover(result);
    expect(recovery).toEqual({ status: "clear", viewerId: BUYER.id, listingId: LISTING_A, bidCount: 1 });
    expect(result.current.canBidAfter(recovery)).toBe(true);

    await sendLive("bid.accepted", bidEvent(2, { cursor: "41" }));
    expect(result.current.canBidAfter(recovery)).toBe(false);
  });

  it("not accepted, someone else leads: clear, and the standing shows outbid", async () => {
    service.listing = listingAt(3, T0);
    service.bids = [bidRow(3), bidRow(2), bidRow(1)];
    service.myBids = myBids(service.listing, { leading: false });
    const { result } = renderLive();
    await sendLive("ready", control("40"));

    const recovery = await recover(result);
    expect(recovery.status).toBe("clear");
    expect(result.current.canBidAfter(recovery)).toBe(true);
    expect(result.current.standing).toBe("outbid");
  });

  it("never answered by reads that started before the attempt", async () => {
    const { result } = renderLive();
    service.holdPublicReads = true;
    service.holdPrivateReads = true;
    await sendLive("ready", control("40")); // public and private reads from before the attempt, held
    const staleReads = held;
    held = [];
    const [publicBefore, privateBefore] = [publicReads(), privateReads()];

    // The bid is accepted while those reads are still in flight; the 201 is lost.
    service.listing = listingAt(2, "2026-12-16T09:30:03+00:00");
    service.bids = [bidRow(2), bidRow(1)];
    service.myBids = myBids(service.listing, { leading: true });
    service.holdPublicReads = false;
    service.holdPrivateReads = false;

    const answer = startRecovery(result);
    for (const release of staleReads) release();
    await settle();
    expect(publicReads()).toBe(publicBefore + 1);
    expect(privateReads()).toBeGreaterThanOrEqual(privateBefore + 1);
    expect(answer()).toMatchObject({ status: "leading", bidCount: 2 });
  });

  it("reads the viewer's bids only after the listing read has answered", async () => {
    const { result } = renderLive();
    await sendLive("ready", control("40"));
    service.holdPublicReads = true;
    const privateBefore = privateReads();

    const answer = startRecovery(result);
    await settle();
    expect(privateReads()).toBe(privateBefore);
    expect(answer()).toBeUndefined();

    await releaseHeld();
    expect(privateReads()).toBe(privateBefore + 1);
    expect(answer()).toMatchObject({ status: "clear", bidCount: 1 });
  });

  it("a failed public or private read is unverified, not 'no bid', and asking again can settle it", async () => {
    const { result } = renderLive();
    await sendLive("ready", control("40"));

    service.publicDown = true;
    let recovery = await recover(result);
    expect(recovery).toEqual({ status: "unverified", reason: "failed" });
    expect(result.current.canBidAfter(recovery)).toBe(false);

    service.publicDown = false;
    service.privateDown = true;
    recovery = await recover(result);
    expect(recovery).toEqual({ status: "unverified", reason: "failed" });
    expect(result.current.standing).toBeNull();

    service.privateDown = false;
    recovery = await recover(result);
    expect(recovery.status).toBe("clear");
    expect(result.current.canBidAfter(recovery)).toBe(true);
  });

  it("this listing missing from an incomplete page of the viewer's bids is unverified", async () => {
    const { result } = renderLive();
    await sendLive("ready", control("40"));
    const elsewhere = myBids(OTHER_LISTING, { leading: true });
    service.myBids = { items: elsewhere.items, total: 250 };

    const recovery = await recover(result);
    expect(recovery).toEqual({ status: "unverified", reason: "incomplete" });
    expect(result.current.canBidAfter(recovery)).toBe(false);
  });

  it("lost 201 accepted, the listing on page 2 of the viewer's bids: leading, no new attempt", async () => {
    const { result } = renderLive();
    await sendLive("ready", control("40"));
    service.listing = listingAt(2, T0);
    service.bids = [bidRow(2), bidRow(1)];
    service.myBidPages = twoPagesOfBids(myBids(service.listing, { leading: true }).items[0]);

    const recovery = await recover(result);
    expect(recovery).toMatchObject({ status: "leading", bidCount: 2 });
    expect(result.current.canBidAfter(recovery)).toBe(false);
    expect(result.current.standing).toBe("leading");
  });

  it("lost 201 not accepted, absent from every page: clear for a fresh confirmation, and no bid is posted", async () => {
    const { result } = renderLive();
    await sendLive("ready", control("40"));
    service.myBidPages = twoPagesOfBids(null);
    const postsBefore = posts();

    const recovery = await recover(result);
    expect(recovery).toMatchObject({ status: "clear", bidCount: 1 });
    expect(result.current.canBidAfter(recovery)).toBe(true);
    expect(posts()).toBe(postsBefore);
  });

  it("lost 201 with a failed or inconsistent page 2: unverified, never clear", async () => {
    const { result } = renderLive();
    await sendLive("ready", control("40"));
    service.myBidPages = twoPagesOfBids(null);
    service.downMyBidPage = 2;
    expect(await recover(result)).toEqual({ status: "unverified", reason: "failed" });

    service.downMyBidPage = null;
    const [first] = twoPagesOfBids(null);
    // A bid on another listing meanwhile: page 2 counts one more than page 1 did.
    service.myBidPages = [first, { items: twoPagesOfBids(null)[1].items, total: 151 }];
    const recovery = await recover(result);
    expect(recovery).toEqual({ status: "unverified", reason: "incomplete" });
    expect(result.current.canBidAfter(recovery)).toBe(false);
  });

  it("a bid seen on the stream during the recovery makes its answer unverified", async () => {
    const { result } = renderLive();
    await sendLive("ready", control("40"));
    service.holdPrivateReads = true;

    const answer = startRecovery(result);
    await settle();
    await sendLive("bid.accepted", bidEvent(2, { cursor: "41" }));
    await releaseHeld();
    expect(answer()).toEqual({ status: "unverified", reason: "moved" });
  });

  it("a closed auction, or one past its deadline on the server's clock, stays blocked", async () => {
    const { result } = renderLive();
    await sendLive("ready", control("40"));
    service.listing = listingAt(1, "2026-12-17T09:30:00+00:00");
    let recovery = await recover(result);
    expect(recovery).toMatchObject({ status: "closed" });
    expect(result.current.canBidAfter(recovery)).toBe(false);

    service.listing = closedListing();
    recovery = await recover(result);
    expect(recovery).toMatchObject({ status: "closed" });
    expect(result.current.listing.status).toBe("closed");
  });

  it("switching account during a recovery supersedes it; an earlier clear does not carry over", async () => {
    const initial = { listing: service.listing, bids: service.bids };
    const { result, rerender } = renderLive();
    await sendLive("ready", control("40"));
    const clearForBuyer = await recover(result);
    expect(result.current.canBidAfter(clearForBuyer)).toBe(true);

    service.holdPrivateReads = true;
    const answer = startRecovery(result);
    await settle();
    sessionUser = OTHER_BUYER;
    rerender({ initial });
    expect(result.current.canBidAfter(clearForBuyer)).toBe(false);

    await releaseHeld();
    expect(answer()).toEqual({ status: "unverified", reason: "superseded" });
  });

  it("guests are told nobody can bid, with no private request", async () => {
    const { result } = renderLive(null);
    await sendLive("ready", control("40"));
    expect(await recover(result)).toEqual({ status: "unverified", reason: "no_viewer" });
    expect(privateReads()).toBe(0);
  });

  it("a second call during a recovery shares its reads", async () => {
    const { result } = renderLive();
    await sendLive("ready", control("40"));
    service.holdPublicReads = true;
    const publicBefore = publicReads();

    const first = startRecovery(result);
    const second = startRecovery(result);
    await settle();
    expect(publicReads()).toBe(publicBefore + 1);
    await releaseHeld();
    expect(first()).toMatchObject({ status: "clear" });
    expect(second()).toEqual(first());
  });
});

describe("the reserve after a bid from the feed (056 Demo G, AU8)", () => {
  const T1 = "2026-12-16T09:30:05+00:00";
  const notMet = (count: number, serverTime = T0) => listingAt(count, serverTime, { has_reserve: true, reserve_met: false });
  const met = (count: number, serverTime = T1) => listingAt(count, serverTime, { has_reserve: true, reserve_met: true });

  beforeEach(() => {
    service.listing = notMet(1);
  });

  for (const viewer of ["guest", "seller", "another buyer"] as const) {
    it(`${viewer}: a reserve-meeting bid shows "met" from one listing read, with no history or private read`, async () => {
      const user = viewer === "guest" ? null : viewer === "seller" ? SELLER : BUYER;
      const { result } = renderLive(user);
      await sendLive("ready", control("40"));
      const [listingReads, history, privateBefore] = [publicReads(), historyReads(), privateReads()];

      service.listing = met(2);
      await sendLive("bid.accepted", bidEvent(2, { cursor: "41" }));

      expect(result.current.listing.reserve_met).toBe(true);
      expect(publicReads()).toBe(listingReads + 1);
      expect(historyReads()).toBe(history);
      // The other buyer's standing is read once for the new count, as before; nobody else's.
      expect(privateReads()).toBe(privateBefore + (viewer === "another buyer" ? 1 : 0));
      expect(result.current.pulse).toEqual({ price: 150_500, key: 1 });
      await advanceHealthy(FACTS_REFRESH_MS - 10_000);
      expect(publicReads()).toBe(listingReads + 1);
    });
  }

  it("a bid that leaves the reserve unmet is read once, then nothing until the next bid", async () => {
    const { result } = renderLive(null);
    await sendLive("ready", control("40"));
    const listingReads = publicReads();
    service.listing = notMet(2, T1);
    await sendLive("bid.accepted", bidEvent(2, { cursor: "41" }));
    expect(result.current.listing.reserve_met).toBe(false);
    expect(publicReads()).toBe(listingReads + 1);
    await advanceHealthy(30_000);
    expect(publicReads()).toBe(listingReads + 1);
  });

  it("makes no read when there is no reserve or it is already met", async () => {
    for (const listing of [listingAt(1, T0), met(1, T0)]) {
      service.listing = listing;
      const { unmount } = renderLive(null, listing);
      await sendLive("ready", control("40"));
      const listingReads = publicReads();
      await sendLive("bid.accepted", bidEvent(2, { cursor: "41" }));
      expect(publicReads()).toBe(listingReads);
      unmount();
    }
  });

  it("a read that started before the bid never turns 'met' back to 'not met', and the price never falls", async () => {
    const { result } = renderLive(null);
    await sendLive("ready", control("40"));
    service.holdPublicReads = true;
    // Answered as of now: one bid, reserve not met; delivered last.
    act(() => {
      void result.current.refresh();
    });
    service.listing = met(2);
    await sendLive("bid.accepted", bidEvent(2, { cursor: "41" }));
    await releaseHeld("newest first");

    expect(result.current.listing).toMatchObject({ reserve_met: true, bid_count: 2, current_price: 150_500 });
  });

  it("a read that has not seen the bid yet is retried until one has", async () => {
    const { result } = renderLive(null);
    await sendLive("ready", control("40"));
    const listingReads = publicReads();
    // The listing service has not caught up with the event yet.
    service.listing = notMet(1, T1);
    await sendLive("bid.accepted", bidEvent(2, { cursor: "41" }));
    expect(result.current.listing.reserve_met).toBe(false);

    service.listing = met(2, "2026-12-16T09:30:09+00:00");
    await advanceHealthy(RECOVERY_DELAYS_MS[0]);
    expect(result.current.listing.reserve_met).toBe(true);
    expect(publicReads()).toBe(listingReads + 2);
    await advanceHealthy(30_000);
    expect(publicReads()).toBe(listingReads + 2);
  });

  it("a failed reserve read is retried, a bounded number of times", async () => {
    const { result } = renderLive(null);
    await sendLive("ready", control("40"));
    service.publicDown = true;
    await sendLive("bid.accepted", bidEvent(2, { cursor: "41" }));
    const afterFailure = publicReads();
    await advanceHealthy(RECOVERY_DELAYS_MS[0]);
    expect(publicReads()).toBe(afterFailure + 1);

    service.publicDown = false;
    service.listing = met(2);
    await advanceHealthy(RECOVERY_DELAYS_MS[1]);
    expect(result.current.listing.reserve_met).toBe(true);
    expect(publicReads()).toBe(afterFailure + 2);
  });
});

describe("standing settled before bidding (056 Demo G, B: leader)", () => {
  it("a fresh page of the leader is unsettled until the authorized read answers, then leading", async () => {
    service.myBids = myBids(service.listing, { leading: true });
    service.holdPrivateReads = true;
    const { result } = renderLive();
    await settle();
    expect(result.current.standingSettled).toBe(false);
    expect(result.current.standing).toBeNull();

    await releaseHeld();
    expect(result.current).toMatchObject({ standingSettled: true, standing: "leading" });
  });

  it("'no bid' is settled; unknown is not", async () => {
    service.holdPrivateReads = true;
    const { result } = renderLive();
    await settle();
    expect(result.current.standingSettled).toBe(false);
    await releaseHeld();
    expect(result.current).toMatchObject({ standingSettled: true, standing: null });
  });

  it("another bid makes it unsettled until the viewer's bids are read for the new count", async () => {
    const { result } = renderLive();
    await sendLive("ready", control("40"));
    expect(result.current.standingSettled).toBe(true);

    service.holdPrivateReads = true;
    service.myBids = myBids(listingAt(2, T0), { leading: false });
    await sendLive("bid.accepted", bidEvent(2, { cursor: "41" }));
    expect(result.current.standingSettled).toBe(false);
    await releaseHeld();
    expect(result.current).toMatchObject({ standingSettled: true, standing: "outbid" });
  });

  it("a failed read stays unsettled and its retry settles it", async () => {
    service.privateDown = true;
    const { result } = renderLive();
    await sendLive("ready", control("40"));
    expect(result.current.standingSettled).toBe(false);

    service.privateDown = false;
    await act(() => vi.advanceTimersByTimeAsync(RECOVERY_DELAYS_MS[0]));
    expect(result.current).toMatchObject({ standingSettled: true, standing: null });
  });

  for (const leading of [true, false]) {
    it(`this listing on page 2 of the viewer's bids: unsettled until page 2 answers, then ${leading ? "leading" : "outbid"}`, async () => {
      service.myBidPages = twoPagesOfBids(myBids(service.listing, { leading }).items[0]);
      service.holdMyBidPage = 2;
      const { result } = renderLive();
      await sendLive("ready", control("40"));
      expect(laterPageReads()).toBe(1);
      expect(result.current).toMatchObject({ standingSettled: false, standing: null });

      await releaseHeld();
      expect(result.current).toMatchObject({ standingSettled: true, standing: leading ? "leading" : "outbid" });
    });
  }

  it("absent from every page: settled as no bid, so an eligible buyer can bid", async () => {
    service.myBidPages = twoPagesOfBids(null);
    const { result } = renderLive();
    await sendLive("ready", control("40"));
    // Every search read both pages, and no more.
    expect(laterPageReads()).toBeGreaterThan(0);
    expect(privateReads()).toBe(2 * laterPageReads());
    expect(result.current).toMatchObject({ standingSettled: true, standing: null });
  });

  it("a failed later page is unknown, not no bid, and its retry settles it", async () => {
    service.myBidPages = twoPagesOfBids(myBids(service.listing, { leading: true }).items[0]);
    service.downMyBidPage = 2;
    const { result } = renderLive();
    await sendLive("ready", control("40"));
    expect(result.current.standingSettled).toBe(false);

    service.downMyBidPage = null;
    await act(() => vi.advanceTimersByTimeAsync(RECOVERY_DELAYS_MS[0]));
    expect(result.current).toMatchObject({ standingSettled: true, standing: "leading" });
  });

  it("pages that disagree stay unsettled, and their retries are bounded", async () => {
    const [first] = twoPagesOfBids(null);
    // Page 2 repeats page 1's last listing, as when a bid meanwhile reorders the pages.
    service.myBidPages = [first, { items: [...first.items.slice(99), ...first.items.slice(0, 49)], total: 150 }];
    const { result } = renderLive();
    await sendLive("ready", control("40"));
    expect(result.current).toMatchObject({ standingSettled: false, standing: null });

    await advanceHealthy(RECOVERY_DELAYS_MS.reduce((sum, delay) => sum + delay, 0) + 60_000);
    expect(result.current.standingSettled).toBe(false);
    const readsAfterRetries = privateReads();
    expect(readsAfterRetries).toBeLessThanOrEqual(2 * (1 + RECOVERY_DELAYS_MS.length) * 2);
    await advanceHealthy(120_000);
    expect(privateReads()).toBe(readsAfterRetries);
  });

  it("a bid seen before page 2 is asked for stops that search; the next read settles the new count", async () => {
    service.myBidPages = twoPagesOfBids(null);
    service.holdPrivateReads = true;
    const { result } = renderLive();
    await sendLive("ready", control("40"));
    await sendLive("bid.accepted", bidEvent(2, { cursor: "41" }));
    service.holdPrivateReads = false;
    await releaseHeld();
    // The search that saw count 1 asked for no second page; the read for count 2 did.
    expect(laterPageReads()).toBe(1);
    expect(result.current).toMatchObject({ standingSettled: true, standing: null });
  });

  it("an answer for the previous account does not settle the next one", async () => {
    service.holdPrivateReads = true;
    const initial = { listing: service.listing, bids: service.bids };
    const { result, rerender } = renderLive();
    await settle();
    const lateForBuyer = held;
    held = [];
    sessionUser = { id: "buyer-2", display_name: "Dana", locale: "he" };
    rerender({ initial });
    await settle();
    for (const release of lateForBuyer) release();
    await settle();
    expect(result.current.standingSettled).toBe(false);
    await releaseHeld();
    expect(result.current.standingSettled).toBe(true);
  });

  it("a page 2 answered for the previous account does not settle the next one", async () => {
    service.myBidPages = twoPagesOfBids(null);
    service.holdMyBidPage = 2;
    const initial = { listing: service.listing, bids: service.bids };
    const { result, rerender } = renderLive();
    await settle();
    const lateForBuyer = held;
    held = [];
    service.myBidPages = twoPagesOfBids(myBids(service.listing, { leading: true }).items[0]);
    sessionUser = { id: "buyer-2", display_name: "Dana", locale: "he" };
    rerender({ initial });
    await settle();
    for (const release of lateForBuyer) release();
    await settle();
    expect(result.current).toMatchObject({ standingSettled: false, standing: null });
    await releaseHeld();
    expect(result.current).toMatchObject({ standingSettled: true, standing: "leading" });
  });

  it("guests and the seller have nothing to wait for", () => {
    expect(renderLive(null).result.current.standingSettled).toBe(true);
    expect(renderLive(SELLER).result.current.standingSettled).toBe(true);
  });
});
