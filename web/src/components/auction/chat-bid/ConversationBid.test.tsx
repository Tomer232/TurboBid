import { act, fireEvent, screen, within } from "@testing-library/react";
import { useEffect, useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { VisibleCars } from "@/components/card/visible-cars";
import { useCarReferences, type CarReferences } from "@/components/conversation/car-references";
import { BidInConversation } from "@/components/conversation/BidInConversation";
import { ConversationProvider, useConversation, useConversationSubject } from "@/components/conversation/ConversationProvider";
import type { TurnView } from "@/components/conversation/turn-views";
import { getListing, placeBid, redeemReturnIntent } from "@/lib/api/listing-browser";
import type { ListingDetailOut, UserOut } from "@/lib/api/types";
import { listingAt } from "@/lib/live/testkit";
import { forgetReturn } from "@/lib/return-intent";
import { renderInApp } from "../../../../test/render";
import { ConversationBid } from "./ConversationBid";

vi.mock("@/lib/api/listing-browser", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api/listing-browser")>()),
  getListing: vi.fn(),
  placeBid: vi.fn(),
  getMyBids: vi.fn(),
  redeemReturnIntent: vi.fn(),
}));

const page = vi.hoisted(() => ({ path: "/" }));
vi.mock("@/i18n/navigation", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/i18n/navigation")>()),
  usePathname: () => page.path,
}));

vi.mock("@/lib/live/feed", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/live/feed")>()),
  liveFeed: () => ({ subscribe: () => () => {} }),
}));

/** 065J with 065H's conversation: the one bid taker, the amount it asked for taken before
 * routing, explorations that end the bid, and the kept bid that only the conversation claims. */

const MITSUBISHI = "00000000-0000-4000-8000-000000000002";
const KIA = "00000000-0000-4000-8000-000000000003";
const BUYER: UserOut = { id: "buyer-1", display_name: "Dana", locale: "he" };

function mitsubishi(overrides: Partial<ListingDetailOut> = {}): ListingDetailOut {
  return listingAt(3, "2026-12-16T09:30:00+00:00", {
    id: MITSUBISHI,
    title: { he: "מיצובישי אאוטלנדר", en: "Mitsubishi Outlander" },
    title_source: { he: "manual", en: "manual" },
    starting_price: 80_000,
    current_price: 85_000,
    minimum_bid: 85_500,
    ...overrides,
  });
}

let turns = 0;

function view(): TurnView {
  turns += 1;
  const visible: VisibleCars = {
    viewGeneration: 1,
    direction: "rtl",
    listingIds: [MITSUBISHI, KIA],
    overflow: false,
    occurrences: [
      { listingId: MITSUBISHI, name: "מיצובישי אאוטלנדר", year: 2018, colour: "לבן", price: 85_000, position: 1, section: "row", bounds: { top: 0, left: 300, width: 280, height: 320 }, slide: null },
      { listingId: KIA, name: "קיה פיקנטו", year: 2021, colour: "אדום", price: 60_000, position: 2, section: "row", bounds: { top: 0, left: 0, width: 280, height: 320 }, slide: null },
    ],
  };
  return { turnId: `t${turns}`, visible, activeResults: [], focusedListingId: null, lastResolvedId: null };
}

const shell: { references: CarReferences | null; emitBuy: (() => void) | null } = { references: null, emitBuy: null };

function Shell() {
  const references = useCarReferences();
  const { workspace } = useConversation();
  useEffect(() => {
    shell.references = references;
    shell.emitBuy = () => workspace.emit({ kind: "buy" } as never);
  });
  return null;
}

function renderConversation(user: UserOut | null = BUYER) {
  renderInApp(
    <ConversationProvider>
      <Shell />
      <ConversationBid />
    </ConversationProvider>,
    { locale: "he", user },
  );
}

