import { act, fireEvent, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { BidOut, ListingDetailOut, UserOut } from "@/lib/api/types";
import { endingSoonListing, liveListing, liveListingBids, SELLER, soldListing } from "../../../test/fixtures.mjs";
import { jsonResponse, renderInApp } from "../../../test/render";
import { AuctionPanel } from "./AuctionPanel";

const NOW = Date.parse("2026-12-04T10:00:00Z");
const BUYER: UserOut = { id: "u-buyer", display_name: "Avi Buyer", locale: "en" };
const SELLER_USER: UserOut = { ...SELLER, locale: "he" };

interface ApiState {
  listing: ListingDetailOut;
  bids: BidOut[];
  placeBid?: () => Response;
}

/** Answers the panel's calls from `state`, which a test can change between refreshes. */
function stubApi(state: ApiState) {
  return vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
    const url = String(input);
    if (url.endsWith("/bids") && init?.method === "POST") return state.placeBid!();
    if (url.endsWith("/bids")) return jsonResponse(200, { items: state.bids, total: state.bids.length });
    return jsonResponse(200, state.listing);
  });
}

function listingCalls(fetchMock: ReturnType<typeof stubApi>): number {
  return fetchMock.mock.calls.filter(([url]) => String(url).endsWith(LISTING.id)).length;
}

function setVisibility(state: DocumentVisibilityState) {
  Object.defineProperty(document, "visibilityState", { configurable: true, get: () => state });
  document.dispatchEvent(new Event("visibilitychange"));
}

const LISTING = liveListing(NOW);

function renderPanel(listing: ListingDetailOut = LISTING, user: UserOut | null = BUYER) {
  return renderInApp(<AuctionPanel initialListing={listing} initialBids={liveListingBids(NOW)} />, { user });
}

function amountInput(): HTMLInputElement {
  return screen.getByLabelText("Your bid (NIS)");
}

beforeEach(() => {
  vi.useFakeTimers({ shouldAdvanceTime: false });
  vi.setSystemTime(NOW);
  setVisibility("visible");
});

afterEach(() => {
  vi.useRealTimers();
});

/** Lets the stubbed API answer and React render, with the clock held still. */
const settle = () => act(() => vi.advanceTimersByTimeAsync(0));

