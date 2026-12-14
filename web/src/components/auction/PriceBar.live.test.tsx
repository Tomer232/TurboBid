import { act, fireEvent, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { BidOut, ListingDetailOut, ListingOut, MyBidPage, UserOut } from "@/lib/api/types";
import { LiveFeed } from "@/lib/live/feed";
import { FakeEventSource, FakeTab, bidEvent, bidIdFor, bidRow, control, listingAt } from "@/lib/live/testkit";
import { createFormats } from "@/i18n/format";
import { jsonResponse, renderInApp } from "../../../test/render";
import { PriceBar } from "./PriceBar";
import { PULSE_MS } from "./useLiveListing";

/** 056 Demo G on the car page: the bar and its bid form fed by a real LiveFeed on a fake
 * EventSource (this file's own fixtures, not the shared mock API) and a fake listing-service
 * the test can break. Payloads follow the service's 201 and event schemas. */

const feedHarness = vi.hoisted(() => ({ feed: null as unknown }));
vi.mock("@/lib/live/feed", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/live/feed")>();
  return { ...actual, liveFeed: () => feedHarness.feed };
});

const T0 = "2026-12-16T09:30:00+00:00";
// Every bidder in the fixtures is called Dana: leadership never follows from the name.
const BUYER: UserOut = { id: "buyer-1", display_name: "Dana", locale: "en" };
const SELLER: UserOut = { id: "seller", display_name: "Seller", locale: "he" };

interface Service {
  listing: ListingDetailOut;
  bids: BidOut[];
  /** null: the viewer has no bid here. */
  leading: boolean | null;
  publicDown: boolean;
  /** Reads of the viewer's own bids wait in `heldPrivate` until the test releases them. */
  holdPrivate: boolean;
  /** What `POST /bids` does. */
  post: () => Promise<Response>;
}

let service: Service;
let posts: number[];
let sources: FakeEventSource[];
let heldPrivate: (() => void)[];

function myBids(): MyBidPage {
  if (service.leading === null) return { items: [], total: 0 };
  const item = {
    listing: service.listing as unknown as ListingOut,
    my_highest_bid: 150_000,
    my_last_bid_at: T0,
    is_highest_bidder: service.leading,
    is_winner: null,
  };
  return { items: [item], total: 1 };
}

/** The real 201 body for the bid that makes the count `count`. */
function created(count: number) {
  const price = 150_000 + (count - 1) * 500;
  return { id: bidIdFor(count), amount: price, current_price: price, bid_count: count, minimum_bid: price + 500 };
}

function serveListingService() {
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
    const url = String(input);
    if (init?.method === "POST") {
      posts.push(JSON.parse(String(init.body)).amount);
      return service.post();
    }
    if (url.includes("/users/me/bids")) {
      if (!service.holdPrivate) return jsonResponse(200, myBids());
      // Answered with the standing as of the release.
      return new Promise<Response>((resolve) => heldPrivate.push(() => resolve(jsonResponse(200, myBids()))));
    }
    if (service.publicDown) throw new TypeError("Failed to fetch");
    if (url.endsWith("/bids")) return jsonResponse(200, { items: service.bids, total: service.bids.length });
    return jsonResponse(200, service.listing);
  });
}

const settle = () => act(() => vi.advanceTimersByTimeAsync(0));

function stream(): FakeEventSource {
  return sources[sources.length - 1];
}

async function sendLive(type: string, data: object) {
  act(() => stream().send(type, data));
  await settle();
}

/** The server has the bid that makes the count `count`, as both its reads and its stream say. */
async function acceptBid(count: number, cursor: string) {
  service.listing = listingAt(count, T0);
  service.bids = [bidRow(count), ...service.bids];
  await sendLive("bid.accepted", bidEvent(count, { cursor }));
}

function renderBar(user: UserOut | null = BUYER, locale: "en" | "he" = "en") {
  return renderInApp(<PriceBar initialListing={service.listing} initialBids={service.bids} />, { user, locale });
}

async function openLive(user: UserOut | null = BUYER, locale: "en" | "he" = "en") {
  const view = renderBar(user, locale);
  await sendLive("ready", control("40"));
  return view;
}

