import { act, fireEvent, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ListingDetailOut } from "@/lib/api/types";
import { forgetReturn } from "@/lib/return-intent";
import { liveListing, liveListingBids } from "../../../test/fixtures.mjs";
import { jsonResponse, renderInApp } from "../../../test/render";
import { PriceBar } from "./PriceBar";

// 056 Demo G B3: a visitor keeps their own amount through sign-in instead of the minimum.
// Nothing here reads an account or places a bid; after sign-in the bar's existing check and
// the bid form's explicit Confirm take over (PriceBar.test.tsx, "a bid kept through sign-in").

const push = vi.hoisted(() => vi.fn());
vi.mock("@/i18n/navigation", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/i18n/navigation")>()),
  useRouter: () => ({ replace: vi.fn(), push, refresh: vi.fn(), prefetch: vi.fn() }),
}));

const NOW = Date.parse("2026-12-04T10:00:00Z");
const LISTING = liveListing(NOW);
const KEPT = { handle: "h".repeat(43), expires_at: "2999-01-01T00:00:00Z" };
const SIGN_IN = { pathname: "/sign-in", query: { next: `/listings/${LISTING.id}` } };

interface GuestApi {
  listing: ListingDetailOut;
  /** The amounts kept for after sign-in, in order. */
  keptAmounts: number[];
  /** Every request a visitor must never make: bids and anything about an account. */
  privateCalls: string[];
}

function stubGuestApi(listing: ListingDetailOut = LISTING): GuestApi {
  const api: GuestApi = { listing, keptAmounts: [], privateCalls: [] };
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
    const url = String(input);
    if (url.endsWith("/sessions/return-intents")) {
      api.keptAmounts.push(JSON.parse(String(init?.body)).amount);
      return jsonResponse(201, KEPT);
    }
    if ((url.endsWith("/bids") && init?.method === "POST") || url.includes("/users/me")) api.privateCalls.push(url);
    if (url.endsWith("/bids")) return jsonResponse(200, { items: [], total: 0 });
    return jsonResponse(200, api.listing);
  });
  return api;
}

function renderGuestBar(listing: ListingDetailOut = LISTING, locale: "en" | "he" = "en") {
  return renderInApp(<PriceBar initialListing={listing} initialBids={liveListingBids(NOW)} />, { user: null, locale });
}

function chooseAmountButton(): HTMLElement {
  return screen.getByRole("button", { name: "Choose amount" });
}

function amountField(): HTMLInputElement {
  return screen.getByRole("spinbutton", { name: "Your bid (NIS)" });
}

/** The field's own way on to sign-in, apart from the bar's quick Sign in to bid. */
function amountSignInLink(): HTMLElement {
  return within(screen.getByTestId("guest-bid-amount")).getByRole("link");
}

/** The bar's quick Sign in to bid, which keeps the minimum. */
function quickSignInLink(): HTMLElement {
  return screen.getAllByRole("link", { name: "Sign in to bid" }).find((link) => !link.closest("form"))!;
}

function typeAmount(value: string) {
  fireEvent.change(amountField(), { target: { value } });
}

const settle = () => act(() => vi.advanceTimersByTimeAsync(0));

beforeEach(() => {
  vi.useFakeTimers({ shouldAdvanceTime: false });
  vi.setSystemTime(NOW);
  push.mockReset();
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
  forgetReturn();
});