/** The shell's mount on home: the bid taker lives beside the transcript and shows in its slot. */
function TranscriptWithBid({ listing = false }: { listing?: boolean }) {
  const { open, pane, wide } = useConversation();
  useConversationSubject(listing
    ? { kind: "listing", listingId: MITSUBISHI, title: "Mitsubishi", canAsk: true }
    : { kind: "search", refining: false });
  const [slot, setSlot] = useState<HTMLElement | null>(null);
  return (
    <>
      <p>{open ? "open" : "closed"}</p>
      <BidInConversation slot={open ? slot : null} />
      {open && (wide || pane === "chat") && <div ref={setSlot} data-testid="transcript-bid" />}
    </>
  );
}

/** What home does with a typed turn: offer it to followers, else route it and hand it over. */
function send(words: string): "taken" | "delivered" | "not_delivered" {
  const references = shell.references as CarReferences;
  const current = view();
  let outcome: "taken" | "delivered" | "not_delivered" = "taken";
  act(() => {
    if (references.takeTypedReply(words, current.turnId)) return;
    const decision = references.route(current.turnId, words, current, []);
    outcome = references.deliver(decision) ? "delivered" : "not_delivered";
  });
  return outcome;
}

beforeEach(() => {
  page.path = "/";
  turns = 0;
  vi.mocked(getListing).mockResolvedValue(mitsubishi());
});

afterEach(() => {
  forgetReturn();
});