const price = () => screen.getByTestId("current-price");
const pulsing = () => price().querySelector("[data-pulse]");
const notices = () => screen.getByTestId("auction-notices");
const placeBidButton = () => screen.getByRole("button", { name: "Place bid" });
const bidButton = () => screen.getByRole("button", { name: "Bid" });

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(Date.parse(T0));
  service = {
    listing: listingAt(1, T0),
    bids: [bidRow(1)],
    leading: null,
    publicDown: false,
    holdPrivate: false,
    post: async () => jsonResponse(201, created(2)),
  };
  posts = [];
  sources = [];
  heldPrivate = [];
  feedHarness.feed = new LiveFeed({
    url: "/api/listing/live/events",
    openSource: (url) => {
      const source = new FakeEventSource(url);
      sources.push(source);
      return source;
    },
    visibility: new FakeTab(),
  });
  serveListingService();
});

afterEach(() => {
  vi.useRealTimers();
});

describe("G1: the price pulse and its announcement", () => {
  it(`a new price pulses for ${PULSE_MS} ms (±50) by transform, then the figure is still`, async () => {
    await openLive();
    expect(pulsing()).toBeNull();

    await acceptBid(2, "41");
    expect(price()).toHaveTextContent("₪150,500");
    // A grid item at its own width: a box a transform applies to, scaled about the figure's centre.
    expect(pulsing()).toHaveClass("animate-price-pulse", "[grid-area:1/1]", "justify-self-start");

    await act(() => vi.advanceTimersByTimeAsync(PULSE_MS - 50));
    expect(pulsing()).not.toBeNull();
    await act(() => vi.advanceTimersByTimeAsync(100));
    expect(pulsing()).toBeNull();
  });

  it("reduced motion: the same span carries a still green in place of the motion", async () => {
    await openLive();
    await acceptBid(2, "41");
    expect(pulsing()).toHaveClass("motion-reduce:text-verified");
  });

  it("no pulse on load, the first catch-up read, a repeat event or a replay of an older bid", async () => {
    await openLive();
    expect(pulsing()).toBeNull();
    await acceptBid(2, "41");
    await act(() => vi.advanceTimersByTimeAsync(PULSE_MS));

    await sendLive("bid.accepted", bidEvent(2, { cursor: "41" }));
    await sendLive("bid.accepted", bidEvent(1, { cursor: "40" }));
    expect(pulsing()).toBeNull();
    expect(price()).toHaveTextContent("₪150,500");
  });

  it("a burst retargets one pulse to the latest price and keeps every history row", async () => {
    await openLive();
    await acceptBid(2, "41");
    const first = Number(pulsing()?.getAttribute("data-pulse"));
    await act(() => vi.advanceTimersByTimeAsync(200));
    await acceptBid(3, "42");
    await acceptBid(4, "43");

    expect(price()).toHaveTextContent("₪151,500");
    expect(Number(pulsing()?.getAttribute("data-pulse"))).toBe(first + 2);
    fireEvent.click(screen.getByTestId("bid-count"));
    expect(screen.getAllByRole("row")).toHaveLength(5);

    await act(() => vi.advanceTimersByTimeAsync(PULSE_MS + 50));
    expect(pulsing()).toBeNull();
  });

  it.each([
    ["en", "New high bid"],
    ["he", "הצעה גבוהה חדשה"],
  ] as const)("the latest amount is announced politely in %s and stays after the pulse", async (locale, words) => {
    await openLive(BUYER, locale);
    const region = screen.getByTestId("price-announcement");
    expect(region).toHaveAttribute("aria-live", "polite");
    expect(region).toBeEmptyDOMElement();

    await acceptBid(2, "41");
    await act(() => vi.advanceTimersByTimeAsync(PULSE_MS + 50));
    expect(region.textContent).toBe(`${words} ${createFormats(locale).price(150_500)}`);
  });
});