describe("056 Demo G B3: a visitor's own amount through sign-in", () => {
  it("keeps the quick path: Sign in to bid still keeps the minimum shown", async () => {
    const api = stubGuestApi();
    renderGuestBar();
    fireEvent.click(quickSignInLink());
    await settle();
    expect(api.keptAmounts).toEqual([LISTING.minimum_bid]);
    expect(push).toHaveBeenCalledWith(SIGN_IN);
    expect(api.privateCalls).toEqual([]);
  });

  it("opens a labelled field at the minimum, focused, and keeps the amount typed instead", async () => {
    const api = stubGuestApi();
    renderGuestBar();
    const toggle = chooseAmountButton();
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    expect(toggle).toHaveAttribute("aria-controls", "bid-panel");
    fireEvent.click(toggle);
    expect(toggle).toHaveAttribute("aria-expanded", "true");
    expect(amountField()).toHaveValue(LISTING.minimum_bid);
    expect(amountField()).toHaveFocus();
    expect(amountField()).toHaveAccessibleDescription(/Minimum ₪73,000.*Nothing is sent before then/);

    typeAmount("80000");
    fireEvent.click(screen.getByRole("link", { name: "Sign in to bid ₪80,000" }));
    await settle();
    expect(api.keptAmounts).toEqual([80000]);
    expect(push).toHaveBeenCalledWith(SIGN_IN);
    expect(api.privateCalls).toEqual([]);
  });

  it("Enter in the field goes on with a valid amount", async () => {
    const api = stubGuestApi();
    renderGuestBar();
    fireEvent.click(chooseAmountButton());
    typeAmount("75500");
    fireEvent.submit(amountField());
    await settle();
    expect(api.keptAmounts).toEqual([75500]);
    expect(push).toHaveBeenCalledWith(SIGN_IN);
  });

  it.each([
    ["empty", "", "The minimum bid is ₪73,000."],
    ["below the minimum", "72999", "The minimum bid is ₪73,000."],
    ["a fraction", "73000.5", "The minimum bid is ₪73,000."],
    ["negative", "-73000", "The minimum bid is ₪73,000."],
    ["above the cap", "5000001", "The maximum bid is ₪5,000,000."],
  ])("an amount %s keeps nothing and opens no sign-in, by click or Enter", async (_, value, sentence) => {
    const api = stubGuestApi();
    renderGuestBar();
    fireEvent.click(chooseAmountButton());
    typeAmount(value);
    expect(screen.queryByRole("alert")).toBeNull(); // nothing said while the visitor is still typing
    expect(amountSignInLink()).toHaveAccessibleName("Sign in to bid");
    fireEvent.click(amountSignInLink());
    await settle();
    expect(screen.getByRole("alert")).toHaveTextContent(sentence);
    expect(amountField()).toHaveFocus();
    expect(amountField()).toHaveAttribute("aria-invalid", "true");
    fireEvent.submit(amountField());
    await settle();
    expect(api.keptAmounts).toEqual([]);
    expect(push).not.toHaveBeenCalled();
    expect(amountField()).toHaveValue(value === "" ? null : Number(value));
  });

  it("a minimum that rises past a typed amount says so and never raises it; an untouched field follows", async () => {
    const api = stubGuestApi();
    renderGuestBar();
    fireEvent.click(chooseAmountButton());
    typeAmount("73200");
    api.listing = { ...LISTING, current_price: 73000, minimum_bid: 73500, bid_count: LISTING.bid_count + 1 };
    await act(() => vi.advanceTimersByTimeAsync(5_000));

    expect(amountField()).toHaveValue(73200);
    expect(screen.getByRole("alert")).toHaveTextContent("The minimum bid is ₪73,500.");
    fireEvent.click(amountSignInLink());
    await settle();
    expect(api.keptAmounts).toEqual([]);

    // The quick path keeps the new minimum.
    fireEvent.click(quickSignInLink());
    await settle();
    expect(api.keptAmounts).toEqual([73500]);

    // Cancel forgets the typed amount; opened again, the field shows the latest minimum.
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    fireEvent.click(chooseAmountButton());
    expect(amountField()).toHaveValue(73500);
  });

  it("Cancel closes the field, forgets the amount and returns focus to Choose amount", () => {
    stubGuestApi();
    renderGuestBar();
    fireEvent.click(chooseAmountButton());
    typeAmount("90000");
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(screen.queryByRole("spinbutton")).toBeNull();
    expect(chooseAmountButton()).toHaveAttribute("aria-expanded", "false");
    expect(chooseAmountButton()).toHaveFocus();
    fireEvent.click(chooseAmountButton());
    expect(amountField()).toHaveValue(LISTING.minimum_bid);
  });

  it("in Hebrew, the field, its sentences and the way on are Hebrew, the amount left to right", () => {
    stubGuestApi();
    renderGuestBar(LISTING, "he");
    fireEvent.click(screen.getByRole("button", { name: "בחירת סכום" }));
    const field = screen.getByRole("spinbutton", { name: "ההצעה שלך (ש״ח)" });
    expect(field).toHaveAttribute("dir", "ltr");
    fireEvent.change(field, { target: { value: "80000" } });
    const link = amountSignInLink();
    expect(link).toHaveAccessibleName(/^כניסה כדי להציע/);
    expect(link.querySelector('[dir="ltr"]')).toHaveTextContent(/80,000/);
    expect(screen.getByRole("button", { name: "ביטול" })).toBeInTheDocument();
  });

  it.each([
    ["capped", { ...LISTING, current_price: 5_000_000, minimum_bid: 5_000_500 }],
    ["closing", { ...LISTING, ends_at: LISTING.server_time }],
  ])("offers no amount when %s: no valid bid could follow the sign-in", (_, listing) => {
    stubGuestApi(listing);
    renderGuestBar(listing);
    expect(screen.queryByRole("button", { name: "Choose amount" })).toBeNull();
    expect(screen.queryByRole("link", { name: "Sign in to bid" })).toBeNull();
  });
});
