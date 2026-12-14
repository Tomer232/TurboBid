import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { QuestionLanguageProvider } from "@/components/questions/QuestionLanguage";
import { SellerListingView } from "@/components/seller/SellerListingView";
import { SessionContext } from "@/components/session/SessionProvider";
import { TIME_ZONE } from "@/i18n/format";
import { MESSAGES, QUESTION_LANGUAGE_MESSAGES } from "@/i18n/messages";
import type { Locale } from "@/i18n/routing";
import type { GalleryReviewItem, MyBidPage, SellerListingDetailOut, UserOut } from "@/lib/api/types";
import { LiveFeed } from "@/lib/live/feed";
import { FakeEventSource, FakeTab, bidEvent, closedEvent, control } from "@/lib/live/testkit";
import {
  asCard,
  draftListing,
  LISTING_IDS,
  liveListing,
  myBid,
  SELLER,
  sellerLiveListing,
  soldListing,
} from "../../../test/fixtures.mjs";
import { jsonResponse } from "../../../test/render";
import { MyBids } from "./MyBids";
import { MyListings } from "./MyListings";

/** 056 Demo G: My bids, My listings and the seller view kept current from the tab's one
 * live feed (a real LiveFeed on a fake EventSource) through the authorized reads only, against
 * a fake listing-service whose answers the test can hold back and release late. */

const feedHarness = vi.hoisted(() => ({ feed: null as unknown }));
vi.mock("@/lib/live/feed", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/live/feed")>();
  return { ...actual, liveFeed: () => feedHarness.feed };
});

const NOW = Date.parse("2026-12-05T10:00:00Z");
// Same public name as the bidder in every feed event: leadership must never follow from it.
const BUYER: UserOut = { id: "7d1c3f3e-0000-4000-8000-000000000002", display_name: "Dana", locale: "en" };
const OTHER_BUYER: UserOut = { id: "7d1c3f3e-0000-4000-8000-000000000003", display_name: "Noa", locale: "en" };
const SELLER_USER: UserOut = { ...SELLER, locale: "en" };
const LIVE_ID = LISTING_IDS.live;
const live = liveListing(NOW);

interface Service {
  myBids: MyBidPage;
  /** Rows as `GET /users/me/listings` sends them. */
  myListings: object[];
  seller: SellerListingDetailOut;
  down: boolean;
  /** Reads wait in `held`, each with the answer as of its arrival, until released. */
  hold: boolean;
}

let service: Service;
let held: (() => void)[];
let requests: { url: string; method: string }[];
let sources: FakeEventSource[];
let tab: FakeTab;

function bidsPage(standing: "winning" | "outbid" | "won" | "lost"): MyBidPage {
  const closed = standing === "won" || standing === "lost";
  const listing = closed ? { ...live, status: "closed" as const, bid_count: 3, outcome: "sold" as const } : { ...live, bid_count: standing === "winning" ? 2 : 3 };
  const bid = myBid(listing, {
    isHighestBidder: standing === "winning" || standing === "won",
    isWinner: closed ? standing === "won" : null,
    amount: 72500,
  });
  return { items: [bid], total: 1 };
}

function serveListingService() {
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
    const url = String(input);
    const method = init?.method ?? "GET";
    requests.push({ url, method });
    if (service.down) throw new TypeError("Failed to fetch");
    if (method === "DELETE") return jsonResponse(204);
    let body: unknown = service.seller;
    if (url.includes("/users/me/bids")) body = service.myBids;
    else if (url.includes("/users/me/listings")) body = { items: service.myListings, page: 1, page_size: 100, total: service.myListings.length };
    const response = jsonResponse(200, body);
    if (service.hold) return new Promise<Response>((resolve) => held.push(() => resolve(response)));
    return response;
  });
}

const reads = (path: string) => requests.filter(({ url, method }) => method === "GET" && url.includes(path)).length;
const privateReads = () => requests.filter(({ url }) => url.includes("/users/me/")).length;
const settle = () => act(() => vi.advanceTimersByTimeAsync(0));

async function releaseHeld() {
  const waiting = held;
  held = [];
  for (const release of waiting) release();
  await settle();
}

function App({ user, locale = "en", children }: { user: UserOut | null; locale?: Locale; children: ReactNode }) {
  return (
    <NextIntlClientProvider locale={locale} messages={MESSAGES[locale]} timeZone={TIME_ZONE}>
      <SessionContext.Provider value={{ user, setUser: () => {} }}>
        <QuestionLanguageProvider catalogues={QUESTION_LANGUAGE_MESSAGES}>{children}</QuestionLanguageProvider>
      </SessionContext.Provider>
    </NextIntlClientProvider>
  );
}

async function sendLive(type: string, data: object) {
  act(() => sources.at(-1)!.send(type, data));
  await settle();
}