describe("auction panel (B-6, B-7)", () => {
  it("AC-10: pre-fills the bid input with the minimum bid", () => {
    stubApi({ listing: LISTING, bids: [] });
    renderPanel();
    expect(amountInput()).toHaveValue(73000);
    expect(screen.getByTestId("current-price")).toHaveTextContent("₪72,500");
    expect(screen.getByText("Reserve met")).toBeInTheDocument();
  });

  it("AC-10: a successful bid updates the price and the history without a reload", async () => {
    const newBid = { id: "b-new", amount: 73000, created_at: new Date(NOW).toISOString(), bidder: { display_name: "Avi Buyer" } };
    const state: ApiState = {
      listing: LISTING,
      bids: liveListingBids(NOW),
      placeBid: () => {
        state.listing = { ...LISTING, current_price: 73000, minimum_bid: 73500, bid_count: 3 };
        state.bids = [newBid, ...liveListingBids(NOW)];
        return jsonResponse(201, { id: "b-new", amount: 73000, current_price: 73000, minimum_bid: 73500, bid_count: 3 });
      },
    };
    stubApi(state);
    renderPanel();

    fireEvent.click(screen.getByRole("button", { name: "Place bid" }));
    await settle();

    expect(screen.getByTestId("current-price")).toHaveTextContent("₪73,000");
    expect(screen.getByTestId("bid-count")).toHaveTextContent("3 bids");
    expect(screen.getByRole("status")).toHaveTextContent("Your bid of ₪73,000 is the highest.");
    expect(amountInput()).toHaveValue(73500);
    expect(screen.getAllByRole("row")).toHaveLength(4);
  });

  it("AC-10: a rejection shows its sentence and takes the new minimum bid", async () => {
    stubApi({
      listing: LISTING,
      bids: [],
      placeBid: () =>
        jsonResponse(409, { status: 409, code: "bid_too_low", request_id: "r-1", minimum_bid: 75000 }),
    });
    renderPanel();

    fireEvent.click(screen.getByRole("button", { name: "Place bid" }));
    await settle();

    expect(screen.getByRole("alert")).toHaveTextContent("The bid is below the minimum.");
    expect(amountInput()).toHaveValue(75000);
  });

  it("AC-11: re-fetches every 5 s while live and visible, not while hidden, never after closed", async () => {
    const state: ApiState = { listing: LISTING, bids: liveListingBids(NOW) };
    const fetchMock = stubApi(state);
    renderPanel();

    await act(() => vi.advanceTimersByTimeAsync(5_000));
    expect(listingCalls(fetchMock)).toBe(1);
    await act(() => vi.advanceTimersByTimeAsync(5_000));
    expect(listingCalls(fetchMock)).toBe(2);

    act(() => setVisibility("hidden"));
    await act(() => vi.advanceTimersByTimeAsync(20_000));
    expect(listingCalls(fetchMock)).toBe(2);

    // Coming back refreshes at once, and that answer says the auction closed.
    state.listing = { ...soldListing(NOW), id: LISTING.id };
    await act(async () => setVisibility("visible"));
    expect(listingCalls(fetchMock)).toBe(3);
    expect(screen.getByText(/Sold for/)).toBeInTheDocument();

    await act(() => vi.advanceTimersByTimeAsync(30_000));
    expect(listingCalls(fetchMock)).toBe(3);
  });

  it("AC-11: text typed in the bid input survives a refresh", async () => {
    const state: ApiState = { listing: LISTING, bids: [] };
    stubApi(state);
    renderPanel();
    const input = amountInput();
    fireEvent.change(input, { target: { value: "80000" } });

    state.listing = { ...LISTING, current_price: 74000, minimum_bid: 74500, bid_count: 3 };
    await act(() => vi.advanceTimersByTimeAsync(5_000));

    expect(screen.getByTestId("current-price")).toHaveTextContent("₪74,000");
    expect(input).toHaveValue(80000);
  });

  it("AC-12: with the device clock an hour wrong, the time left is still right", async () => {
    stubApi({ listing: endingSoonListing(NOW), bids: [] });
    vi.setSystemTime(NOW + 60 * 60 * 1000);
    renderPanel(endingSoonListing(NOW));
    expect(screen.getByTestId("time-left")).toHaveTextContent("00:30:00");

    await act(() => vi.advanceTimersByTimeAsync(1_000));
    expect(screen.getByTestId("time-left")).toHaveTextContent("00:29:59");
  });

  it("B-7.b: at zero shows closing until a fetch says closed", async () => {
    const listing = { ...endingSoonListing(NOW), ends_at: new Date(NOW + 2_000).toISOString() };
    stubApi({ listing, bids: [] });
    renderPanel(listing);
    await act(() => vi.advanceTimersByTimeAsync(3_000));
    expect(screen.getByTestId("time-left")).toHaveTextContent("Closing");
  });

  it("AC-13: signed out, a sign-in link that comes back to this listing", () => {
    stubApi({ listing: LISTING, bids: [] });
    renderPanel(LISTING, null);
    expect(screen.getByRole("link", { name: "Sign in to bid" })).toHaveAttribute(
      "href",
      `/en/sign-in?next=${encodeURIComponent(`/listings/${LISTING.id}`)}`,
    );
    expect(screen.queryByRole("spinbutton")).not.toBeInTheDocument();
  });

  it("AC-13: the seller sees that it is their listing and no bid input", () => {
    stubApi({ listing: LISTING, bids: [] });
    renderPanel(LISTING, SELLER_USER);
    expect(screen.getByText("This is your listing.")).toBeInTheDocument();
    expect(screen.queryByRole("spinbutton")).not.toBeInTheDocument();
  });

  it("U-6.a: the history shows bidders by display name", () => {
    stubApi({ listing: LISTING, bids: [] });
    renderPanel();
    expect(screen.getByText("Avi Buyer")).toHaveAttribute("dir", "auto");
    expect(screen.getByText("יוסי")).toBeInTheDocument();
  });
});

describe("closed auction outcome (B-6.c)", () => {
  const closed = soldListing(NOW);

  it.each([
    [{ outcome: "sold" }, "Sold for ₪74,000 to Avi Buyer."],
    [{ outcome: "reserve_not_met", final_price: null, winner: null }, "Not sold: the reserve was not met."],
    [{ outcome: "no_bids", final_price: null, winner: null }, "Not sold: there were no bids."],
  ] as const)("AC-14: %o renders its sentence", (change, sentence) => {
    stubApi({ listing: closed, bids: [] });
    renderPanel({ ...closed, ...change });
    expect(screen.getByText((_, element) => element?.tagName === "P" && element.textContent === sentence)).toBeInTheDocument();
    expect(screen.queryByRole("spinbutton")).not.toBeInTheDocument();
  });
});