describe("065J with 065H: the conversation's one bid taker", () => {
  it.each(["תציע 88000 על המיצובישי האדומה", "תציע 88000 על המיצובישי 2021"])(
    "DJ-8: a conflicting description clears the old confirmation without preparing another bid: %s",
    async (words) => {
      renderConversation();
      send("תציע 88000 על המיצובישי");
      await screen.findByTestId("chat-bid-confirm");
      expect(send(words)).toBe("not_delivered");
      expect(screen.queryByTestId("chat-bid-confirm")).toBeNull();
      expect(getListing).toHaveBeenCalledTimes(1);
      expect(placeBid).not.toHaveBeenCalled();
    },
  );

  it("DJ-8: a pronoun cannot prepare a bid for a car missing from the current public facts", async () => {
    renderConversation();
    expect(send("תציע 88000 על המיצובישי")).toBe("delivered");
    await screen.findByTestId("chat-bid-confirm");
    await shell.references?.readColourEvidence([MITSUBISHI], async () => ({ listings: [] }));
    expect(send("תציע עליו")).toBe("not_delivered");
    expect(getListing).toHaveBeenCalledExactlyOnceWith(MITSUBISHI);
    expect(screen.queryByTestId("chat-bid-confirm")).toBeNull();
    expect(screen.queryByTestId("chat-bid-ask")).toBeNull();
    expect(placeBid).not.toHaveBeenCalled();
  });

  it("B-14: an explicit red car outranks the previous car even alongside a pronoun", async () => {
    renderConversation();
    send("כמה עולה המיצובישי?");
    vi.mocked(getListing).mockResolvedValueOnce(mitsubishi({ id: KIA, title: { he: "קיה פיקנטו", en: "Kia Picanto" } }));
    expect(send("תציע 88000 על האדומה, היא נראית טוב")).toBe("delivered");
    expect(await screen.findByTestId("chat-bid-car")).toHaveTextContent("קיה פיקנטו");
    expect(getListing).toHaveBeenCalledExactlyOnceWith(KIA);
    expect(placeBid).not.toHaveBeenCalled();
    vi.mocked(placeBid).mockResolvedValueOnce({ id: "bid-4", amount: 88_000, current_price: 88_000, minimum_bid: 88_500, bid_count: 4 });
    fireEvent.click(within(screen.getByTestId("chat-bid-confirm")).getByRole("button", { name: "אישור" }));
    await screen.findByTestId("chat-bid-placed");
    expect(placeBid).toHaveBeenCalledExactlyOnceWith(KIA, 88_000);
  });

  it("takes a routed bid once and confirms the amount said, without sending", async () => {
    renderConversation();
    expect(send("תציע 88000 על המיצובישי")).toBe("delivered");
    expect(await screen.findByTestId("chat-bid-amount")).toHaveTextContent("88,000");
    expect(getListing).toHaveBeenCalledTimes(1);
    expect(placeBid).not.toHaveBeenCalled();
  });

  it("takes the amount it asked for before routing, and leaves a search with a number to be routed", async () => {
    renderConversation();
    send("תציע על המיצובישי");
    expect(await screen.findByText("כמה תרצה להציע?")).toBeInTheDocument();
    expect(shell.references?.takeTypedReply("תמצא לי טויוטה עד 90000", "x")).toBe(false);
    expect(send("88 אלף")).toBe("taken");
    expect(await screen.findByTestId("chat-bid-amount")).toHaveTextContent("88,000");
    expect(placeBid).not.toHaveBeenCalled();
  });

  it("drops the bid on a new search, and on Buy", async () => {
    renderConversation();
    send("תציע 88000 על המיצובישי");
    await screen.findByTestId("chat-bid-confirm");
    act(() => shell.references?.startOver("search"));
    expect(screen.getByText("ההצעה לא נשלחה: הרכב, החיפוש או החשבון השתנו.")).toBeInTheDocument();

    send("תציע 88000 על המיצובישי");
    await screen.findByTestId("chat-bid-confirm");
    act(() => shell.emitBuy?.());
    expect(screen.getByText("ההצעה לא נשלחה: הרכב, החיפוש או החשבון השתנו.")).toBeInTheDocument();
    expect(placeBid).not.toHaveBeenCalled();
  });

  it("drops the bid when the buyer turns to another car", async () => {
    renderConversation();
    send("תציע 88000 על המיצובישי");
    await screen.findByTestId("chat-bid-confirm");
    send("כמה עולה הקיה?");
    expect(screen.getByText("ההצעה לא נשלחה: הרכב, החיפוש או החשבון השתנו.")).toBeInTheDocument();
  });

  it("opens the narrow listing chat after sign-in and waits for fresh confirmation", async () => {
    page.path = `/listings/${MITSUBISHI}`;
    sessionStorage.setItem(
      "turbobid.return",
      JSON.stringify({ handle: "h".repeat(43), origin: "chat", action: "bid", destination: `/listings/${MITSUBISHI}`, locale: "he", expiresAt: "2999-01-01T00:00:00Z" }),
    );
    vi.mocked(redeemReturnIntent).mockResolvedValue({
      action: "bid",
      locale: "he",
      destination: `/listings/${MITSUBISHI}`,
      listing_id: MITSUBISHI,
      amount: 88_000,
      text: null,
    });
    renderInApp(
      <ConversationProvider><TranscriptWithBid listing /></ConversationProvider>,
      { locale: "he", user: BUYER },
    );
    expect(screen.getByText("closed")).toBeInTheDocument();
    const slot = await screen.findByTestId("transcript-bid");
    expect(await within(slot).findByTestId("chat-bid-amount")).toHaveTextContent("88,000");
    expect(getListing).toHaveBeenCalledExactlyOnceWith(MITSUBISHI);
    expect(redeemReturnIntent).toHaveBeenCalledTimes(1);
    expect(placeBid).not.toHaveBeenCalled();
    vi.mocked(placeBid).mockResolvedValueOnce({ id: "bid-4", amount: 88_000, current_price: 88_000, minimum_bid: 88_500, bid_count: 4 });
    fireEvent.click(within(slot).getByRole("button", { name: "אישור" }));
    await within(slot).findByTestId("chat-bid-placed");
    expect(placeBid).toHaveBeenCalledExactlyOnceWith(MITSUBISHI, 88_000);
  });

  it("opens the conversation for a routed bid and shows it in the transcript", async () => {
    renderInApp(
      <ConversationProvider>
        <Shell />
        <TranscriptWithBid />
      </ConversationProvider>,
      { locale: "he", user: BUYER },
    );
    expect(screen.getByText("closed")).toBeInTheDocument();
    expect(send("תציע 88000 על המיצובישי")).toBe("delivered");
    expect(screen.getByText("open")).toBeInTheDocument();
    const slot = await screen.findByTestId("transcript-bid");
    expect(await within(slot).findByTestId("chat-bid-amount")).toHaveTextContent("88,000");
    expect(screen.getAllByTestId("chat-bid-amount")).toHaveLength(1);
    expect(placeBid).not.toHaveBeenCalled();
  });
});