const standingText = () => document.querySelector("[data-standing]")?.textContent;
const priceText = (row = 0) => screen.getAllByTestId("auction-price")[row].textContent;
const ui = (locale: Locale) => MESSAGES[locale] as unknown as {
  my_bids: { standing: Record<string, string> };
  listing_status: Record<string, string>;
  card: { current_price: string; starting_price: string; outcome: Record<string, string> };
  private_auction: { reconnecting: string; stale: string; new_price: string };
};
const BID_COUNTS = {
  en: { 1: "1 bid", 2: "2 bids", 3: "3 bids" },
  he: { 1: "הצעה אחת", 2: "2 הצעות", 3: "3 הצעות" },
} as const;
const figuresText = (row = 0) => screen.getAllByTestId("auction-figures")[row].textContent;
const isPulsing = (row = 0) => screen.getAllByTestId("auction-price")[row].hasAttribute("data-pulsing");
const announced = (row = 0) =>
  screen.getAllByTestId("auction-figures")[row].querySelector("[aria-live=polite]")?.textContent;

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
  service = {
    myBids: bidsPage("winning"),
    myListings: [asCard(sellerLiveListing(NOW)), asCard(draftListing(NOW))],
    seller: sellerLiveListing(NOW),
    down: false,
    hold: false,
  };
  held = [];
  requests = [];
  sources = [];
  tab = new FakeTab();
  feedHarness.feed = new LiveFeed({
    url: "/api/listing/live/events",
    openSource: (url) => {
      const source = new FakeEventSource(url);
      sources.push(source);
      return source;
    },
    visibility: tab,
  });
  serveListingService();
});

afterEach(() => {
  vi.useRealTimers();
});