describe("G1: the viewer's verified standing", () => {
  for (const order of ["201 first", "echo first"] as const) {
    it(`own bid, ${order}: leading, Place bid off, one pulse, nothing resent`, async () => {
      await openLive();
      fireEvent.click(placeBidButton());
      fireEvent.click(bidButton());
      service.leading = true;
      let answer: (response: Response) => void = () => {};
      service.post = () => new Promise((resolve) => (answer = resolve));
      fireEvent.click(screen.getByRole("button", { name: "Confirm" }));

      if (order === "echo first") await acceptBid(2, "41");
      await act(async () => answer(jsonResponse(201, created(2))));
      if (order === "201 first") await acceptBid(2, "41");
      await settle();

      expect(price()).toHaveTextContent("₪150,500");
      expect(notices()).toHaveTextContent("You have the highest bid.");
      expect(placeBidButton()).toBeDisabled();
      expect(bidButton()).toBeDisabled();
      expect(screen.queryByTestId("bid-outbid")).toBeNull();
      expect(posts).toEqual([150_500]);
    });
  }

  it("outbid by another tab's bidder: the private read says so, with the next minimum, and bidding reopens", async () => {
    service.leading = true;
    await openLive();
    await settle();
    expect(notices()).toHaveTextContent("You have the highest bid.");

    service.leading = false;
    await acceptBid(2, "41");
    await settle();

    expect(notices()).toHaveTextContent("Outbid · Next bid ₪151,000");
    expect(notices()).not.toHaveTextContent("highest");
    expect(placeBidButton()).toBeEnabled();
  });

  for (const locale of ["en", "he"] as const) {
    it(`${locale}: outbid while the private read is slow, the standing line keeps its place blank, then says Outbid`, async () => {
      const text = {
        en: { leading: "You have the highest bid.", outbid: "Outbid · Next bid" },
        he: { leading: "ההצעה שלך היא הגבוהה ביותר.", outbid: "עקפו אותך · ההצעה הבאה" },
      }[locale];
      const view = renderBar(BUYER, locale);
      await sendLive("ready", control("40"));
      await settle();
      const toggle = view.container.querySelector<HTMLButtonElement>('button[aria-controls="bid-panel"]:not([data-testid="bid-count"])');
      fireEvent.click(toggle!);
      const form = view.container.querySelector("form")!;
      fireEvent.submit(form);
      service.leading = true;
      fireEvent.click(screen.getByRole("button", { name: locale === "en" ? "Confirm" : "אישור" }));
      await acceptBid(2, "41");
      expect(notices()).toHaveTextContent(text.leading);
      const field = screen.getByRole("spinbutton");
      field.focus();

      service.leading = false;
      service.holdPrivate = true;
      await acceptBid(3, "42");

      // The count moved, so "highest" is no longer known: its words only hold the line's place,
      // neither seen nor read out, and nothing else is claimed.
      const placeholder = screen.getByTestId("standing-placeholder");
      expect(placeholder).toHaveClass("invisible");
      expect(placeholder).toHaveAttribute("aria-hidden", "true");
      expect(notices().textContent).toBe(placeholder.textContent);
      expect(toggle).toBeDisabled();
      expect(document.activeElement).toBe(field);

      for (const release of heldPrivate) release();
      await settle();
      expect(screen.queryByTestId("standing-placeholder")).toBeNull();
      expect(notices()).toHaveTextContent(text.outbid);
      expect(notices()).toHaveTextContent("151,500");
      expect(notices()).not.toHaveTextContent(text.leading);
      expect(toggle).toBeEnabled();
      expect(document.activeElement).toBe(field);
    });
  }

  it("a viewer with no standing line gets no held line while their read catches up", async () => {
    await openLive();
    await settle();
    service.holdPrivate = true;
    await acceptBid(2, "41");
    expect(screen.queryByTestId("standing-placeholder")).toBeNull();
    expect(notices()).toBeEmptyDOMElement();
  });

  it("a same-name bid row never makes the viewer the leader", async () => {
    await openLive();
    await acceptBid(2, "41");
    await settle();
    expect(notices()).not.toHaveTextContent("highest");
    expect(placeBidButton()).toBeEnabled();
  });

  it("the seller sees their listing, no standing and no bid form", async () => {
    await openLive(SELLER, "he");
    expect(screen.getByText("זו המודעה שלך.")).toBeInTheDocument();
    expect(screen.queryByRole("spinbutton", { hidden: true })).toBeNull();
  });
});

