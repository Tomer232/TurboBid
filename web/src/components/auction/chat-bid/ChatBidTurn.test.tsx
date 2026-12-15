import { act, cleanup, fireEvent, screen, waitFor } from "@testing-library/react";
import { useEffect, useLayoutEffect, useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SessionContext } from "@/components/session/SessionProvider";
import { getListing, getMyBids, keepReturnIntent, placeBid, redeemReturnIntent } from "@/lib/api/listing-browser";
import { ApiError, UNREACHABLE } from "@/lib/api/request";
import type { Locale } from "@/i18n/routing";
import type { BidPlacedOut, ListingDetailOut, Problem, UserOut } from "@/lib/api/types";
import type { FeedListener } from "@/lib/live/feed";
import { bidEvent, closedEvent, listingAt } from "@/lib/live/testkit";
import type { RoutingDecision } from "@/lib/references/route-turn";
import { forgetReturn } from "@/lib/return-intent";
import { renderInApp } from "../../../../test/render";
import { ChatBidTurn } from "./ChatBidTurn";
import { BID_ANSWER_TIMEOUT_MS, useChatBid, type ChatBidControls } from "./useChatBid";

vi.mock("@/lib/api/listing-browser", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api/listing-browser")>()),
  getListing: vi.fn(),
  placeBid: vi.fn(),
  getMyBids: vi.fn(),
  keepReturnIntent: vi.fn(),
  redeemReturnIntent: vi.fn(),
}));

const push = vi.hoisted(() => vi.fn());
vi.mock("@/i18n/navigation", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/i18n/navigation")>()),
  useRouter: () => ({ replace: vi.fn(), push, refresh: vi.fn(), prefetch: vi.fn() }),
}));

const feed = vi.hoisted(() => ({ listeners: new Map<string, FeedListener>() }));
vi.mock("@/lib/live/feed", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/live/feed")>();
  return {
    ...actual,
    liveFeed: () => ({
      subscribe: (topic: string, listener: FeedListener) => {
        feed.listeners.set(topic, listener);
        return () => feed.listeners.delete(topic);
      },
    }),
  };
});

/** 065J J1, J2: the conversation's bid, from 065H's decision to the server's answer, against
 * a mocked listing-service. Only the buyer's click on Confirm may post. */

const MITSUBISHI = "00000000-0000-4000-8000-000000000002";
const T0 = "2026-12-16T09:30:00+00:00";
const BUYER: UserOut = { id: "buyer-1", display_name: "Dana", locale: "he" };

function mitsubishi(overrides: Partial<ListingDetailOut> = {}): ListingDetailOut {
  return listingAt(3, T0, {
    id: MITSUBISHI,
    title: { he: "מיצובישי אאוטלנדר", en: "Mitsubishi Outlander" },
    title_source: { he: "manual", en: "manual" },
    car: { make_he: "מיצובישי", model_he: "אאוטלנדר", commercial_name: "OUTLANDER", year: 2018, fuel: null } as ListingDetailOut["car"],
    photos: [{ id: "photo-1", url: "/api/listing/listings/photo-1.jpg" }],
    starting_price: 80_000,
    current_price: 85_000,
    minimum_bid: 85_500,
    ...overrides,
  });
}

function bidDecision(words: string): RoutingDecision {
  return { route: "bid", listingIds: [MITSUBISHI], words, clarification: null, turnId: "t1", explorationId: 0 };
}

function placed(amount: number): BidPlacedOut {
  return { id: "bid-4", amount, current_price: amount, minimum_bid: amount + 500, bid_count: 4 };
}

const harness: { bid: ChatBidControls | null; signIn: ((user: UserOut | null) => void) | null } = { bid: null, signIn: null };

function Conversation({ user: initialUser, returnListingId = null }: { user: UserOut | null; returnListingId?: string | null }) {
  const [user, setUser] = useState(initialUser);
  useEffect(() => {
    harness.signIn = setUser;
  }, []);
  return (
    <SessionContext.Provider value={{ user, unavailable: false, setUser }}>
      <BidTurn returnListingId={returnListingId} />
    </SessionContext.Provider>
  );
}

function BidTurn({ returnListingId }: { returnListingId: string | null }) {
  const bid = useChatBid({ returnListingId });
  useEffect(() => {
    harness.bid = bid;
  });
  return <ChatBidTurn bid={bid} />;
}