describe("my bids follow the live feed (056 G1, W-6)", () => {
  for (const locale of ["en", "he"] as const) {
    it(`${locale}: another bid and then the closure change the standing through the private read only`, async () => {
      render(<App user={BUYER} locale={locale}><MyBids /></App>);
      await settle();
      await sendLive("ready", control("40"));
      const startReads = reads("/users/me/bids");
      expect(standingText()).toBe(ui(locale).my_bids.standing.winning);

      service.myBids = bidsPage("outbid");
      await sendLive("bid.accepted", bidEvent(3, { listing_id: LIVE_ID, cursor: "41" }));
      expect(standingText()).toBe(ui(locale).my_bids.standing.outbid);
      expect(reads("/users/me/bids")).toBe(startReads + 1);

      service.myBids = bidsPage("lost");
      await sendLive("auction.closed", closedEvent(3, { listing_id: LIVE_ID, cursor: "42" }));
      expect(standingText()).toBe(ui(locale).my_bids.standing.lost);
      // No public read per row, one connection for the tab.
      expect(requests.every(({ url }) => url.includes("/users/me/bids"))).toBe(true);
      expect(sources).toHaveLength(1);
    });
  }

  it("a replay or a bid the last read already holds asks for nothing; a closed row is not followed", async () => {
    service.myBids = { items: [...bidsPage("winning").items, ...bidsPage("won").items.map((bid) => ({ ...bid, listing: asCard(soldListing(NOW)) }))], total: 2 };
    render(<App user={BUYER}><MyBids /></App>);
    await settle();
    await sendLive("ready", control("40"));
    const before = reads("/users/me/bids");

    await sendLive("bid.accepted", bidEvent(2, { listing_id: LIVE_ID, cursor: "41" }));
    await sendLive("bid.accepted", bidEvent(5, { listing_id: LISTING_IDS.sold, cursor: "42" }));
    expect(reads("/users/me/bids")).toBe(before);
  });

  it("a burst during a read in flight makes one more read, and answers land in order", async () => {
    render(<App user={BUYER}><MyBids /></App>);
    await settle();
    await sendLive("ready", control("40"));
    const before = reads("/users/me/bids");

    service.hold = true;
    service.myBids = bidsPage("outbid");
    await sendLive("bid.accepted", bidEvent(3, { listing_id: LIVE_ID, cursor: "41" }));
    service.myBids = bidsPage("winning");
    await sendLive("bid.accepted", bidEvent(4, { listing_id: LIVE_ID, cursor: "42" }));
    await sendLive("bid.accepted", bidEvent(5, { listing_id: LIVE_ID, cursor: "43" }));
    expect(reads("/users/me/bids")).toBe(before + 1);

    service.myBids = { items: [myBid({ ...live, bid_count: 5 }, { isHighestBidder: false, isWinner: null, amount: 74000 })], total: 1 };
    await releaseHeld(); // the older answer (outbid at three bids) first, then the queued read starts
    // The feed already shows five bids: a standing for three would be a guess, so none shows.
    expect(standingText()).toBeUndefined();
    expect(priceText()).toContain("152,000");
    expect(reads("/users/me/bids")).toBe(before + 2);
    await releaseHeld();
    expect(standingText()).toBe("Outbid");
    expect(document.body).toHaveTextContent("Your highest bid ₪74,000");
  });

  it("drops a late answer after sign-out and reads nothing private afterwards", async () => {
    const { rerender } = render(<App user={BUYER}><MyBids /></App>);
    await settle();
    await sendLive("ready", control("40"));

    service.hold = true;
    await sendLive("bid.accepted", bidEvent(3, { listing_id: LIVE_ID, cursor: "41" }));
    rerender(<App user={null}><MyBids /></App>);
    await releaseHeld();
    expect(screen.queryByRole("listitem")).toBeNull();

    const before = privateReads();
    act(() => tab.show("hidden"));
    act(() => tab.show("visible"));
    await act(() => vi.advanceTimersByTimeAsync(30_000));
    expect(privateReads()).toBe(before);
  });

  it("never shows one account's answer to the next", async () => {
    const { rerender } = render(<App user={BUYER}><MyBids /></App>);
    await settle();
    service.hold = true;
    await sendLive("ready", control("40"));
    service.myBids = { items: [], total: 0 };
    rerender(<App user={OTHER_BUYER}><MyBids /></App>);
    await releaseHeld(); // BUYER's held answers, then OTHER_BUYER's own
    await releaseHeld();
    expect(screen.queryByRole("listitem")).toBeNull();
    expect(screen.getByText("You have not bid on a car yet.")).toBeInTheDocument();
  });

  it("recovers on reset and on the tab's return, and polls every 5 s only while the stream is down", async () => {
    render(<App user={BUYER}><MyBids /></App>);
    await settle();
    await sendLive("ready", control("40"));
    let before = reads("/users/me/bids");

    await sendLive("reset", control("41"));
    expect(reads("/users/me/bids")).toBe(before + 1);

    act(() => tab.show("hidden"));
    before = reads("/users/me/bids");
    await act(() => vi.advanceTimersByTimeAsync(20_000));
    expect(reads("/users/me/bids")).toBe(before);
    act(() => tab.show("visible"));
    await settle();
    expect(reads("/users/me/bids")).toBe(before + 1);

    await sendLive("ready", control("42"));
    before = reads("/users/me/bids");
    service.myBids = bidsPage("outbid");
    act(() => sources.at(-1)!.fail(0));
    await act(() => vi.advanceTimersByTimeAsync(5_000));
    expect(reads("/users/me/bids")).toBe(before + 1);
    expect(standingText()).toBe("Outbid");
    await sendLive("ready", control("43"));
    before = reads("/users/me/bids");
    await act(() => vi.advanceTimersByTimeAsync(15_000));
    expect(reads("/users/me/bids")).toBe(before);
  });

  it("keeps the last list when a later read fails, and still shows a failed first read", async () => {
    render(<App user={BUYER}><MyBids /></App>);
    await settle();
    await sendLive("ready", control("40"));
    service.down = true;
    await sendLive("bid.accepted", bidEvent(3, { listing_id: LIVE_ID, cursor: "41" }));
    // The list stays; the new price shows, and the standing waits for a read that has seen it.
    expect(standingText()).toBeUndefined();
    expect(priceText()).toContain("151,000");
    expect(screen.queryByRole("alert")).toBeNull();

    service.down = false;
    service.myBids = bidsPage("outbid");
    await act(() => vi.advanceTimersByTimeAsync(5_000)); // the failed read is retried
    expect(standingText()).toBe("Outbid");
  });

  it("shows the problem when the first read fails", async () => {
    service.down = true;
    render(<App user={BUYER}><MyBids /></App>);
    await settle();
    expect(screen.getByRole("alert")).toBeInTheDocument();
  });
});

