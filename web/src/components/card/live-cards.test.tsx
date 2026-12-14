import { act, cleanup, screen, within } from "@testing-library/react";
import { useState, type ReactElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LiveInventory } from "@/components/home/LiveInventory";
import type { Locale } from "@/i18n/routing";
import type { ListingOut, ListingPage } from "@/lib/api/types";
import { LiveFeed } from "@/lib/live/feed";
import { bidEvent, closedEvent, control, FakeEventSource, FakeTab } from "@/lib/live/testkit";
import { renderInApp } from "../../../test/render";
import { CompactCard } from "./CompactCard";
import { ListingCard } from "./ListingCard";
import { PULSE_SCALE } from "./PulsingPrice";

/** 056 Demo G: listing cards, compact cards and the masthead follow the tab's one live feed.
 * A real LiveFeed runs on a fake EventSource; the public list reads are counted, and no card
 * may ever read its own listing. The cars below are this file's own. */

const { getListings, getListing, getBids } = vi.hoisted(() => ({
  getListings: vi.fn(),
  getListing: vi.fn(),
  getBids: vi.fn(),
}));
vi.mock("@/lib/api/listing-browser", () => ({ getListings, getListing, getBids }));

const feedHarness = vi.hoisted(() => ({ feed: null as unknown }));
vi.mock("@/lib/live/feed", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/live/feed")>();
  return { ...actual, liveFeed: () => feedHarness.feed };
});

const T0 = "2026-12-16T09:30:00+00:00";
const LATER = "2026-12-16T09:31:00+00:00";
const KIA = "1b6e0f2a-3c4d-4e5f-8a9b-0c1d2e3f4a5b";
const SKODA = "2c7f1a3b-4d5e-4f60-9b0c-1d2e3f4a5b6c";
const HYUNDAI = "3d8a2b4c-5e6f-4071-8c1d-2e3f4a5b6c7d";

/** One live car on the server's list at `count` bids; prices follow the feed testkit's rule. */
function car(id: string, count: number, serverTime = T0, overrides: Partial<ListingOut> = {}): ListingOut {
  const price = count === 0 ? null : 150_000 + (count - 1) * 500;
  const names: Record<string, [string, string]> = {
    [KIA]: ["Kia", "Picanto"],
    [SKODA]: ["Skoda", "Octavia"],
    [HYUNDAI]: ["Hyundai", "i20"],
  };
  const [make, model] = names[id];
  return {
    id,
    status: "live",
    title: { he: "", en: "" },
    description: { he: "", en: "" },
    plate: "",
    car: {
      make_he: make,
      make_en: make,
      model_he: model,
      commercial_name: model,
      year: 2021,
      fuel: "petrol",
      owner_type: "private",
      specs: { gearbox: "automatic" },
    },
    mileage: 48_000,
    mileage_label: "registry",
    starting_price: 150_000,
    current_price: price,
    minimum_bid: price === null ? 150_000 : price + 500,
    bid_count: count,
    has_reserve: false,
    ends_at: "2026-12-18T09:30:00+00:00",
    server_time: serverTime,
    outcome: null,
    final_price: null,
    winner: null,
    seller: { id: "seller", display_name: "Seller" },
    photos: [],
    registry_data_date: null,
    needs_odometer_photo: false,
    badges: [],
    ...overrides,
  };
}

function pageOf(items: ListingOut[]): ListingPage {
  return { items, page: 1, page_size: 7, total: items.length };
}

let sources: FakeEventSource[];
let tab: FakeTab;
let queryRound = 0;

function stream(): FakeEventSource {
  return sources[sources.length - 1];
}

function send(type: string, data: object) {
  act(() => stream().send(type, data));
}

/** The feed stands at a cursor and is tailing. */
function goLive() {
  send("ready", control("1"));
}

function bid(listingId: string, count: number) {
  send("bid.accepted", bidEvent(count, { listing_id: listingId }));
}

function renderCards(ui: ReactElement, locale: Locale = "en") {
  return renderInApp(ui, { locale });
}

