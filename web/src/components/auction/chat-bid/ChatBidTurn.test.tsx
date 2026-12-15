import { act, fireEvent, screen, waitFor } from "@testing-library/react";
import { useEffect, useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SessionContext } from "@/components/session/SessionProvider";
import { getListing, getMyBids, placeBid } from "@/lib/api/listing-browser";
import { ApiError, UNREACHABLE } from "@/lib/api/request";
import type { Locale } from "@/i18n/routing";
import type { BidPlacedOut, ListingDetailOut, Problem, UserOut } from "@/lib/api/types";
import type { FeedListener } from "@/lib/live/feed";
import { bidEvent, listingAt } from "@/lib/live/testkit";
import type { RoutingDecision } from "@/lib/references/route-turn";
import { renderInApp } from "../../../../test/render";
import { ChatBidTurn } from "./ChatBidTurn";
import { BID_ANSWER_TIMEOUT_MS, useChatBid, type ChatBidControls } from "./useChatBid";

vi.mock("@/lib/api/listing-browser", () => ({ getListing: vi.fn(), placeBid: vi.fn(), getMyBids: vi.fn() }));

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

function Conversation({ user: initialUser }: { user: UserOut | null }) {
  const [user, setUser] = useState(initialUser);
  useEffect(() => {
    harness.signIn = setUser;
  }, []);
  return (
    <SessionContext.Provider value={{ user, unavailable: false, setUser }}>
      <BidTurn />
    </SessionContext.Provider>
  );
}

function BidTurn() {
  const bid = useChatBid();
  useEffect(() => {
    harness.bid = bid;
  });
  return <ChatBidTurn bid={bid} onSignIn={() => {}} />;
}

function start(words: string, { user = BUYER as UserOut | null, locale = "he" as Locale } = {}) {
  renderInApp(<Conversation user={user} />, { locale });
  act(() => harness.bid?.followDecision(bidDecision(words)));
}

const problem = (status: number, code: string, extra: Partial<Problem> = {}): Problem => ({ status, code, request_id: null, ...extra });

beforeEach(() => {
  feed.listeners.clear();
  vi.mocked(getListing).mockResolvedValue(mitsubishi());
  vi.mocked(getMyBids).mockResolvedValue({ items: [], total: 0 });
});

afterEach(() => {
  vi.useRealTimers();
});

describe("065J J1: the exact bid, sent only on Confirm", () => {
  it("skips the question when the amount was said, and posts exactly that bid once on Confirm", async () => {
    vi.mocked(placeBid).mockResolvedValue(placed(88_000));
    start("תציע 88000 על המיצובישי");

    const confirmation = await screen.findByTestId("chat-bid-confirm");
    expect(confirmation).toHaveTextContent("מיצובישי אאוטלנדר");
    expect(confirmation).toHaveTextContent("2018");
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

  it("asks a guest to sign in, then reads again and asks for a fresh confirmation", async () => {
    start("bid 88000", { locale: "en", user: null });
    expect(await screen.findByRole("button", { name: "Sign in to bid" })).toBeInTheDocument();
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

  it("does not claim the lead once another bid moved the count", async () => {
    vi.mocked(placeBid).mockResolvedValue(placed(88_000));
    start("bid 88000", { locale: "en" });
    fireEvent.click(await screen.findByRole("button", { name: "Confirm" }));
    await screen.findByTestId("chat-bid-placed");
    act(() => feed.listeners.get(MITSUBISHI)?.onEvents([bidEvent(5, { listing_id: MITSUBISHI, price: 89_000, minimum_bid: 89_500 })] as never));
    await waitFor(() => expect(screen.queryByTestId("chat-bid-placed")).toBeNull());
  });
});