describe("my listings follow closures (056 G1, W-4)", () => {
  const closedRow = () => ({ ...asCard(sellerLiveListing(NOW)), status: "closed" as const, outcome: "sold" as const });

  for (const locale of ["en", "he"] as const) {
    it(`${locale}: a closing auction changes its status in place; a bid asks for nothing`, async () => {
      render(<App user={SELLER_USER} locale={locale}><MyListings /></App>);
      await settle();
      await sendLive("ready", control("40"));
      const before = reads("/users/me/listings");
      const status = () => screen.getAllByRole("listitem")[0].querySelector("[data-status]")?.textContent;
      expect(status()).toBe(ui(locale).listing_status.live);

      await sendLive("bid.accepted", bidEvent(3, { listing_id: LIVE_ID, cursor: "41" }));
      expect(reads("/users/me/listings")).toBe(before);

      service.myListings = [closedRow(), asCard(draftListing(NOW))];
      await sendLive("auction.closed", closedEvent(3, { listing_id: LIVE_ID, cursor: "42" }));
      expect(status()).toBe(ui(locale).listing_status.closed);
      expect(screen.getAllByRole("listitem")).toHaveLength(2);
    });
  }

  it("keeps an open delete dialog and its focus through a refresh", async () => {
    render(<App user={SELLER_USER}><MyListings /></App>);
    await settle();
    await sendLive("ready", control("40"));
    const draftRow = screen.getAllByRole("listitem")[1];
    fireEvent.click(within(draftRow).getByRole("button", { name: /Delete/ }));
    await settle();
    const dialog = screen.getByRole("dialog");
    const cancel = within(dialog).getByRole("button", { name: "Cancel" });
    act(() => cancel.focus());

    service.myListings = [closedRow(), asCard(draftListing(NOW))];
    await sendLive("auction.closed", closedEvent(3, { listing_id: LIVE_ID, cursor: "41" }));
    expect(screen.getByRole("dialog")).toBe(dialog);
    expect(document.activeElement).toBe(cancel);
  });

  it("a read that started before a delete cannot bring the listing back", async () => {
    render(<App user={SELLER_USER}><MyListings /></App>);
    await settle();
    await sendLive("ready", control("40"));

    service.hold = true;
    await sendLive("auction.closed", closedEvent(3, { listing_id: LIVE_ID, cursor: "41" }));
    service.hold = false;
    fireEvent.click(within(screen.getAllByRole("listitem")[0]).getByRole("button", { name: /Delete/ }));
    await settle();
    fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Delete listing" }));
    await settle();
    expect(screen.getAllByRole("listitem")).toHaveLength(1);

    await releaseHeld(); // the pre-delete answer still lists it
    expect(screen.getAllByRole("listitem")).toHaveLength(1);
    expect(screen.getByRole("listitem")).toHaveTextContent(draftListing(NOW).title.en);
  });
});

describe("the seller view follows its auction's closure (056 G1, W-3)", () => {
  it("re-reads the owner view when the auction closes, not on a bid", async () => {
    render(<App user={SELLER_USER}><SellerListingView listingId={LIVE_ID} /></App>);
    await settle();
    await sendLive("ready", control("40"));
    const before = reads(`/listings/${LIVE_ID}`);
    expect(screen.getByRole("heading", { level: 1 }).parentElement?.querySelector("[data-status]")).toHaveTextContent("Live");

    await sendLive("bid.accepted", bidEvent(3, { listing_id: LIVE_ID, cursor: "41" }));
    expect(reads(`/listings/${LIVE_ID}`)).toBe(before);

    service.seller = { ...sellerLiveListing(NOW), status: "closed", outcome: "sold" };
    await sendLive("auction.closed", closedEvent(3, { listing_id: LIVE_ID, cursor: "42" }));
    expect(reads(`/listings/${LIVE_ID}`)).toBe(before + 1);
    expect(screen.getByRole("heading", { level: 1 }).parentElement?.querySelector("[data-status]")).toHaveTextContent("Closed");
    // Closed: nothing left to follow.
    await act(() => vi.advanceTimersByTimeAsync(15_000));
    expect(reads(`/listings/${LIVE_ID}`)).toBe(before + 1);
  });
});