describe("B: no bidding until the viewer's standing is known (fresh page of the leader)", () => {
  async function releasePrivate() {
    const waiting = heldPrivate;
    heldPrivate = [];
    for (const release of waiting) release();
    await settle();
  }

  for (const locale of ["en", "he"] as const) {
    it(`${locale}: the leader's Place bid is never enabled, before or after the standing arrives`, async () => {
      service.leading = true;
      service.holdPrivate = true;
      const view = renderBar(BUYER, locale);
      const toggle = () => view.container.querySelector<HTMLButtonElement>('button[aria-controls="bid-panel"]:not([data-testid="bid-count"])');
      await sendLive("ready", control("40"));
      expect(toggle()).toBeDisabled();
      expect(toggle()).toHaveAttribute("aria-busy", "true");

      await releasePrivate();
      expect(toggle()).toBeDisabled();
      expect(toggle()).toHaveAttribute("aria-busy", "false");
      expect(notices()).toHaveTextContent(locale === "en" ? "You have the highest bid." : "ההצעה שלך היא הגבוהה ביותר.");
    });
  }

  it("a bidder with no bid here gets Place bid once the read says so, and can bid", async () => {
    service.holdPrivate = true;
    await openLive();
    expect(placeBidButton()).toBeDisabled();

    await releasePrivate();
    expect(placeBidButton()).toBeEnabled();
    fireEvent.click(placeBidButton());
    fireEvent.click(bidButton());
    fireEvent.click(screen.getByRole("button", { name: "Confirm" }));
    await settle();
    expect(posts).toEqual([150_500]);
  });

  it("another bid during review keeps the dialog open; Confirm waits for the standing, then sends once", async () => {
    await openLive();
    fireEvent.click(placeBidButton());
    fireEvent.change(screen.getByLabelText("Your bid (NIS)"), { target: { value: "170000" } });
    fireEvent.click(bidButton());

    service.holdPrivate = true;
    await acceptBid(2, "41");
    const confirm = screen.getByRole("button", { name: "Confirm" });
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    expect(confirm).toBeDisabled();
    fireEvent.click(confirm);
    expect(posts).toEqual([]);

    await releasePrivate();
    expect(confirm).toBeEnabled();
    fireEvent.click(confirm);
    await settle();
    expect(posts).toEqual([170_000]);
  });

  it("the same account leading from another tab: the open review closes and nothing is sent", async () => {
    await openLive();
    fireEvent.click(placeBidButton());
    fireEvent.change(screen.getByLabelText("Your bid (NIS)"), { target: { value: "170000" } });
    fireEvent.click(bidButton());

    service.holdPrivate = true;
    service.leading = true;
    await acceptBid(2, "41");
    await releasePrivate();
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(notices()).toHaveTextContent("You have the highest bid.");
    expect(posts).toEqual([]);
  });
});

describe("AU8: the reserve for everyone watching", () => {
  for (const [locale, metText, notMetText] of [
    ["en", "Reserve met", "Reserve not met"],
    ["he", "הגיע למחיר המינימום", "לא הגיע למחיר המינימום"],
  ] as const) {
    it(`${locale}: a guest's reserve badge turns met right after a reserve-meeting bid from the feed`, async () => {
      service.listing = listingAt(1, T0, { has_reserve: true, reserve_met: false });
      await openLive(null, locale);
      expect(screen.getByText(notMetText)).toBeInTheDocument();

      service.listing = listingAt(2, "2026-12-16T09:30:05+00:00", { has_reserve: true, reserve_met: true });
      await sendLive("bid.accepted", bidEvent(2, { cursor: "41" }));
      expect(screen.getByText(metText)).toBeInTheDocument();
      expect(screen.queryByText(notMetText)).toBeNull();
    });
  }
});

describe("G2: when bidding is off", () => {
  it("B-13: a valid huge bid shows its true amount and the exhausted state", async () => {
    service.listing = listingAt(1, T0, { current_price: 4_999_800, minimum_bid: 5_000_300 });
    await openLive();
    expect(price()).toHaveTextContent("₪4,999,800");
    expect(notices()).toHaveTextContent("Bids have reached the ₪5,000,000 limit.");
    expect(placeBidButton()).toBeDisabled();
  });

  it("a guest sees no sign-in to bid once no valid bid remains", async () => {
    service.listing = listingAt(1, T0, { current_price: 4_999_800, minimum_bid: 5_000_300 });
    await openLive(null);
    expect(screen.queryByRole("link", { name: "Sign in to bid" })).toBeNull();
  });

  it("past the end on the server's clock: closing, the open dialog closes, nothing is sent", async () => {
    service.listing = listingAt(1, T0, { ends_at: "2026-12-16T09:30:20+00:00" });
    await openLive();
    fireEvent.click(placeBidButton());
    fireEvent.change(screen.getByLabelText("Your bid (NIS)"), { target: { value: "160000" } });
    fireEvent.click(bidButton());
    expect(screen.getByRole("dialog")).toBeInTheDocument();

    await act(() => vi.advanceTimersByTimeAsync(21_000));

    expect(screen.getByTestId("time-left")).toHaveTextContent("Closing");
    expect(notices()).toHaveTextContent("The auction is closing.");
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(screen.getByLabelText("Your bid (NIS)")).toHaveValue(160000);
    expect(posts).toEqual([]);
  });
});