/** Renders `initial` inside the app's providers; the returned function swaps what shows. */
function renderSwappable(initial: ReactElement): (next: ReactElement) => void {
  let swap: (next: ReactElement) => void = () => {};
  function Swappable() {
    const [shown, setShown] = useState(initial);
    swap = setShown;
    return shown;
  }
  renderCards(<Swappable />);
  return (next) => act(() => swap(next));
}

/** The home page's masthead and rows, each list under a query of this test alone. */
function renderHome(ranked: ListingOut[], ending: ListingOut[], locale: Locale = "en") {
  queryRound += 1;
  const rankedQuery = `sort=rank&page_size=7&round=${queryRound}`;
  const endingQuery = `sort=ending&page_size=3&round=${queryRound}`;
  const result = renderCards(
    <LiveInventory
      rankedQuery={rankedQuery}
      ranked={pageOf(ranked)}
      endingQuery={endingQuery}
      ending={pageOf(ending)}
      listQuery=""
      heading={<h2>Auctions</h2>}
    />,
    locale,
  );
  return { ...result, rankedQuery, endingQuery };
}

/** The public list reads made so far, by query, in a stable order. */
function listReads(): string[] {
  return getListings.mock.calls.map(([query]) => String(query)).toSorted();
}

function announcements(): string[] {
  const regions = [...document.querySelectorAll('[aria-live="polite"]')];
  return regions.map((region) => region.textContent ?? "").filter(Boolean);
}

function pulsing(): Element[] {
  return [...document.querySelectorAll("[data-pulse]")];
}

/** The masthead's figure under its label. */
function mastheadPrice(): string {
  return screen.getByRole("region", { name: /On sale now|במכירה עכשיו/ }).querySelector("dd")?.textContent ?? "";
}

beforeEach(() => {
  vi.useFakeTimers({ now: Date.parse(T0) });
  vi.stubGlobal("matchMedia", () => ({ matches: false }));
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
  getListings.mockReset();
  getListing.mockReset();
  getBids.mockReset();
});