describe("bids and a closure during the seller's held gallery read (056J2 with Demo G)", () => {
  const photo = (index: number) => {
    const id = `a0000000-0000-4000-8000-00000000000${index}`;
    return { id, url: `/api/v1/listings/${LIVE_ID}/photos/${id}` };
  };
  const accepted = (index: number, role: "reference" | "exterior"): GalleryReviewItem =>
    ({ ...photo(index), status: "accepted", role, reasons: [], action: "none" });
  function liveWithGallery(indexes: number[]): SellerListingDetailOut {
    const items = indexes.map((index) => accepted(index, index === 1 ? "reference" : "exterior"));
    return {
      ...sellerLiveListing(NOW),
      photos: indexes.map(photo),
      gallery_review: { revision: `rev-${indexes.length}`, order_revision: 0, ready: true, legacy: false, items },
    };
  }
  const gallery = (locale: Locale) =>
    (MESSAGES[locale] as unknown as { seller: { gallery: Record<string, string>; delete_file: string } }).seller;
  const photosStatus = () => document.querySelector("[data-testid=gallery-photo]")!.closest("section")!.querySelector("[role=status]");
  const deleteSecondPhoto = (locale: Locale) => {
    const prefix = gallery(locale).delete_file.split("{name}")[0];
    const second = screen.getAllByTestId("gallery-photo")[1];
    const button = within(second).getAllByRole("button").find((candidate) => candidate.getAttribute("aria-label")?.startsWith(prefix));
    fireEvent.click(button!);
  };

  for (const locale of ["en", "he"] as const) {
    it(`${locale}: a bid moves the figures while the gallery waits for its read; the read then settles the gallery`, async () => {
      service.seller = liveWithGallery([1, 2]);
      render(<App user={SELLER_USER} locale={locale}><SellerListingView listingId={LIVE_ID} /></App>);
      await settle();
      await sendLive("ready", control("40"));
      expect(photosStatus()).toHaveTextContent(gallery(locale).gallery.summary_ready);

      service.hold = true;
      deleteSecondPhoto(locale);
      await settle();
      expect(requests.filter(({ method }) => method === "DELETE")).toHaveLength(1);
      expect(photosStatus()).toHaveTextContent(gallery(locale).gallery.summary_syncing);
      const readsBeforeBid = reads(`/listings/${LIVE_ID}`);

      await sendLive("bid.accepted", bidEvent(3, { listing_id: LIVE_ID, cursor: "41" }));
      expect(priceText()).toContain("151,000");
      expect(figuresText()).toContain(BID_COUNTS[locale][3]);
      // The bid neither reads again nor settles the gallery against the old set.
      expect(reads(`/listings/${LIVE_ID}`)).toBe(readsBeforeBid);
      expect(photosStatus()).toHaveTextContent(gallery(locale).gallery.summary_syncing);

      service.seller = liveWithGallery([1]);
      await releaseHeld();
      expect(photosStatus()).toHaveTextContent(gallery(locale).gallery.summary_ready);
      expect(screen.getAllByTestId("gallery-photo")).toHaveLength(1);
      // The owner read holds the price the feed already showed, so the figures stay put.
      expect(priceText()).toContain("151,000");
    });

    it(`${locale}: a closure during the held read reads again; only the read started after it settles the page`, async () => {
      service.seller = liveWithGallery([1, 2]);
      render(<App user={SELLER_USER} locale={locale}><SellerListingView listingId={LIVE_ID} /></App>);
      await settle();
      await sendLive("ready", control("40"));

      service.hold = true;
      deleteSecondPhoto(locale);
      await settle();
      const readsBeforeClosure = reads(`/listings/${LIVE_ID}`);

      service.seller = { ...liveWithGallery([1, 2]), status: "closed", outcome: "sold" };
      await sendLive("auction.closed", closedEvent(3, { listing_id: LIVE_ID, cursor: "42" }));
      expect(reads(`/listings/${LIVE_ID}`)).toBe(readsBeforeClosure + 1);
      expect(figuresText()).toContain(ui(locale).card.outcome.sold);

      await releaseHeld();
      expect(screen.getByRole("heading", { level: 1 }).parentElement?.querySelector("[data-status]")).toHaveTextContent(
        ui(locale).listing_status.closed,
      );
      // A closed car offers no gallery edits, and nothing waits for the dropped read.
      expect(screen.queryAllByTestId("gallery-photo")).toHaveLength(0);
      expect(document.body).not.toHaveTextContent(gallery(locale).gallery.summary_syncing);
      expect(requests.filter(({ method }) => method !== "GET").map(({ method }) => method)).toEqual(["DELETE"]);
    });
  }
});