describe("G2/G3: the stream and the reads", () => {
  it("a failed stream says reconnecting; two failed refreshes say the figures may be stale", async () => {
    await openLive();
    expect(notices()).not.toHaveTextContent("Reconnecting");

    service.publicDown = true;
    act(() => stream().fail(2));
    await settle();
    expect(notices()).toHaveTextContent("Reconnecting. New bids are checked every 5 seconds.");

    await act(() => vi.advanceTimersByTimeAsync(10_500));
    expect(notices()).toHaveTextContent("These figures may be out of date.");

    service.publicDown = false;
    await act(() => vi.advanceTimersByTimeAsync(5_000));
    expect(notices()).not.toHaveTextContent("out of date");
  });

  it("G3: a typed amount survives a dropped stream and the catch-up after it", async () => {
    await openLive();
    fireEvent.click(placeBidButton());
    const field = screen.getByLabelText("Your bid (NIS)");
    fireEvent.change(field, { target: { value: "170000" } });

    act(() => stream().fail(2));
    service.listing = listingAt(3, T0);
    service.bids = [bidRow(3), bidRow(2), bidRow(1)];
    await act(() => vi.advanceTimersByTimeAsync(5_000));

    expect(price()).toHaveTextContent("₪151,000");
    expect(field).toHaveValue(170000);
  });

  it("closing the panel and opening it again keeps the typed amount", async () => {
    await openLive();
    fireEvent.click(placeBidButton());
    fireEvent.change(screen.getByLabelText("Your bid (NIS)"), { target: { value: "170000" } });
    fireEvent.click(placeBidButton());
    fireEvent.click(placeBidButton());
    expect(screen.getByLabelText("Your bid (NIS)")).toHaveValue(170000);
  });
});

describe("G2 lost 201 on the car page", () => {
  async function bidAndLoseTheAnswer() {
    await openLive();
    fireEvent.click(placeBidButton());
    fireEvent.click(bidButton());
    service.post = async () => {
      throw new TypeError("Failed to fetch");
    };
    fireEvent.click(screen.getByRole("button", { name: "Confirm" }));
    await settle();
  }

  it("accepted after all: the reads show the lead and the form stays off; one POST in all", async () => {
    await openLive();
    fireEvent.click(placeBidButton());
    fireEvent.click(bidButton());
    service.post = async () => {
      // The server took it; the answer was lost on the way back.
      service.listing = listingAt(2, T0);
      service.bids = [bidRow(2), bidRow(1)];
      service.leading = true;
      throw new TypeError("Failed to fetch");
    };
    fireEvent.click(screen.getByRole("button", { name: "Confirm" }));
    await settle();
    await settle();

    expect(price()).toHaveTextContent("₪150,500");
    expect(notices()).toHaveTextContent("You have the highest bid.");
    expect(bidButton()).toBeDisabled();
    expect(posts).toEqual([150_500]);
  });

  it("not accepted: a fresh, explicit confirmation is offered, never a resend", async () => {
    await bidAndLoseTheAnswer();
    await settle();
    expect(screen.getByTestId("bid-outcome")).toHaveTextContent("Your bid did not go through");
    expect(bidButton()).toBeEnabled();
    await act(() => vi.advanceTimersByTimeAsync(30_000));
    expect(posts).toEqual([150_500]);
  });

  it("the check cannot read: blocked until Check again, across a reconnect, and never posts", async () => {
    service.publicDown = true;
    await bidAndLoseTheAnswer();
    await settle();
    expect(screen.getByTestId("bid-outcome")).toHaveTextContent("We could not check");
    expect(bidButton()).toBeDisabled();

    service.publicDown = false;
    await sendLive("ready", control("44"));
    await act(() => vi.advanceTimersByTimeAsync(30_000));
    expect(bidButton()).toBeDisabled();

    fireEvent.click(screen.getByRole("button", { name: "Check again" }));
    await settle();
    expect(bidButton()).toBeEnabled();
    expect(posts).toEqual([150_500]);
  });
});

describe("G4: Hebrew", () => {
  it("the standing, the cap and the reconnecting cue are Hebrew; amounts read left to right", async () => {
    service.listing = listingAt(1, T0, { current_price: 4_999_800, minimum_bid: 5_000_300 });
    await openLive(BUYER, "he");
    act(() => stream().fail(2));
    await settle();
    const box = notices();
    expect(box).toHaveTextContent("ההצעות הגיעו לתקרה של");
    expect(within(box).getByText(/5,000,000/)).toHaveAttribute("dir", "ltr");
    expect(box).toHaveTextContent("מתחברים מחדש.");
  });
});
