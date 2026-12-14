import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { BidOut, ListingDetailOut, UserOut } from "@/lib/api/types";
import { endingSoonListing, liveListing, liveListingBids, SELLER, soldListing } from "../../../test/fixtures.mjs";
import { SessionContext } from "@/components/session/SessionProvider";
import { TIME_ZONE } from "@/i18n/format";
import { MESSAGES } from "@/i18n/messages";
import { jsonResponse, renderInApp } from "../../../test/render";
import { PriceBar } from "./PriceBar";

const NOW = Date.parse("2026-12-04T10:00:00Z");
const BUYER: UserOut = { id: "u-buyer", display_name: "Avi Buyer", locale: "en" };
const SELLER_USER: UserOut = { ...SELLER, locale: "he" };

interface ApiState {
  listing: ListingDetailOut;
  bids: BidOut[];
  placeBid?: () => Response;
}

/** Answers the bar's calls from `state`, which a test can change between refreshes. */
function stubApi(state: ApiState) {
  return vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
    const url = String(input);
    if (url.endsWith("/bids") && init?.method === "POST") return state.placeBid!();
    // 056 Demo G: the viewer has no bid here, so bidding opens once this answer arrives.
    if (url.includes("/users/me/bids")) return jsonResponse(200, { items: [], total: 0 });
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

function renderBar(listing: ListingDetailOut = LISTING, user: UserOut | null = BUYER, locale: "en" | "he" = "en") {
  return renderInApp(<PriceBar initialListing={listing} initialBids={liveListingBids(NOW)} />, { user, locale });
}

/** CP-8: "Place bid" opens the bid form under the bar. */
function openBidForm() {
  fireEvent.click(screen.getByRole("button", { name: "Place bid" }));
}

function amountInput(): HTMLInputElement {
  return screen.getByLabelText("Your bid (NIS)");
}

/** The amount field where a buyer can see it. The form stays mounted while its panel is
 * closed, so a label query alone would also find it hidden. */
function shownAmountInput(): HTMLElement | null {
  return screen.queryByRole("spinbutton", { name: "Your bid (NIS)" });
}

/** The labels of the bar's figures, in the order they show. */
function statLabels(): string[] {
  return [...document.querySelectorAll("dt")].map((label) => label.textContent ?? "");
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

describe("the price bar (CP-7)", () => {
  it("AC-22: the high bid comes first, then time left and the number of bids, with the reserve pill", () => {
    stubApi({ listing: LISTING, bids: [] });
    renderBar();
    expect(statLabels()).toEqual(["High bid", "Time left", "Bids"]);
    expect(screen.getByTestId("current-price")).toHaveTextContent("₪72,500");
    expect(screen.getByTestId("bid-count")).toHaveTextContent("2");
    expect(screen.getByText("Reserve met")).toBeInTheDocument();
  });

  it("spec 046 AC-6 (RV-7): bid, time left and bid count each in a column, its label above, a rule between", () => {
    stubApi({ listing: LISTING, bids: [] });
    renderBar();
    const columns = [...document.querySelectorAll("dl > div")];
    expect(columns).toHaveLength(3);
    for (const column of columns) {
      expect(column.firstElementChild?.tagName).toBe("DT");
      expect(column).toHaveClass("border-s", "first:border-s-0");
    }
    expect(columns.map((column) => column.querySelector("dd")?.textContent)).toEqual([
      "₪72,500", "2d 3h", "2 Bid history",
    ]);
  });

  it("056 Demo G4: the high bid's box holds the widest bid the cap allows, unread and unseen", () => {
    stubApi({ listing: LISTING, bids: [] });
    renderBar(LISTING, BUYER, "he");
    const price = screen.getByTestId("current-price");
    // The reserve is CSS content from this attribute: the text and the accessible name stay the price.
    expect(price.dataset.widest).toContain("5,000,000");
    expect(price).toHaveClass("after:invisible", "after:content-[attr(data-widest)]");
    expect(price.textContent).not.toContain("5,000,000");
    expect(price).toHaveTextContent("72,500");
  });

  it("AC-22: with no bids, the first figure is the starting price; reserve not met", () => {
    stubApi({ listing: endingSoonListing(NOW), bids: [] });
    renderBar(endingSoonListing(NOW));
    expect(statLabels()[0]).toBe("Starting price");
    expect(screen.getByTestId("current-price")).toHaveTextContent("₪95,000");
    expect(screen.getByText("Reserve not met")).toBeInTheDocument();
  });

  it("AC-22: no reserve pill when the listing has no reserve", () => {
    const noReserve = { ...LISTING, has_reserve: false, reserve_met: undefined };
    stubApi({ listing: noReserve, bids: [] });
    renderBar(noReserve);
    expect(screen.queryByText(/^Reserve/)).toBeNull();
  });

  it("AC-22: in Hebrew the labels are Hebrew and the price reads left to right", () => {
    stubApi({ listing: LISTING, bids: [] });
    renderBar(LISTING, BUYER, "he");
    expect(statLabels()).toEqual(["ההצעה הגבוהה", "זמן שנותר", "הצעות"]);
    expect(within(screen.getByTestId("current-price")).getByText(/72,500/)).toHaveAttribute("dir", "ltr");
  });

  it("AC-22: a new bid from the live updates changes the amount and the count", async () => {
    const state: ApiState = { listing: LISTING, bids: liveListingBids(NOW) };
    stubApi(state);
    renderBar();
    state.listing = { ...LISTING, current_price: 74000, minimum_bid: 74500, bid_count: 3 };
    await act(() => vi.advanceTimersByTimeAsync(5_000));

    expect(screen.getByTestId("current-price")).toHaveTextContent("₪74,000");
    expect(screen.getByTestId("bid-count")).toHaveTextContent("3");
  });
});

describe("placing a bid (CP-8, B-6)", () => {
  it("AC-23: Place bid opens the form, pre-filled with the minimum bid, and the history", async () => {
    stubApi({ listing: LISTING, bids: [] });
    renderBar();
    await settle();
    // 056 Demo G: kept mounted while closed, so a typed amount survives; not shown.
    expect(screen.getByLabelText("Your bid (NIS)")).not.toBeVisible();
    openBidForm();
    expect(screen.getByRole("button", { name: "Place bid" })).toHaveAttribute("aria-expanded", "true");
    expect(amountInput()).toHaveValue(73000);
    expect(screen.getByRole("table")).toBeVisible();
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
    renderBar();
    await settle();
    openBidForm();

    fireEvent.click(screen.getByRole("button", { name: "Bid" }));
    fireEvent.click(screen.getByRole("button", { name: "Confirm" }));
    await settle();

    expect(screen.getByTestId("current-price")).toHaveTextContent("₪73,000");
    expect(screen.getByTestId("bid-count")).toHaveTextContent("3");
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
    renderBar();
    await settle();
    openBidForm();

    fireEvent.click(screen.getByRole("button", { name: "Bid" }));
    fireEvent.click(screen.getByRole("button", { name: "Confirm" }));
    await settle();

    expect(screen.getByRole("alert")).toHaveTextContent("The bid is below the minimum.");
    expect(amountInput()).toHaveValue(75000);
  });

  it("AC-11: re-fetches every 5 s while live and visible, not while hidden, never after closed", async () => {
    const state: ApiState = { listing: LISTING, bids: liveListingBids(NOW) };
    const fetchMock = stubApi(state);
    renderBar();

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
    expect(screen.queryByRole("button", { name: "Place bid" })).toBeNull();

    await act(() => vi.advanceTimersByTimeAsync(30_000));
    expect(listingCalls(fetchMock)).toBe(3);
  });

  it("AC-11: text typed in the bid input survives a refresh", async () => {
    const state: ApiState = { listing: LISTING, bids: [] };
    stubApi(state);
    renderBar();
    openBidForm();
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
    renderBar(endingSoonListing(NOW));
    expect(screen.getByTestId("time-left")).toHaveTextContent("00:30:00");

    await act(() => vi.advanceTimersByTimeAsync(1_000));
    expect(screen.getByTestId("time-left")).toHaveTextContent("00:29:59");
  });

  it("B-7.b: at zero shows closing until a fetch says closed", async () => {
    const listing = { ...endingSoonListing(NOW), ends_at: new Date(NOW + 2_000).toISOString() };
    stubApi({ listing, bids: [] });
    renderBar(listing);
    await act(() => vi.advanceTimersByTimeAsync(3_000));
    expect(screen.getByTestId("time-left")).toHaveTextContent("Closing");
  });

  it("AC-23: signed out, a sign-in link that comes back to this listing", () => {
    stubApi({ listing: LISTING, bids: [] });
    renderBar(LISTING, null);
    expect(screen.getByRole("link", { name: "Sign in to bid" })).toHaveAttribute(
      "href",
      `/en/sign-in?next=${encodeURIComponent(`/listings/${LISTING.id}`)}`,
    );
    expect(screen.queryByRole("button", { name: "Place bid" })).toBeNull();
    expect(screen.queryByRole("spinbutton")).not.toBeInTheDocument();
  });

  it("AC-13: the seller sees that it is their listing and no bid input", () => {
    stubApi({ listing: LISTING, bids: [] });
    renderBar(LISTING, SELLER_USER);
    expect(screen.getByText("This is your listing.")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Place bid" })).toBeNull();
  });

  it("B-6, U-6.a: the number of bids opens the history, signed out too, bidders by display name", () => {
    stubApi({ listing: LISTING, bids: [] });
    renderBar(LISTING, null);
    const count = screen.getByRole("button", { name: /Bid history/ });
    expect(screen.getByRole("table", { hidden: true })).not.toBeVisible();
    fireEvent.click(count);
    expect(count).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByRole("table")).toBeVisible();
    expect(screen.getByText("Avi Buyer")).toHaveAttribute("dir", "auto");
    expect(screen.getByText("יוסי")).toBeInTheDocument();
    expect(screen.queryByRole("spinbutton")).toBeNull();
  });
});

describe("closed auction outcome (CP-8, B-6.c)", () => {
  const closed = soldListing(NOW);

  it.each([
    [{ outcome: "sold" }, "Sold for ₪74,000 to Avi Buyer."],
    [{ outcome: "reserve_not_met", final_price: null, winner: null }, "Not sold: the reserve was not met."],
    [{ outcome: "no_bids", final_price: null, winner: null }, "Not sold: there were no bids."],
  ] as const)("AC-23: %o shows its sentence in the bar and no button", (change, sentence) => {
    stubApi({ listing: closed, bids: [] });
    renderBar({ ...closed, ...change });
    expect(screen.getByText((_, element) => element?.tagName === "P" && element.textContent === sentence)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Place bid" })).toBeNull();
    expect(screen.queryByRole("spinbutton")).not.toBeInTheDocument();
    expect(screen.queryByTestId("time-left")).toBeNull();
  });
});

describe("056 Demo B: a bid kept through sign-in (AUTH-2, B3)", () => {
  const CAR = `/listings/${LISTING.id}`;
  const KEPT = { handle: "h".repeat(43), action: "bid", destination: CAR, locale: "en", expiresAt: "2026-12-04T10:10:00Z" };
  const RETURNED = { action: "bid", locale: "en", destination: CAR, listing_id: LISTING.id, amount: LISTING.minimum_bid, text: null };

  /** The redemption answers the kept bid; the listing answers from `listingAnswers` in turn. */
  function stubReturn(...listingAnswers: (() => Response | Promise<Response>)[]) {
    const calls: string[] = [];
    const fetchMock = vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      const url = String(input);
      if (url.endsWith("/return-intents/redeem")) {
        calls.push("redeem");
        return jsonResponse(200, RETURNED);
      }
      if (url.endsWith("/bids") && init?.method === "POST") {
        calls.push("bid");
        return jsonResponse(201, {});
      }
      // 056 Demo G: the signed-in buyer's own standing, read apart from the car.
      if (url.includes("/users/me/bids")) return jsonResponse(200, { items: [], total: 0 });
      if (url.endsWith("/bids")) return jsonResponse(200, { items: [], total: 0 });
      calls.push("listing");
      return (listingAnswers.length > 1 ? listingAnswers.shift()! : listingAnswers[0])();
    });
    return { calls, fetchMock };
  }

  beforeEach(() => {
    sessionStorage.setItem("turbobid.return", JSON.stringify(KEPT));
  });

  afterEach(() => {
    sessionStorage.clear();
    vi.restoreAllMocks();
  });

  it("checks the car before review, even from an old copy, and keeps the amount below a new minimum", async () => {
    const raised = { ...LISTING, current_price: LISTING.minimum_bid + 500, minimum_bid: LISTING.minimum_bid + 1000 };
    const { calls } = stubReturn(() => jsonResponse(200, raised));
    renderBar(LISTING);
    await settle();
    await settle();
    expect(calls.slice(0, 2)).toEqual(["redeem", "listing"]);
    expect(amountInput()).toHaveValue(LISTING.minimum_bid);
    expect(screen.getByTestId("returned-bid")).toHaveTextContent(
      `The minimum bid is now ₪${raised.minimum_bid.toLocaleString("en")}. You chose ₪${LISTING.minimum_bid.toLocaleString("en")} before signing in.`,
    );
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(calls).not.toContain("bid");
  });

  it("opens review with the plain sentence when the minimum has not moved", async () => {
    stubReturn(() => jsonResponse(200, LISTING));
    renderBar(LISTING);
    await settle();
    await settle();
    expect(screen.getByTestId("returned-bid")).toHaveTextContent("Your bid is back for you to check. Nothing has been sent.");
  });

  it("shows that the sale closed during sign-in, with no bid form", async () => {
    stubReturn(() => jsonResponse(200, { ...soldListing(NOW), id: LISTING.id }));
    renderBar(LISTING);
    await settle();
    await settle();
    expect(screen.getByTestId("bid-return-notice")).toHaveTextContent("This auction closed while you were signing in. Nothing was sent.");
    expect(shownAmountInput()).toBeNull();
  });

  it("says the car is gone when it no longer exists", async () => {
    stubReturn(() => jsonResponse(404, { status: 404, code: "listing_not_found" }));
    renderBar(LISTING);
    await settle();
    await settle();
    expect(screen.getByTestId("bid-return-notice")).toHaveTextContent("This car is no longer available. Nothing was sent.");
    expect(shownAmountInput()).toBeNull();
  });

  it("offers to check again when the car cannot be checked, then opens review", async () => {
    const { calls } = stubReturn(
      () => jsonResponse(503, { status: 503, code: "service_unavailable" }),
      () => jsonResponse(200, LISTING),
    );
    renderBar(LISTING);
    await settle();
    await settle();
    expect(screen.getByTestId("bid-return-notice")).toHaveTextContent("We couldn't check this car's latest bid. Nothing was sent.");
    expect(shownAmountInput()).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Check again" }));
    await settle();
    await settle();
    expect(amountInput()).toHaveValue(LISTING.minimum_bid);
    expect(screen.queryByTestId("bid-return-notice")).toBeNull();
    expect(calls).not.toContain("bid");
  });

  it("treats a car past its deadline by the server's clock as closed, before the close arrives", async () => {
    const pastDeadline = { ...LISTING, ends_at: new Date(NOW - 1_000).toISOString(), server_time: new Date(NOW).toISOString() };
    const { calls } = stubReturn(() => jsonResponse(200, pastDeadline));
    renderBar(LISTING);
    await settle();
    await settle();
    expect(screen.getByTestId("bid-return-notice")).toHaveTextContent("This auction closed while you were signing in. Nothing was sent.");
    expect(screen.queryByTestId("returned-bid")).toBeNull();
    expect(calls).not.toContain("bid");
  });

  it("a refused check is a failed check, not a missing car, and sends nothing", async () => {
    const { calls } = stubReturn(() => jsonResponse(403, { status: 403, code: "forbidden" }));
    renderBar(LISTING);
    await settle();
    await settle();
    expect(screen.getByTestId("bid-return-notice")).toHaveTextContent("We couldn't check this car's latest bid. Nothing was sent.");
    expect(screen.getByRole("button", { name: "Check again" })).toBeInTheDocument();
    expect(calls).not.toContain("bid");
  });

  it("in Hebrew, shows the new minimum beside the amount chosen, and Confirm still waits for the buyer", async () => {
    const raised = { ...LISTING, current_price: LISTING.minimum_bid + 500, minimum_bid: LISTING.minimum_bid + 1000 };
    const { calls } = stubReturn(() => jsonResponse(200, raised));
    renderBar(LISTING, BUYER, "he");
    await settle();
    await settle();
    const notice = screen.getByTestId("returned-bid");
    // Hebrew puts the shekel sign after the figure, each price isolated left to right.
    const minimum = raised.minimum_bid.toLocaleString("en");
    const chosen = LISTING.minimum_bid.toLocaleString("en");
    expect(notice).toHaveTextContent(new RegExp(`ההצעה המינימלית עכשיו \\W*${minimum} \\W*₪`));
    expect(notice).toHaveTextContent(new RegExp(`לפני הכניסה בחרת \\W*${chosen} \\W*₪`));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(calls).not.toContain("bid");
  });

  it("brings nothing back to the seller of the car", async () => {
    stubReturn(() => jsonResponse(200, LISTING));
    renderBar(LISTING, SELLER_USER);
    await settle();
    await settle();
    expect(shownAmountInput()).toBeNull();
    expect(screen.queryByTestId("bid-return-notice")).toBeNull();
    expect(screen.getByText("This is your listing.")).toBeInTheDocument();
  });

  it("says a kept bid past its ten minutes could not come back, without asking the server", async () => {
    vi.setSystemTime(Date.parse(KEPT.expiresAt) + 1);
    const { calls } = stubReturn(() => jsonResponse(200, LISTING));
    renderBar(LISTING);
    await settle();
    expect(screen.getByTestId("bid-return-notice")).toHaveTextContent("Your earlier action couldn't be brought back. Nothing was sent.");
    expect(calls).not.toContain("redeem");
  });

  describe("a stale copy of the car takes no bid until a fresh check finds it open", () => {
    const TEXT = {
      en: {
        placeBid: "Place bid",
        history: "Bid history",
        missing: "This car is no longer available. Nothing was sent.",
        closed: "This auction closed while you were signing in. Nothing was sent.",
        checkFailed: "We couldn't check this car's latest bid. Nothing was sent.",
        checkAgain: "Check again",
        returned: "Your bid is back for you to check. Nothing has been sent.",
      },
      he: {
        placeBid: "הגשת הצעה",
        history: "היסטוריית הצעות",
        missing: "הרכב הזה כבר לא זמין. שום דבר לא נשלח.",
        closed: "המכרז נסגר בזמן הכניסה. שום דבר לא נשלח.",
        checkFailed: "לא הצלחנו לבדוק את ההצעה האחרונה על הרכב. שום דבר לא נשלח.",
        checkAgain: "בדיקה חוזרת",
        returned: "ההצעה שלך חזרה לבדיקה. שום דבר לא נשלח.",
      },
    } as const;

    /** The bar's Place bid, not the form's submit (the same words in Hebrew). */
    function placeBidButton(locale: "en" | "he" = "en"): HTMLElement {
      const buttons = screen.getAllByRole("button", { name: TEXT[locale].placeBid });
      return buttons.find((button) => button.getAttribute("aria-controls") === "bid-panel")!;
    }

    for (const locale of ["en", "he"] as const) {
      const text = TEXT[locale];

      it(`${locale}: a car the check found gone keeps Place bid off, its notice up through the history toggle`, async () => {
        const { calls } = stubReturn(() => jsonResponse(404, { status: 404, code: "listing_not_found" }));
        renderBar(LISTING, { ...BUYER, locale }, locale);
        await settle();
        await settle();
        const notice = screen.getByTestId("bid-return-notice");
        expect(notice).toHaveTextContent(text.missing);
        expect(placeBidButton(locale)).toBeDisabled();
        expect(placeBidButton(locale)).toHaveAccessibleDescription(text.missing);
        fireEvent.click(placeBidButton(locale));
        expect(shownAmountInput()).toBeNull();
        const historyToggle = screen.getByRole("button", { name: new RegExp(text.history) });
        fireEvent.click(historyToggle);
        fireEvent.click(historyToggle);
        expect(screen.getByTestId("bid-return-notice")).toHaveTextContent(text.missing);
        expect(screen.queryByRole("button", { name: text.checkAgain })).toBeNull();
        expect(calls).not.toContain("bid");
      });

      it(`${locale}: a failed check keeps Place bid off until Check again finds the car open, amount kept`, async () => {
        const kept = LISTING.minimum_bid + 2_000;
        sessionStorage.setItem("turbobid.return", JSON.stringify({ ...KEPT, locale }));
        const { calls } = stubReturnOf(kept, locale)(
          () => jsonResponse(503, { status: 503, code: "service_unavailable" }),
          () => jsonResponse(503, { status: 503, code: "service_unavailable" }),
          () => jsonResponse(200, LISTING),
        );
        renderBar(LISTING, { ...BUYER, locale }, locale);
        await settle();
        await settle();
        expect(screen.getByTestId("bid-return-notice")).toHaveTextContent(text.checkFailed);
        expect(placeBidButton(locale)).toBeDisabled();
        expect(shownAmountInput()).toBeNull();
        // Failing again leaves focus on Check again, for a keyboard user to try once more.
        const checkAgain = screen.getByRole("button", { name: text.checkAgain });
        checkAgain.focus();
        fireEvent.click(checkAgain);
        expect(placeBidButton(locale)).toBeDisabled();
        await settle();
        await settle();
        expect(screen.getByRole("button", { name: text.checkAgain })).toHaveFocus();
        expect(placeBidButton(locale)).toBeDisabled();
        fireEvent.click(screen.getByRole("button", { name: text.checkAgain }));
        await settle();
        await settle();
        expect(screen.queryByTestId("bid-return-notice")).toBeNull();
        expect(placeBidButton(locale)).toBeEnabled();
        expect(screen.getByTestId("returned-bid")).toHaveTextContent(text.returned);
        expect(screen.getByRole("spinbutton")).toHaveValue(kept);
        // Sending still takes the buyer's own Confirm in the dialog.
        fireEvent.submit(screen.getByRole("spinbutton").closest("form")!);
        expect(screen.getByRole("dialog")).toBeInTheDocument();
        expect(calls).not.toContain("bid");
      });
    }

    /** As `stubReturn`, with the kept bid at `amount` in `locale`. */
    function stubReturnOf(amount: number, locale: "en" | "he") {
      return (...listingAnswers: (() => Response)[]) => {
        const calls: string[] = [];
        vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
          const url = String(input);
          if (url.endsWith("/return-intents/redeem")) {
            calls.push("redeem");
            return jsonResponse(200, { ...RETURNED, locale, amount });
          }
          if (url.endsWith("/bids") && init?.method === "POST") {
            calls.push("bid");
            return jsonResponse(201, {});
          }
          if (url.includes("/users/me/bids")) return jsonResponse(200, { items: [], total: 0 });
          if (url.endsWith("/bids")) return jsonResponse(200, { items: [], total: 0 });
          calls.push("listing");
          return (listingAnswers.length > 1 ? listingAnswers.shift()! : listingAnswers[0])();
        });
        return { calls };
      };
    }

    it("keeps Place bid off while the check is still running", async () => {
      let answer: (response: Response) => void = () => {};
      const { calls } = stubReturn(() => new Promise<Response>((resolve) => (answer = resolve)));
      renderBar(LISTING);
      await settle();
      expect(calls).toEqual(["redeem", "listing"]);
      expect(placeBidButton()).toBeDisabled();
      fireEvent.click(placeBidButton());
      expect(shownAmountInput()).toBeNull();
      answer(jsonResponse(200, LISTING));
      await settle();
      await settle();
      expect(placeBidButton()).toBeEnabled();
      expect(amountInput()).toHaveValue(LISTING.minimum_bid);
      expect(calls).not.toContain("bid");
    });

    it("keeps Place bid off at once for a car past its deadline, before the close arrives", async () => {
      const pastDeadline = { ...LISTING, ends_at: new Date(NOW - 1_000).toISOString(), server_time: new Date(NOW).toISOString() };
      stubReturn(() => jsonResponse(200, pastDeadline));
      renderBar(LISTING);
      await settle();
      await settle();
      expect(screen.getByTestId("bid-return-notice")).toHaveTextContent(TEXT.en.closed);
      expect(placeBidButton()).toBeDisabled();
    });

    it("lets the next account bid as normal: the gone notice leaves with the account that saw it", async () => {
      stubReturn(() => jsonResponse(404, { status: 404, code: "listing_not_found" }));
      const OTHER_BUYER: UserOut = { id: "u-other", display_name: "Dana Buyer", locale: "en" };
      const bar = (user: UserOut) => (
        <NextIntlClientProvider locale="en" messages={MESSAGES.en} timeZone={TIME_ZONE}>
          <SessionContext.Provider value={{ user, setUser: () => {} }}>
            <PriceBar initialListing={LISTING} initialBids={liveListingBids(NOW)} />
          </SessionContext.Provider>
        </NextIntlClientProvider>
      );
      const { rerender } = render(bar(BUYER));
      await settle();
      await settle();
      expect(placeBidButton()).toBeDisabled();
      rerender(bar(OTHER_BUYER));
      await settle();
      expect(screen.queryByTestId("bid-return-notice")).toBeNull();
      expect(placeBidButton()).toBeEnabled();
    });
  });
});