describe("private rows show the auction's price as it changes (056 G1, G3, G4)", () => {
  let animate: ReturnType<typeof vi.fn>;
  const originalMatchMedia = window.matchMedia;

  beforeEach(() => {
    animate = vi.fn(() => ({ cancel: vi.fn() }));
    Object.defineProperty(HTMLElement.prototype, "animate", { value: animate, configurable: true });
  });

  afterEach(() => {
    Reflect.deleteProperty(HTMLElement.prototype, "animate");
    window.matchMedia = originalMatchMedia;
  });

  function openingRow() {
    return asCard({ ...sellerLiveListing(NOW), starting_price: 150_000, current_price: null, bid_count: 0 });
  }

  for (const locale of ["en", "he"] as const) {
    it(`${locale}: My bids moves price and count on a bid before the private read answers, then shows the standing`, async () => {
      render(<App user={BUYER} locale={locale}><MyBids /></App>);
      await settle();
      await sendLive("ready", control("40"));
      expect(figuresText()).toContain(ui(locale).card.current_price);
      expect(priceText()).toContain("72,500");
      expect(figuresText()).toContain(BID_COUNTS[locale][2]);
      expect(announced()).toBe("");

      service.hold = true;
      service.myBids = bidsPage("outbid");
      await sendLive("bid.accepted", bidEvent(3, { listing_id: LIVE_ID, cursor: "41" }));
      expect(priceText()).toContain("151,000");
      expect(figuresText()).toContain(BID_COUNTS[locale][3]);
      expect(isPulsing()).toBe(true);
      expect(announced()).toContain(ui(locale).private_auction.new_price.split(":")[0]);
      expect(announced()).toContain("151,000");
      expect(standingText()).toBeUndefined();

      await releaseHeld();
      expect(standingText()).toBe(ui(locale).my_bids.standing.outbid);
      expect(requests.every(({ url }) => url.includes("/users/me/bids"))).toBe(true);
    });

    it(`${locale}: My listings shows the opening price, pulses on the first bid at that price and shows how it ended`, async () => {
      service.myListings = [openingRow(), asCard(draftListing(NOW))];
      render(<App user={SELLER_USER} locale={locale}><MyListings /></App>);
      await settle();
      await sendLive("ready", control("40"));
      const before = reads("/users/me/listings");
      expect(screen.getAllByTestId("auction-figures")).toHaveLength(1); // a draft has no auction
      expect(figuresText()).toContain(ui(locale).card.starting_price);
      expect(priceText()).toContain("150,000");

      await sendLive("bid.accepted", bidEvent(1, { listing_id: LIVE_ID, cursor: "41" }));
      expect(figuresText()).toContain(ui(locale).card.current_price);
      expect(priceText()).toContain("150,000");
      expect(figuresText()).toContain(BID_COUNTS[locale][1]);
      expect(isPulsing()).toBe(true);
      expect(reads("/users/me/listings")).toBe(before);

      service.hold = true;
      await sendLive("auction.closed", closedEvent(1, { listing_id: LIVE_ID, cursor: "42" }));
      // Before the read answers, the row already shows the closure.
      expect(figuresText()).toContain(ui(locale).card.outcome.sold);
      expect(priceText()).toContain("150,000");
      const status = screen.getAllByRole("listitem")[0].querySelector("[data-status]")?.textContent;
      expect(status).toBe(ui(locale).listing_status.closed);
    });

    it(`${locale}: the seller view follows bids without an owner read and shows the closure at once`, async () => {
      render(<App user={SELLER_USER} locale={locale}><SellerListingView listingId={LIVE_ID} /></App>);
      await settle();
      await sendLive("ready", control("40"));
      const before = reads(`/listings/${LIVE_ID}`);
      expect(priceText()).toContain("72,500");
      expect(figuresText()).toContain(BID_COUNTS[locale][2]);

      await sendLive("bid.accepted", bidEvent(3, { listing_id: LIVE_ID, cursor: "41" }));
      expect(priceText()).toContain("151,000");
      expect(figuresText()).toContain(BID_COUNTS[locale][3]);
      expect(isPulsing()).toBe(true);
      expect(reads(`/listings/${LIVE_ID}`)).toBe(before);

      service.hold = true;
      await sendLive("auction.closed", closedEvent(3, { listing_id: LIVE_ID, cursor: "42" }));
      expect(figuresText()).toContain(ui(locale).card.outcome.sold);
      expect(screen.getByRole("heading", { level: 1 }).parentElement?.querySelector("[data-status]")).toHaveTextContent(
        ui(locale).listing_status.closed,
      );
    });
  }

  it("a read that started before a bid never moves the price back or pulses again", async () => {
    render(<App user={SELLER_USER}><MyListings /></App>);
    await settle();
    await sendLive("ready", control("40"));

    service.hold = true;
    await sendLive("reset", control("41")); // a read of the list as it is now: two bids
    await sendLive("bid.accepted", bidEvent(3, { listing_id: LIVE_ID, cursor: "42" }));
    await act(() => vi.advanceTimersByTimeAsync(500));
    expect(isPulsing()).toBe(false);

    await releaseHeld();
    expect(priceText()).toContain("151,000");
    expect(isPulsing()).toBe(false);
    expect(animate).toHaveBeenCalledTimes(1);
  });

  it("pulses 500 ms, retargets a burst to the latest price and never on load, a repeat or a stale replay", async () => {
    render(<App user={SELLER_USER}><MyListings /></App>);
    await settle();
    await sendLive("ready", control("40"));
    expect(isPulsing()).toBe(false);
    expect(animate).not.toHaveBeenCalled();

    await sendLive("bid.accepted", bidEvent(3, { listing_id: LIVE_ID, cursor: "41" }));
    expect(isPulsing()).toBe(true);
    const [frames, timing] = animate.mock.calls[0] as [Keyframe[], KeyframeAnimationOptions];
    expect(frames.map(({ transform }) => transform)).toEqual(["scale(1)", "scale(1.06)", "scale(1)"]);
    expect(timing.duration).toBe(500);

    await act(() => vi.advanceTimersByTimeAsync(300));
    await sendLive("bid.accepted", bidEvent(4, { listing_id: LIVE_ID, cursor: "42" }));
    expect(animate).toHaveBeenCalledTimes(2);
    expect(announced()).toBe("New bid: ₪151,500");
    await act(() => vi.advanceTimersByTimeAsync(300));
    expect(isPulsing()).toBe(true); // 600 ms after the first bid, 300 ms after the latest
    await act(() => vi.advanceTimersByTimeAsync(200));
    expect(isPulsing()).toBe(false);

    await sendLive("bid.accepted", bidEvent(4, { listing_id: LIVE_ID, cursor: "43" }));
    await sendLive("bid.accepted", bidEvent(2, { listing_id: LIVE_ID, cursor: "44" }));
    expect(isPulsing()).toBe(false);
    expect(animate).toHaveBeenCalledTimes(2);
    expect(priceText()).toContain("151,500");
  });

  it("with reduced motion, holds a static highlight for 500 ms and does not scale", async () => {
    window.matchMedia = vi.fn((query: string) => ({ matches: query.includes("reduce") }) as MediaQueryList);
    render(<App user={SELLER_USER}><MyListings /></App>);
    await settle();
    await sendLive("ready", control("40"));

    await sendLive("bid.accepted", bidEvent(3, { listing_id: LIVE_ID, cursor: "41" }));
    expect(isPulsing()).toBe(true);
    expect(animate).not.toHaveBeenCalled();
    await act(() => vi.advanceTimersByTimeAsync(500));
    expect(isPulsing()).toBe(false);
  });

  for (const locale of ["en", "he"] as const) {
    it(`${locale}: says the figures may be behind while reconnecting, and stale after two failed reads`, async () => {
      render(<App user={BUYER} locale={locale}><MyBids /></App>);
      await settle();
      await sendLive("ready", control("40"));
      const text = ui(locale).private_auction;
      expect(screen.queryByText(text.reconnecting)).toBeNull();

      act(() => sources.at(-1)!.fail(0));
      await settle();
      expect(screen.getByRole("status")).toHaveTextContent(text.reconnecting);

      service.down = true;
      await act(() => vi.advanceTimersByTimeAsync(5_000));
      expect(screen.queryByText(text.stale)).toBeNull();
      await act(() => vi.advanceTimersByTimeAsync(5_000));
      expect(screen.getByRole("status")).toHaveTextContent(text.stale);
      expect(screen.getAllByRole("listitem")).toHaveLength(1);

      service.down = false;
      await act(() => vi.advanceTimersByTimeAsync(5_000));
      expect(screen.queryByText(text.stale)).toBeNull();
      await sendLive("ready", control("41"));
      expect(screen.queryByRole("status")).toBeNull();
    });
  }
});