function start(words: string, { user = BUYER as UserOut | null, locale = "he" as Locale } = {}) {
  renderInApp(<Conversation user={user} />, { locale });
  act(() => harness.bid?.startBid(bidDecision(words)));
}

const problem = (status: number, code: string, extra: Partial<Problem> = {}): Problem => ({ status, code, request_id: null, ...extra });

beforeEach(() => {
  feed.listeners.clear();
  vi.mocked(getListing).mockResolvedValue(mitsubishi());
  vi.mocked(getMyBids).mockResolvedValue({ items: [], total: 0 });
});

afterEach(() => {
  vi.useRealTimers();
  forgetReturn();
});

describe("065J J1: the exact bid, sent only on Confirm", () => {
  it.each(["asking", "confirming"] as const)("accepts input on the first commit of %s, before passive effects", async (phase) => {
    const handled = vi.fn();
    if (phase === "confirming") vi.mocked(placeBid).mockResolvedValueOnce(placed(88_000));
    function ImmediateInput() {
      const bid = useChatBid();
      const { startBid } = bid;
      useEffect(() => {
        startBid(bidDecision(phase === "asking" ? "תציע עליו" : "תציע 88000 על המיצובישי"));
      }, [startBid]);
      // Exercise the committed controls before React flushes passive effects.
      useLayoutEffect(() => {
        if (bid.state.phase !== phase) return;
        if (phase === "asking") handled(bid.takeAmountReply("88 אלף"));
        else screen.getByRole("button", { name: "אישור" }).click();
      }, [bid]);
      return <ChatBidTurn bid={bid} />;
    }
    await act(async () => {
      renderInApp(<ImmediateInput />, { locale: "he", user: BUYER });
    });
    if (phase === "asking") {
      expect(handled).toHaveBeenCalledExactlyOnceWith(true);
      expect(screen.getByTestId("chat-bid-amount")).toHaveTextContent("88,000");
      expect(placeBid).not.toHaveBeenCalled();
    } else {
      expect(placeBid).toHaveBeenCalledExactlyOnceWith(MITSUBISHI, 88_000);
      expect(screen.getByTestId("chat-bid-placed")).toBeInTheDocument();
    }
  });

  it("skips the question when the amount was said, and posts exactly that bid once on Confirm", async () => {
    vi.mocked(placeBid).mockResolvedValue(placed(88_000));
    start("תציע 88000 על המיצובישי");

    await screen.findByTestId("chat-bid-confirm");
    const car = screen.getByTestId("chat-bid-car");
    expect(car).toHaveTextContent("מיצובישי אאוטלנדר");
    expect(car).toHaveTextContent("2018");
    expect(car.querySelector("img")).toHaveAttribute("src", expect.stringContaining("photo-1"));
    expect(screen.getByTestId("chat-bid-amount")).toHaveTextContent("88,000");
    expect(screen.queryByText("כמה תרצה להציע?")).toBeNull();
    expect(placeBid).not.toHaveBeenCalled();

    const confirm = screen.getByRole("button", { name: "אישור" });
    fireEvent.click(confirm);
    fireEvent.click(confirm);
    expect(placeBid).toHaveBeenCalledTimes(1);
    expect(placeBid).toHaveBeenCalledWith(MITSUBISHI, 88_000);
    expect(await screen.findByTestId("chat-bid-placed")).toHaveTextContent("88,000");
  });

  it("asks once for the amount with the price and minimum, then confirms the numeric reply", async () => {
    start("תציע עליו");
    const ask = await screen.findByTestId("chat-bid-ask");
    expect(ask).toHaveTextContent("כמה תרצה להציע?");
    expect(ask).toHaveTextContent("85,000");
    expect(ask).toHaveTextContent("85,500");

    act(() => void harness.bid?.takeAmountReply("88,000"));
    expect(await screen.findByTestId("chat-bid-amount")).toHaveTextContent("88,000");
    expect(screen.queryByText("כמה תרצה להציע?")).toBeNull();
    expect(placeBid).not.toHaveBeenCalled();
  });
});