afterEach(async () => {
  cleanup();
  // Released cards leave the store a microtask later.
  await act(async () => {});
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("live listing cards (056 Demo G)", () => {
  it("G1: a bid moves the car's price on the masthead and both rows, pulses each for 500 ms and is announced once", () => {
    renderHome([car(KIA, 2), car(SKODA, 1)], [car(KIA, 2)]);
    goLive();
    expect(pulsing()).toHaveLength(0);

    bid(KIA, 3);

    const kiaCards = screen.getAllByRole("article").filter((card) => card.textContent?.includes("Picanto"));
    expect(kiaCards).toHaveLength(2);
    for (const card of kiaCards) expect(within(card).getByText("₪151,000")).toBeInTheDocument();
    expect(mastheadPrice()).toBe("₪151,000");
    expect(pulsing()).toHaveLength(3);
    expect(announcements()).toEqual(["Kia Picanto 2021: Current bid ₪151,000"]);

    act(() => vi.advanceTimersByTime(499));
    expect(pulsing()).toHaveLength(3);
    act(() => vi.advanceTimersByTime(1));
    expect(pulsing()).toHaveLength(0);
    // The announcement stays as it was, so nothing is spoken again when the pulse ends.
    expect(announcements()).toEqual(["Kia Picanto 2021: Current bid ₪151,000"]);
  });

  it("G1: the first bid pulses even at the opening price, and the label turns to the current bid", () => {
    renderCards(<ListingCard listing={car(KIA, 0)} />);
    goLive();
    expect(screen.getByRole("article")).toHaveTextContent("Starting price ₪150,000");

    bid(KIA, 1);

    expect(screen.getByRole("article")).toHaveTextContent("Current bid ₪150,000");
    expect(pulsing()).toHaveLength(1);
  });

  it("G1: no pulse on load, on a repeat, on a stale replay or on a newer list read", () => {
    const rerender = renderSwappable(<ListingCard listing={car(KIA, 2)} />);
    goLive();
    bid(KIA, 3);
    act(() => vi.advanceTimersByTime(500));

    send("bid.accepted", bidEvent(3, { listing_id: KIA }));
    send("bid.accepted", bidEvent(2, { listing_id: KIA }));
    expect(pulsing()).toHaveLength(0);
    expect(screen.getByRole("article")).toHaveTextContent("₪151,000");

    // A list read that moved on by two bids is the server's render, not a bid seen arriving.
    rerender(<ListingCard listing={car(KIA, 5, LATER)} />);
    expect(screen.getByRole("article")).toHaveTextContent("₪152,000");
    expect(pulsing()).toHaveLength(0);

    // An older list read never moves the price back.
    rerender(<ListingCard listing={car(KIA, 1)} />);
    expect(screen.getByRole("article")).toHaveTextContent("₪152,000");
  });

  it("G1: a burst pulses once at its latest price and a bid during a pulse restarts it", () => {
    renderCards(<ListingCard listing={car(KIA, 1)} />);
    // A replay after reconnecting arrives as one batch.
    act(() => {
      stream().send("bid.accepted", bidEvent(2, { listing_id: KIA }));
      stream().send("bid.accepted", bidEvent(3, { listing_id: KIA }));
      stream().send("bid.accepted", bidEvent(4, { listing_id: KIA }));
      stream().send("ready", control("2"));
    });
    expect(pulsing()).toHaveLength(1);
    expect(screen.getByRole("article")).toHaveTextContent("₪151,500");
    expect(announcements()).toEqual(["Kia Picanto 2021: Current bid ₪151,500"]);

    act(() => vi.advanceTimersByTime(300));
    const firstKey = pulsing()[0].getAttribute("data-pulse");
    bid(KIA, 5);
    expect(pulsing()[0].getAttribute("data-pulse")).not.toBe(firstKey);
    act(() => vi.advanceTimersByTime(499));
    expect(pulsing()).toHaveLength(1);
    act(() => vi.advanceTimersByTime(1));
    expect(pulsing()).toHaveLength(0);
  });

  it("G3: a closure shows the outcome and never pulses; a later list read cannot reopen it", () => {
    const rerender = renderSwappable(<ListingCard listing={car(KIA, 3)} />);
    goLive();
    send("auction.closed", closedEvent(3, { listing_id: KIA }));
    expect(screen.getByRole("article").querySelector("p")).toHaveTextContent(/^Sold$/);
    expect(pulsing()).toHaveLength(0);

    rerender(<ListingCard listing={car(KIA, 3, T0)} />);
    expect(screen.getByRole("article").querySelector("p")).toHaveTextContent(/^Sold$/);
  });

  it("G4: only a transform moves, to 106% and back in 500 ms; with reduced motion the highlight stays still", () => {
    const animate = vi.fn(() => ({ cancel: vi.fn() }));
    Object.defineProperty(HTMLElement.prototype, "animate", { configurable: true, value: animate });
    try {
      renderCards(<ListingCard listing={car(KIA, 1)} />);
      goLive();
      bid(KIA, 2);
      expect(animate).toHaveBeenCalledTimes(1);
      const [keyframes, timing] = animate.mock.calls[0] as unknown as [Keyframe[], KeyframeAnimationOptions];
      expect(keyframes.flatMap((frame) => Object.keys(frame).filter((key) => key !== "offset"))).toEqual([
        "transform",
        "transform",
        "transform",
      ]);
      expect(keyframes[1].transform).toBe(`scale(${PULSE_SCALE})`);
      expect(keyframes[2].transform).toBe("scale(1)");
      expect(timing.duration).toBe(500);
      // The highlight changes colours only: no padding, margin or size.
      expect(pulsing()[0].className).toMatch(/bg-verified-tint text-verified ring-2/);
      expect(pulsing()[0].className).not.toMatch(/\b(p|m|px|py|w|h)-/);

      vi.stubGlobal("matchMedia", () => ({ matches: true }));
      bid(KIA, 3);
      expect(animate).toHaveBeenCalledTimes(1);
      expect(pulsing()[0].className).toMatch(/bg-verified-tint/);
    } finally {
      delete (HTMLElement.prototype as { animate?: unknown }).animate;
    }
  });

  it("G4: in Hebrew the announcement speaks the page's language and the amount stays left to right", () => {
    renderCards(<ListingCard listing={car(SKODA, 1)} />, "he");
    goLive();
    bid(SKODA, 2);
    expect(announcements()).toEqual([expect.stringMatching(/^.+: הצעה נוכחית .*150,500/)]);
    const price = pulsing()[0].querySelector("[dir]");
    expect(price).toHaveAttribute("dir", "ltr");
    expect(price).toHaveTextContent("150,500");
  });

  it("G4: a pulse never moves focus from the card the keyboard is on", () => {
    renderCards(
      <>
        <ListingCard listing={car(KIA, 1)} />
        <ListingCard listing={car(SKODA, 1)} />
      </>,
    );
    goLive();
    const skodaLink = screen.getByRole("link", { name: /Octavia/ });
    skodaLink.focus();
    bid(KIA, 2);
    bid(SKODA, 2);
    expect(document.activeElement).toBe(skodaLink);
  });

  it("G1: when the announcing card leaves, the other card on show speaks for the car, still once", () => {
    const rerender = renderSwappable(
      <>
        <ListingCard key="a" listing={car(KIA, 1)} />
        <CompactCard key="b" listing={car(KIA, 1)} />
      </>,
    );
    goLive();
    rerender(
      <>
        <CompactCard key="b" listing={car(KIA, 1)} />
      </>,
    );
    bid(KIA, 2);
    expect(announcements()).toEqual(["Kia Picanto 2021: Current bid ₪150,500"]);
    expect(screen.getByRole("article")).toHaveTextContent("₪150,500");
  });

  it("G2: live data never changes which cars the masthead shows or their order", () => {
    renderHome([car(KIA, 1), car(SKODA, 4), car(HYUNDAI, 2)], [car(HYUNDAI, 2)]);
    goLive();
    const order = () => screen.getAllByRole("button", { name: /^Show / }).map((button) => button.getAttribute("aria-label"));
    const before = order();
    bid(HYUNDAI, 9);
    bid(KIA, 2);
    expect(order()).toEqual(before);
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("Picanto");
    expect(mastheadPrice()).toBe("₪150,500");
  });
});

describe("recovery without a read per card (056 Demo G, G3a)", () => {
  it("G3: a bid between the server's render and the feed's ready shows after one round of list reads, without a pulse", async () => {
    const { rankedQuery, endingQuery } = renderHome([car(KIA, 1), car(SKODA, 1)], [car(KIA, 1)]);
    getListings.mockImplementation(async (query: URLSearchParams) =>
      pageOf(query.toString() === rankedQuery ? [car(KIA, 4, LATER), car(SKODA, 1, LATER)] : [car(KIA, 4, LATER)]),
    );

    goLive();
    await act(async () => {});

    expect(listReads()).toEqual([endingQuery, rankedQuery].toSorted());
    expect(getListing).not.toHaveBeenCalled();
    expect(getBids).not.toHaveBeenCalled();
    expect(mastheadPrice()).toBe("₪151,500");
    // A catch-up is not a bid seen arriving.
    expect(pulsing()).toHaveLength(0);
  });

  it("G3a: a reset reads each list on show once, never a card's own listing", async () => {
    const { rankedQuery, endingQuery } = renderHome([car(KIA, 1), car(SKODA, 1)], [car(KIA, 1)]);
    goLive();
    await act(async () => {});
    getListings.mockClear();
    getListings.mockImplementation(async (query: URLSearchParams) =>
      pageOf(query.toString() === rankedQuery ? [car(KIA, 4, LATER), car(SKODA, 1, LATER)] : [car(KIA, 4, LATER)]),
    );

    send("reset", control("7"));
    await act(async () => {});

    expect(listReads()).toEqual([endingQuery, rankedQuery].toSorted());
    expect(getListing).not.toHaveBeenCalled();
    expect(getBids).not.toHaveBeenCalled();
    expect(mastheadPrice()).toBe("₪151,500");
    expect(pulsing()).toHaveLength(0);
  });

  it("G3a: a car a catch-up brings on show while the feed is live starts without a second round", async () => {
    const { rankedQuery, endingQuery } = renderHome([car(KIA, 1)], [car(KIA, 1)]);
    goLive();
    await act(async () => {});
    getListings.mockClear();
    getListings.mockImplementation(async (query: URLSearchParams) =>
      pageOf(query.toString() === rankedQuery ? [car(KIA, 1, LATER), car(HYUNDAI, 2, LATER)] : [car(KIA, 1, LATER)]),
    );

    send("reset", control("7"));
    await act(async () => {});
    await act(async () => {});

    expect(screen.getAllByText(/Hyundai/).length).toBeGreaterThan(0);
    expect(listReads()).toEqual([endingQuery, rankedQuery].toSorted());
    bid(HYUNDAI, 3);
    expect(screen.getAllByText("₪151,000").length).toBeGreaterThan(0);
  });

  /** Holds the next round of list reads until the test answers it with these pages; later
   * rounds get the same pages at once. */
  function holdNextRound(rankedQuery: string, ranked: ListingOut[], ending: ListingOut[]): () => Promise<void> {
    const pageFor = (query: URLSearchParams) => pageOf(query.toString() === rankedQuery ? ranked : ending);
    const held: (() => void)[] = [];
    getListings.mockImplementation(
      (query: URLSearchParams) => new Promise((resolve) => held.push(() => resolve(pageFor(query)))),
    );
    return async () => {
      getListings.mockImplementation(async (query: URLSearchParams) => pageFor(query));
      await act(async () => held.forEach((answer) => answer()));
      await act(async () => {});
    };
  }

  it("G3: a bid on a newly shown car between its list snapshot and its card subscribing still shows, silently", async () => {
    const { rankedQuery, endingQuery } = renderHome([car(KIA, 1)], [car(KIA, 1)]);
    goLive();
    await act(async () => {});
    getListings.mockClear();
    const answer = holdNextRound(rankedQuery, [car(KIA, 1, LATER)], [car(KIA, 1, LATER), car(HYUNDAI, 2, LATER)]);

    send("reset", control("7"));
    // The server read Hyundai at two bids; a third is accepted before its card subscribes.
    bid(HYUNDAI, 3);
    await answer();

    const hyundai = screen.getAllByRole("article").find((card) => card.textContent?.includes("i20"));
    expect(hyundai).toHaveTextContent("₪151,000");
    expect(listReads()).toEqual([endingQuery, rankedQuery].toSorted());
    expect(getListing).not.toHaveBeenCalled();
    expect(getBids).not.toHaveBeenCalled();
    expect(pulsing()).toHaveLength(0);
    expect(announcements()).toEqual([]);

    // The next bid is a bid seen arriving, and pulses once.
    bid(HYUNDAI, 4);
    expect(hyundai).toHaveTextContent("₪151,500");
    expect(pulsing()).toHaveLength(1);
  });

  it("G3: a closure of a newly shown car between its list snapshot and its card subscribing still shows", async () => {
    const { rankedQuery } = renderHome([car(KIA, 1)], [car(KIA, 1)]);
    goLive();
    await act(async () => {});
    const answer = holdNextRound(rankedQuery, [car(KIA, 1, LATER)], [car(KIA, 1, LATER), car(HYUNDAI, 2, LATER)]);

    send("reset", control("7"));
    send("auction.closed", closedEvent(3, { listing_id: HYUNDAI }));
    await answer();

    const hyundai = screen.getAllByRole("article").find((card) => card.textContent?.includes("i20"));
    expect(hyundai?.querySelector("p")).toHaveTextContent(/^Sold$/);
    expect(pulsing()).toHaveLength(0);
  });

  it("G3a: a Back to the home page while the feed is live reads its lists in one round, the start included", async () => {
    getListings.mockImplementation(async () => pageOf([car(KIA, 1, LATER)]));
    const first = renderHome([car(KIA, 1)], [car(KIA, 1)]);
    goLive();
    await act(async () => {});
    first.unmount();
    await act(async () => {});
    getListings.mockClear();

    window.dispatchEvent(new PopStateEvent("popstate"));
    const { rankedQuery, endingQuery } = renderHome([car(KIA, 1)], [car(KIA, 1)]);
    await act(async () => {});

    expect(listReads()).toEqual([endingQuery, rankedQuery].toSorted());
  });

  it("G3: a round begun before the feed's ready does not stand in for its start", async () => {
    let answerFirstRound = () => {};
    getListings.mockImplementationOnce(
      () => new Promise((resolve) => (answerFirstRound = () => resolve(pageOf([car(KIA, 1, T0)])))),
    );
    getListings.mockImplementation(async () => pageOf([car(KIA, 3, LATER)]));
    window.dispatchEvent(new PopStateEvent("popstate"));
    renderHome([car(KIA, 1)], [car(KIA, 1)]);
    await act(async () => {});
    expect(getListings).toHaveBeenCalledTimes(2);

    goLive();
    await act(async () => answerFirstRound());
    await act(async () => {});

    expect(getListings).toHaveBeenCalledTimes(4);
    expect(mastheadPrice()).toBe("₪151,000");
  });

  it("G3: with the stream down one round reads the lists every 5 s while visible, none while hidden, and it stops once live", async () => {
    renderHome([car(KIA, 1)], [car(KIA, 1)]);
    getListings.mockImplementation(async () => pageOf([car(KIA, 1, LATER)]));
    goLive();
    await act(async () => {});
    getListings.mockClear();
    act(() => stream().fail(0));

    await act(async () => vi.advanceTimersByTime(5_000));
    expect(getListings).toHaveBeenCalledTimes(2);

    act(() => tab.show("hidden"));
    await act(async () => vi.advanceTimersByTime(30_000));
    expect(getListings).toHaveBeenCalledTimes(2);

    // The return reads the lists to catch up, then the feed is live again.
    await act(async () => tab.show("visible"));
    goLive();
    await act(async () => {});
    getListings.mockClear();
    await act(async () => vi.advanceTimersByTime(15_000));
    expect(getListings).not.toHaveBeenCalled();
  });

  it("G3: a stream that fails before its first ready still reads the lists every 5 s while visible, and a bid it brings pulses", async () => {
    const { rankedQuery } = renderHome([car(KIA, 1)], [car(SKODA, 1)]);
    getListings.mockImplementation(async (query: URLSearchParams) =>
      pageOf(query.toString() === rankedQuery ? [car(KIA, 2, LATER)] : [car(SKODA, 1, LATER)]),
    );
    act(() => stream().fail(2));

    await act(async () => vi.advanceTimersByTime(4_999));
    expect(getListings).not.toHaveBeenCalled();
    await act(async () => vi.advanceTimersByTime(1));

    expect(getListings).toHaveBeenCalledTimes(2);
    expect(mastheadPrice()).toBe("₪150,500");
    expect(pulsing()).toHaveLength(2);
  });

  it("G3: a bid brought by the fallback poll is reflected within 6 s and pulses", async () => {
    const { rankedQuery } = renderHome([car(KIA, 1)], [car(SKODA, 1)]);
    getListings.mockImplementation(async (query: URLSearchParams) =>
      pageOf(query.toString() === rankedQuery ? [car(KIA, 1)] : [car(SKODA, 1)]),
    );
    goLive();
    await act(async () => {});
    act(() => stream().fail(0));
    getListings.mockImplementation(async (query: URLSearchParams) =>
      pageOf(query.toString() === rankedQuery ? [car(KIA, 2, LATER)] : [car(SKODA, 1, LATER)]),
    );

    await act(async () => vi.advanceTimersByTime(5_000));

    expect(mastheadPrice()).toBe("₪150,500");
    expect(pulsing()).toHaveLength(2);
  });
});