describe("a closure the private read has not seen is read again (056 G3)", () => {
  const STALE = "Prices could not be refreshed and may be out of date.";
  // The feed's own tab is `tab`; the catch-up reads watch the document.
  function showDocument(state: DocumentVisibilityState) {
    Object.defineProperty(document, "visibilityState", { configurable: true, get: () => state });
    act(() => {
      document.dispatchEvent(new Event("visibilitychange"));
    });
  }

  afterEach(() => {
    Reflect.deleteProperty(document, "visibilityState");
  });

  /** Closes the auction on the feed; with `failFinalRead`, the private read after it fails. */
  async function closeMyBid({ failFinalRead = false, hidden = false } = {}) {
    render(<App user={BUYER}><MyBids /></App>);
    await settle();
    await sendLive("ready", control("40"));
    service.down = failFinalRead;
    if (hidden) showDocument("hidden");
    await sendLive("auction.closed", closedEvent(3, { listing_id: LIVE_ID, cursor: "41" }));
  }

  it("My bids: a failed final read is retried until the result shows, then reads stop", async () => {
    await closeMyBid({ failFinalRead: true });
    const afterClose = reads("/users/me/bids");
    expect(standingText()).toBeUndefined();
    expect(figuresText()).toContain("Sold");

    await act(() => vi.advanceTimersByTimeAsync(2_000));
    expect(reads("/users/me/bids")).toBe(afterClose + 1);
    expect(screen.getByRole("status")).toHaveTextContent(STALE);
    expect(figuresText()).toContain("Sold"); // a failed read never reopens the auction

    service.down = false;
    service.myBids = bidsPage("lost");
    await act(() => vi.advanceTimersByTimeAsync(5_000));
    expect(standingText()).toBe("Lost");
    expect(screen.queryByRole("status")).toBeNull();

    const settled = reads("/users/me/bids");
    await act(() => vi.advanceTimersByTimeAsync(120_000));
    expect(reads("/users/me/bids")).toBe(settled);
  });

  it("My bids: a final read from before the closure is retried, marked stale after two, never guessed", async () => {
    await closeMyBid(); // the service still answers with the running auction
    const afterClose = reads("/users/me/bids");
    expect(standingText()).toBeUndefined();

    await act(() => vi.advanceTimersByTimeAsync(2_000));
    expect(reads("/users/me/bids")).toBe(afterClose + 1);
    expect(screen.queryByText(STALE)).toBeNull();
    expect(standingText()).toBeUndefined();
    await act(() => vi.advanceTimersByTimeAsync(5_000));
    expect(reads("/users/me/bids")).toBe(afterClose + 2);
    expect(screen.getByRole("status")).toHaveTextContent(STALE);
    expect(standingText()).toBeUndefined();
    expect(figuresText()).toContain("Sold");

    service.myBids = bidsPage("won");
    await act(() => vi.advanceTimersByTimeAsync(10_000));
    expect(standingText()).toBe("Won");
    expect(screen.queryByRole("status")).toBeNull();
  });

  it("My bids: gives up after the recovery delays and stays marked stale", async () => {
    await closeMyBid({ failFinalRead: true });
    const afterClose = reads("/users/me/bids");
    await act(() => vi.advanceTimersByTimeAsync(300_000));
    expect(reads("/users/me/bids")).toBe(afterClose + 4);
    expect(screen.getByRole("status")).toHaveTextContent(STALE);
    expect(standingText()).toBeUndefined();
  });

  it("My bids: a hidden tab waits and reads on its return", async () => {
    await closeMyBid({ failFinalRead: true, hidden: true });
    const afterClose = reads("/users/me/bids");
    await act(() => vi.advanceTimersByTimeAsync(60_000));
    expect(reads("/users/me/bids")).toBe(afterClose);

    service.down = false;
    service.myBids = bidsPage("lost");
    showDocument("visible");
    await settle();
    expect(reads("/users/me/bids")).toBe(afterClose + 1);
    expect(standingText()).toBe("Lost");
  });

  it("My bids: stops on sign-out, on another account and on unmount", async () => {
    const { rerender, unmount } = render(<App user={BUYER}><MyBids /></App>);
    await settle();
    await sendLive("ready", control("40"));
    service.down = true;
    await sendLive("auction.closed", closedEvent(3, { listing_id: LIVE_ID, cursor: "41" }));

    rerender(<App user={null}><MyBids /></App>);
    let before = privateReads();
    await act(() => vi.advanceTimersByTimeAsync(60_000));
    expect(privateReads()).toBe(before);

    service.down = false;
    service.myBids = { items: [], total: 0 };
    rerender(<App user={OTHER_BUYER}><MyBids /></App>);
    await settle();
    before = privateReads();
    await act(() => vi.advanceTimersByTimeAsync(60_000));
    expect(privateReads()).toBe(before);
    expect(screen.getByText("You have not bid on a car yet.")).toBeInTheDocument();

    rerender(<App user={BUYER}><MyBids /></App>);
    await settle();
    service.down = true;
    await sendLive("auction.closed", closedEvent(3, { listing_id: LIVE_ID, cursor: "42" }));
    unmount();
    before = privateReads();
    await act(() => vi.advanceTimersByTimeAsync(60_000));
    expect(privateReads()).toBe(before);
  });

  it("My listings: a failed final read is retried until the list has the closure", async () => {
    render(<App user={SELLER_USER}><MyListings /></App>);
    await settle();
    await sendLive("ready", control("40"));
    service.down = true;
    await sendLive("auction.closed", closedEvent(3, { listing_id: LIVE_ID, cursor: "41" }));
    const afterClose = reads("/users/me/listings");
    const status = () => screen.getAllByRole("listitem")[0].querySelector("[data-status]")?.textContent;
    expect(status()).toBe("Closed");

    service.down = false;
    service.myListings = [{ ...asCard(sellerLiveListing(NOW)), status: "closed", outcome: "sold", bid_count: 3 }, asCard(draftListing(NOW))];
    await act(() => vi.advanceTimersByTimeAsync(2_000));
    expect(reads("/users/me/listings")).toBe(afterClose + 1);
    expect(status()).toBe("Closed");
    expect(screen.getAllByRole("listitem")).toHaveLength(2);

    await act(() => vi.advanceTimersByTimeAsync(120_000));
    expect(reads("/users/me/listings")).toBe(afterClose + 1);
    expect(screen.queryByRole("status")).toBeNull();
  });

  it("the seller view retries a failed or older owner read after the closure, keeping it closed", async () => {
    render(<App user={SELLER_USER}><SellerListingView listingId={LIVE_ID} /></App>);
    await settle();
    await sendLive("ready", control("40"));
    service.down = true;
    await sendLive("auction.closed", closedEvent(3, { listing_id: LIVE_ID, cursor: "41" }));
    const afterClose = reads(`/listings/${LIVE_ID}`);
    const headingStatus = () => screen.getByRole("heading", { level: 1 }).parentElement?.querySelector("[data-status]");

    service.down = false; // answers from before the closure
    await act(() => vi.advanceTimersByTimeAsync(2_000));
    expect(reads(`/listings/${LIVE_ID}`)).toBe(afterClose + 1);
    expect(headingStatus()).toHaveTextContent("Closed");
    expect(figuresText()).toContain("Sold");
    await act(() => vi.advanceTimersByTimeAsync(5_000));
    expect(reads(`/listings/${LIVE_ID}`)).toBe(afterClose + 2);
    expect(screen.getByText(STALE)).toBeInTheDocument();

    service.seller = { ...sellerLiveListing(NOW), status: "closed", outcome: "sold", bid_count: 3 };
    await act(() => vi.advanceTimersByTimeAsync(10_000));
    expect(reads(`/listings/${LIVE_ID}`)).toBe(afterClose + 3);
    expect(headingStatus()).toHaveTextContent("Closed");
    expect(screen.queryByText(STALE)).toBeNull();

    await act(() => vi.advanceTimersByTimeAsync(120_000));
    expect(reads(`/listings/${LIVE_ID}`)).toBe(afterClose + 3);
  });
});