describe("065J J2: edit, cancel, eligibility and failures", () => {
  it("edits the amount, which needs a fresh confirmation", async () => {
    start("bid 88000", { locale: "en" });
    fireEvent.click(await screen.findByRole("button", { name: "Edit" }));
    const field = screen.getByLabelText("Your bid (NIS)");
    expect(field).toHaveValue("88000");
    fireEvent.change(field, { target: { value: "90,000" } });
    fireEvent.click(screen.getByRole("button", { name: "Bid" }));
    expect(await screen.findByTestId("chat-bid-amount")).toHaveTextContent("90,000");
    expect(placeBid).not.toHaveBeenCalled();
  });

  it("cancels without sending", async () => {
    start("bid 88000", { locale: "en" });
    fireEvent.click(await screen.findByRole("button", { name: "Cancel" }));
    expect(screen.getByText("Bid cancelled. Nothing was sent.")).toBeInTheDocument();
    expect(placeBid).not.toHaveBeenCalled();
  });

  it("corrects an amount below the minimum in chat and never raises it", async () => {
    start("bid 80000", { locale: "en" });
    expect(await screen.findByTestId("chat-bid-correction")).toHaveTextContent("The minimum bid is ₪85,500.");
    expect(screen.getByLabelText("Your bid (NIS)")).toHaveValue("80000");
    expect(screen.queryByTestId("chat-bid-confirm")).toBeNull();
  });

  it("tells the seller it is their own car", async () => {
    start("bid 88000", { locale: "en", user: { id: "seller", display_name: "Seller", locale: "en" } });
    expect(await screen.findByText("This is your listing.")).toBeInTheDocument();
    expect(placeBid).not.toHaveBeenCalled();
  });

  it("asks a guest to sign in, then reads again on a same-page sign-in and asks for a fresh confirmation", async () => {
    start("bid 88000", { locale: "en", user: null });
    expect(await screen.findByRole("link", { name: "Sign in to bid ₪88,000" })).toBeInTheDocument();
    vi.mocked(getListing).mockResolvedValue(mitsubishi({ minimum_bid: 86_000 }));
    act(() => harness.signIn?.({ ...BUYER, locale: "en" }));
    expect(await screen.findByTestId("chat-bid-amount")).toHaveTextContent("88,000");
    expect(getListing).toHaveBeenCalledTimes(2);
    expect(placeBid).not.toHaveBeenCalled();
  });

  it("drops the confirmation when the buyer signs out", async () => {
    start("bid 88000", { locale: "en" });
    await screen.findByTestId("chat-bid-confirm");
    act(() => harness.signIn?.(null));
    expect(await screen.findByText("The bid was not sent: the car, the search or the account changed.")).toBeInTheDocument();
  });

  it("withdraws the confirmation when a competing bid passes the amount", async () => {
    start("bid 88000", { locale: "en" });
    await screen.findByTestId("chat-bid-confirm");
    act(() => feed.listeners.get(MITSUBISHI)?.onEvents([bidEvent(4, { listing_id: MITSUBISHI, price: 88_000, minimum_bid: 88_500 })] as never));
    expect(await screen.findByTestId("chat-bid-correction")).toHaveTextContent("The minimum bid rose to ₪88,500. Your bid of ₪88,000 was not sent.");
    expect(placeBid).not.toHaveBeenCalled();
  });

  it("says the auction closed when the server refuses the bid for that", async () => {
    vi.mocked(placeBid).mockRejectedValue(new ApiError(problem(409, "auction_closed")));
    start("bid 88000", { locale: "en" });
    fireEvent.click(await screen.findByRole("button", { name: "Confirm" }));
    expect(await screen.findByText("This car's auction is closed. Nothing was sent.")).toBeInTheDocument();
  });

  it("asks again with the server's new minimum when another bid got there first", async () => {
    vi.mocked(placeBid).mockRejectedValue(new ApiError(problem(409, "bid_too_low", { minimum_bid: 90_500 })));
    start("bid 88000", { locale: "en" });
    fireEvent.click(await screen.findByRole("button", { name: "Confirm" }));
    expect(await screen.findByTestId("chat-bid-correction")).toHaveTextContent("The minimum bid rose to ₪90,500.");
    expect(placeBid).toHaveBeenCalledTimes(1);
  });

  it("reads back a bid whose answer timed out before offering another try", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    vi.mocked(placeBid).mockReturnValue(new Promise(() => {}));
    start("bid 88000", { locale: "en" });
    fireEvent.click(await screen.findByRole("button", { name: "Confirm" }));
    expect(screen.getByRole("button", { name: "Placing bid" })).toBeDisabled();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(BID_ANSWER_TIMEOUT_MS);
    });
    expect(await screen.findByTestId("chat-bid-correction")).toHaveTextContent("Your bid did not go through");
    expect(getMyBids).toHaveBeenCalled();
    expect(placeBid).toHaveBeenCalledTimes(1);
  });

  it("blocks another try while a lost answer cannot be read back, until the buyer checks again", async () => {
    vi.mocked(placeBid).mockRejectedValue(new ApiError(UNREACHABLE));
    vi.mocked(getMyBids).mockRejectedValueOnce(new ApiError(UNREACHABLE));
    start("bid 88000", { locale: "en" });
    fireEvent.click(await screen.findByRole("button", { name: "Confirm" }));
    fireEvent.click(await screen.findByRole("button", { name: "Check again" }));
    expect(await screen.findByTestId("chat-bid-correction")).toHaveTextContent("Your bid did not go through");
    expect(placeBid).toHaveBeenCalledTimes(1);
  });

  it.each(["outbid", "closed", "clear"])("rechecks a delayed recovery against the feed (%s)", async (race) => {
    vi.mocked(placeBid).mockRejectedValueOnce(new ApiError(UNREACHABLE));
    start("bid 88000", { locale: "en" });
    const confirm = await screen.findByRole("button", { name: "Confirm" });
    const read = Promise.withResolvers<ListingDetailOut>();
    vi.mocked(getListing).mockReturnValueOnce(read.promise);
    const listing = mitsubishi({ bid_count: 4, current_price: 88_000, minimum_bid: 88_500 });
    if (race !== "clear") {
      vi.mocked(getMyBids).mockResolvedValueOnce({
        items: [{ listing: { ...listing, badges: [] }, my_highest_bid: 88_000, my_last_bid_at: T0, is_highest_bidder: true, is_winner: null }],
        total: 1,
      });
    }
    fireEvent.click(confirm);
    await screen.findByTestId("chat-bid-outcome");
    const event = race === "closed"
      ? closedEvent(4, { listing_id: MITSUBISHI })
      : bidEvent(5, { listing_id: MITSUBISHI, price: 89_000, minimum_bid: 89_500 });
    act(() => feed.listeners.get(MITSUBISHI)?.onEvents([event] as never));
    await act(async () => read.resolve(listing));
    expect(screen.queryByTestId("chat-bid-placed")).toBeNull();
    if (race === "closed") {
      expect(harness.bid?.state).toMatchObject({ phase: "stopped", reason: "closed" });
    } else {
      expect(harness.bid?.state).toMatchObject({ phase: "unverified", listing: { bid_count: 5, minimum_bid: 89_500 } });
      expect(screen.getByRole("button", { name: "Check again" })).toBeEnabled();
    }
    expect(placeBid).toHaveBeenCalledTimes(1);
  });

  it("keeps a higher feed minimum when a reconnect read arrives late", async () => {
    start("bid 88000", { locale: "en" });
    await screen.findByRole("button", { name: "Confirm" });
    const read = Promise.withResolvers<ListingDetailOut>();
    vi.mocked(getListing).mockReturnValueOnce(read.promise);
    const listener = feed.listeners.get(MITSUBISHI)!;
    listener.onRecover?.("visible");
    act(() => listener.onEvents([bidEvent(5, { listing_id: MITSUBISHI, price: 89_000, minimum_bid: 89_500 })] as never));
    await act(async () => read.resolve(mitsubishi()));
    expect(harness.bid?.state).toMatchObject({ phase: "asking", listing: { bid_count: 5, minimum_bid: 89_500 } });
    expect(placeBid).not.toHaveBeenCalled();
  });

  it("withdraws the lead on closure even at the same count", async () => {
    vi.mocked(placeBid).mockResolvedValueOnce(placed(88_000));
    start("bid 88000", { locale: "en" });
    fireEvent.click(await screen.findByRole("button", { name: "Confirm" }));
    await screen.findByTestId("chat-bid-placed");
    act(() => feed.listeners.get(MITSUBISHI)?.onEvents([closedEvent(4, { listing_id: MITSUBISHI })] as never));
    expect(screen.queryByTestId("chat-bid-placed")).toBeNull();
    expect(placeBid).toHaveBeenCalledTimes(1);
  });

  it("does not claim the lead once another bid moved the count", async () => {
    vi.mocked(placeBid).mockResolvedValue(placed(88_000));
    start("bid 88000", { locale: "en" });
    fireEvent.click(await screen.findByRole("button", { name: "Confirm" }));
    await screen.findByTestId("chat-bid-placed");
    act(() => feed.listeners.get(MITSUBISHI)?.onEvents([bidEvent(5, { listing_id: MITSUBISHI, price: 89_000, minimum_bid: 89_500 })] as never));
    await waitFor(() => expect(screen.queryByTestId("chat-bid-placed")).toBeNull());
  });

  it("keeps a guest's amount through the sign-in page and brings it back for a fresh read and confirmation", async () => {
    vi.mocked(keepReturnIntent).mockResolvedValue({ handle: "h".repeat(43), expires_at: "2999-01-01T00:00:00Z" });
    start("bid 88000", { locale: "en", user: null });
    fireEvent.click(await screen.findByRole("link", { name: "Sign in to bid ₪88,000" }));
    await waitFor(() => expect(push).toHaveBeenCalledWith({ pathname: "/sign-in", query: { next: `/listings/${MITSUBISHI}` } }));
    expect(keepReturnIntent).toHaveBeenCalledWith({ action: "bid", locale: "en", listing_id: MITSUBISHI, amount: 88_000 }, expect.anything());
    cleanup();

    // Back from the sign-in page on the car's page, signed in; the minimum rose meanwhile.
    vi.mocked(redeemReturnIntent).mockResolvedValue({
      action: "bid",
      locale: "en",
      destination: `/listings/${MITSUBISHI}`,
      listing_id: MITSUBISHI,
      amount: 88_000,
      text: null,
    });
    vi.mocked(getListing).mockClear();
    vi.mocked(getListing).mockResolvedValue(mitsubishi({ minimum_bid: 87_000 }));
    renderInApp(<Conversation user={{ ...BUYER, locale: "en" }} returnListingId={MITSUBISHI} />, { locale: "en" });
    expect(await screen.findByTestId("chat-bid-amount")).toHaveTextContent("88,000");
    expect(getListing).toHaveBeenCalledTimes(1);
    expect(placeBid).not.toHaveBeenCalled();
  });

  it("asks again, never raising, when a returned amount fell below the new minimum", async () => {
    sessionStorage.setItem(
      "turbobid.return",
      JSON.stringify({ handle: "h".repeat(43), origin: "chat", action: "bid", destination: `/listings/${MITSUBISHI}`, locale: "en", expiresAt: "2999-01-01T00:00:00Z" }),
    );
    vi.mocked(redeemReturnIntent).mockResolvedValue({
      action: "bid",
      locale: "en",
      destination: `/listings/${MITSUBISHI}`,
      listing_id: MITSUBISHI,
      amount: 88_000,
      text: null,
    });
    vi.mocked(getListing).mockResolvedValue(mitsubishi({ minimum_bid: 90_500 }));
    renderInApp(<Conversation user={{ ...BUYER, locale: "en" }} returnListingId={MITSUBISHI} />, { locale: "en" });
    expect(await screen.findByTestId("chat-bid-correction")).toHaveTextContent("The minimum bid is ₪90,500.");
    expect(screen.getByLabelText("Your bid (NIS)")).toHaveValue("88000");
    expect(placeBid).not.toHaveBeenCalled();
  });

  it("says so when the kept bid can no longer be brought back", async () => {
    sessionStorage.setItem(
      "turbobid.return",
      JSON.stringify({ handle: "h".repeat(43), origin: "chat", action: "bid", destination: `/listings/${MITSUBISHI}`, locale: "en", expiresAt: "2000-01-01T00:00:00Z" }),
    );
    renderInApp(<Conversation user={{ ...BUYER, locale: "en" }} returnListingId={MITSUBISHI} />, { locale: "en" });
    expect(await screen.findByText("Your earlier action couldn't be brought back. Nothing was sent.")).toBeInTheDocument();
    expect(placeBid).not.toHaveBeenCalled();
  });

  it("leaves a bid kept by the car page's own bar to that bar", async () => {
    sessionStorage.setItem(
      "turbobid.return",
      JSON.stringify({ handle: "h".repeat(43), action: "bid", destination: `/listings/${MITSUBISHI}`, locale: "en", expiresAt: "2999-01-01T00:00:00Z" }),
    );
    renderInApp(<Conversation user={{ ...BUYER, locale: "en" }} returnListingId={MITSUBISHI} />, { locale: "en" });
    await act(async () => {});
    expect(redeemReturnIntent).not.toHaveBeenCalled();
    expect(sessionStorage.getItem("turbobid.return")).toContain("h".repeat(43));
    expect(getListing).not.toHaveBeenCalled();
  });
});
