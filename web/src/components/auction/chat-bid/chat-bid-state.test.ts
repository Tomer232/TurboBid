import { describe, expect, it } from "vitest";
import type { VisibleCars } from "@/components/card/visible-cars";
import type { TurnView } from "@/components/conversation/turn-views";
import type { ListingDetailOut, Problem } from "@/lib/api/types";
import { listingAt } from "@/lib/live/testkit";
import { INITIAL_REFERENCE_STATE, chooseListing, routeTurn, type ReferenceState, type RoutingDecision } from "@/lib/references/route-turn";
import { unverified, type BidRecovery } from "../bid-recovery";
import {
  NO_BID,
  amountReplyAction,
  bidTurnAction,
  chatBidReducer,
  followingAction,
  type ChatBid,
  type ChatBidAction,
} from "./chat-bid-state";

const MITSUBISHI = "00000000-0000-4000-8000-000000000002";
const KIA = "00000000-0000-4000-8000-000000000003";
const BUYER = "buyer-1";
const T0 = "2026-12-16T09:30:00+00:00";

function mitsubishi(overrides: Partial<ListingDetailOut> = {}): ListingDetailOut {
  return listingAt(3, T0, {
    id: MITSUBISHI,
    title: { he: "מיצובישי אאוטלנדר 2018", en: "Mitsubishi Outlander 2018" },
    starting_price: 80_000,
    current_price: 85_000,
    minimum_bid: 85_500,
    ...overrides,
  });
}

function view(): TurnView {
  const visible: VisibleCars = {
    viewGeneration: 1,
    direction: "rtl",
    listingIds: [MITSUBISHI, KIA],
    overflow: false,
    occurrences: [
      { listingId: MITSUBISHI, name: "מיצובישי אאוטלנדר", year: 2018, colour: "לבן", price: 85_000, position: 1, section: "carousel", bounds: { top: 0, left: 300, width: 280, height: 320 }, slide: null },
      { listingId: KIA, name: "קיה פיקנטו", year: 2021, colour: "אדום", price: 60_000, position: 2, section: "carousel", bounds: { top: 0, left: 0, width: 280, height: 320 }, slide: null },
    ],
  };
  return { turnId: "t", visible, activeResults: [], focusedListingId: null, lastResolvedId: null };
}

/** One buyer turn through 065J then 065H, as the conversation will send it. */
function say(conversation: { refs: ReferenceState; bid: ChatBid; session: number }, words: string) {
  const reply = amountReplyAction(conversation.bid, words);
  if (reply !== null) return { ...conversation, bid: chatBidReducer(conversation.bid, reply), decision: null };
  const routed = routeTurn(conversation.refs, { turnId: words, words, view: view() });
  const action =
    routed.decision.route === "bid"
      ? bidTurnAction(routed.decision, conversation.session + 1)
      : followingAction(routed.decision, conversation.bid);
  const session = action?.type === "bid_turn" ? conversation.session + 1 : conversation.session;
  const bid = action === null ? conversation.bid : chatBidReducer(conversation.bid, action);
  return { refs: routed.state, bid, session, decision: routed.decision };
}

function readBack(bid: ChatBid, listing = mitsubishi(), viewerId: string | null = BUYER): ChatBid {
  if (bid.phase !== "reading") throw new Error(`expected a read, got ${bid.phase}`);
  return chatBidReducer(bid, { type: "read", session: bid.target.session, listing, viewerId });
}

const start = { refs: INITIAL_REFERENCE_STATE, bid: NO_BID, session: 0 };

describe("065J J1: a bid from the conversation, for the car being talked about", () => {
  it("asks once for the amount after Mitsubishi Q&A, then confirms 88,000 on the same car", () => {
    const question = say(start, "כמה מושבים יש למיצובישי?");
    expect(question.decision).toMatchObject({ route: "ask", listingIds: [MITSUBISHI] });
    expect(question.bid).toBe(NO_BID);

    const bidTurn = say(question, "תציע עליו");
    expect(bidTurn.bid).toMatchObject({ phase: "reading", target: { listingId: MITSUBISHI } });
    const asked = readBack(bidTurn.bid);
    expect(asked).toMatchObject({ phase: "asking", correction: null, draft: null });

    const answered = say({ ...bidTurn, bid: asked }, "88,000");
    expect(answered.decision).toBeNull();
    expect(answered.bid).toMatchObject({ phase: "confirming", amount: 88_000, viewerId: BUYER, target: { listingId: MITSUBISHI } });
  });

  it("skips the question when the bid turn names the amount", () => {
    const turn = say(start, "תציע 88000 על המיצובישי");
    expect(turn.decision).toMatchObject({ route: "bid", listingIds: [MITSUBISHI] });
    expect(readBack(turn.bid)).toMatchObject({ phase: "confirming", amount: 88_000 });
  });

  it("never bids on a price question, and leaves a confirmation on the same car alone", () => {
    const priceQuestion = say(start, "כמה עולה המיצובישי?");
    expect(priceQuestion.decision?.route).toBe("ask");
    expect(priceQuestion.bid).toBe(NO_BID);

    const turn = say(start, "תציע 88000 על המיצובישי");
    const confirming = { ...turn, bid: readBack(turn.bid) };
    const followUp = say(confirming, "מה המחיר?");
    expect(followUp.decision?.route).toBe("ask");
    expect(followUp.bid).toBe(confirming.bid);
  });

  it("leaves a bid turn to its one taker: following it does nothing", () => {
    const turn = say(start, "תציע 88000 על המיצובישי");
    expect(followingAction(turn.decision as RoutingDecision, turn.bid)).toBeNull();
  });

  it("drops the bid when the buyer moves to another car or starts a new search", () => {
    const turn = say(start, "תציע 88000 על המיצובישי");
    const confirming = { ...turn, bid: readBack(turn.bid) };
    expect(say(confirming, "כמה עולה הקיה?").bid).toEqual({ phase: "ended", reason: "target_changed" });
    expect(say(confirming, "תמצא לי טויוטה").bid).toEqual({ phase: "ended", reason: "new_search" });
  });

  it("keeps the amount while the buyer picks between two cars, then needs no question", () => {
    const decision: RoutingDecision = {
      route: "clarify",
      listingIds: [MITSUBISHI, KIA],
      words: "תציע 88000 על הרכב",
      clarification: { reason: "several_match", intent: "bid" },
      turnId: "t1",
      explorationId: 0,
    };
    expect(followingAction(decision, NO_BID)).toBeNull();
    // 065H returns the pending words with the chosen car.
    const chosen = bidTurnAction({ words: decision.words, listingIds: [MITSUBISHI] }, 1);
    expect(readBack(chatBidReducer(NO_BID, chosen as ChatBidAction))).toMatchObject({ phase: "confirming", amount: 88_000 });
  });
});

describe("065J J2: corrections, eligibility and answers", () => {
  function confirming(amount = 88_000, listing = mitsubishi()): Extract<ChatBid, { phase: "confirming" }> {
    const reading = chatBidReducer(NO_BID, { type: "bid_turn", session: 1, listingId: MITSUBISHI, words: `תציע ${amount}` });
    const state = readBack(reading, listing);
    if (state.phase !== "confirming") throw new Error(state.phase);
    return state;
  }
  const sending = () => chatBidReducer(confirming(), { type: "send", viewerId: BUYER });
  const problem = (status: number, code: string, extra: Partial<Problem> = {}): Problem => ({ status, code, request_id: null, ...extra });

  it("keeps a below-minimum amount in chat as a correction and never raises it", () => {
    const reading = chatBidReducer(NO_BID, { type: "bid_turn", session: 1, listingId: MITSUBISHI, words: "תציע 80000" });
    expect(readBack(reading)).toMatchObject({ phase: "asking", correction: "below_minimum", draft: 80_000 });
  });

  it("stops a guest, the seller, a closed auction and a capped one before any confirmation", () => {
    const reading = chatBidReducer(NO_BID, { type: "bid_turn", session: 1, listingId: MITSUBISHI, words: "תציע 88000" });
    expect(readBack(reading, mitsubishi(), null)).toMatchObject({ phase: "stopped", reason: "sign_in", amount: 88_000 });
    expect(readBack(reading, mitsubishi(), "seller")).toMatchObject({ phase: "stopped", reason: "own_listing" });
    expect(readBack(reading, mitsubishi({ status: "closed" }))).toMatchObject({ phase: "stopped", reason: "closed" });
    expect(readBack(reading, mitsubishi({ ends_at: T0 }))).toMatchObject({ phase: "stopped", reason: "closed" });
    expect(readBack(reading, mitsubishi({ minimum_bid: 5_000_500 }))).toMatchObject({ phase: "stopped", reason: "capped" });
  });

  it("brings a guest's amount back for a fresh read after sign-in, never straight to sending", () => {
    const reading = chatBidReducer(NO_BID, { type: "bid_turn", session: 1, listingId: MITSUBISHI, words: "תציע 88000" });
    const guest = readBack(reading, mitsubishi(), null);
    const reread = chatBidReducer(guest, { type: "signed_in" });
    expect(reread).toMatchObject({ phase: "reading", amount: { kind: "amount", value: 88_000 } });
    expect(readBack(reread)).toMatchObject({ phase: "confirming", amount: 88_000 });
  });

  it("sends only from a confirmation, for the account that saw it", () => {
    const reading = chatBidReducer(NO_BID, { type: "bid_turn", session: 1, listingId: MITSUBISHI, words: "תציע עליו" });
    const asking = readBack(reading);
    expect(chatBidReducer(asking, { type: "send", viewerId: BUYER })).toBe(asking);
    expect(chatBidReducer(confirming(), { type: "send", viewerId: "someone-else" })).toEqual({ phase: "ended", reason: "signed_out" });
    expect(sending()).toMatchObject({ phase: "sending", amount: 88_000 });
  });

  it("edits back to the amount and cancels without sending", () => {
    expect(chatBidReducer(confirming(), { type: "edit" })).toMatchObject({ phase: "asking", draft: 88_000 });
    expect(chatBidReducer(confirming(), { type: "cancel" })).toEqual({ phase: "ended", reason: "cancelled" });
    expect(chatBidReducer(sending(), { type: "cancel" })).toMatchObject({ phase: "sending" });
  });

  it("withdraws a confirmation whose minimum another bid passed, and keeps one that still stands", () => {
    const passed = chatBidReducer(confirming(), { type: "auction", session: 1, listing: mitsubishi({ bid_count: 4, current_price: 88_000, minimum_bid: 88_500 }) });
    expect(passed).toMatchObject({ phase: "asking", correction: "minimum_rose", draft: 88_000 });
    const stands = chatBidReducer(confirming(), { type: "auction", session: 1, listing: mitsubishi({ bid_count: 4, current_price: 86_000, minimum_bid: 86_500 }) });
    expect(stands).toMatchObject({ phase: "confirming", priceMoved: true, amount: 88_000 });
    const closed = chatBidReducer(confirming(), { type: "auction", session: 1, listing: mitsubishi({ status: "closed" }) });
    expect(closed).toMatchObject({ phase: "stopped", reason: "closed" });
  });

  it("turns each structured rejection into its correction or stop", () => {
    const rejected = (p: Problem) => chatBidReducer(sending(), { type: "rejected", session: 1, problem: p });
    expect(rejected(problem(409, "bid_too_low", { minimum_bid: 90_500 }))).toMatchObject({
      phase: "asking",
      correction: "minimum_rose",
      draft: 88_000,
      listing: { minimum_bid: 90_500 },
    });
    expect(rejected(problem(409, "auction_closed"))).toMatchObject({ phase: "stopped", reason: "closed" });
    expect(rejected(problem(409, "already_highest_bidder"))).toMatchObject({ phase: "stopped", reason: "leading" });
    expect(rejected(problem(403, "own_listing"))).toMatchObject({ phase: "stopped", reason: "own_listing" });
    expect(rejected(problem(401, "not_authenticated"))).toMatchObject({ phase: "stopped", reason: "sign_in", amount: 88_000 });
  });

  it("reads a lost answer back before offering a fresh confirmation", () => {
    const checking = chatBidReducer(sending(), { type: "outcome_unknown", session: 1 });
    expect(checking).toMatchObject({ phase: "checking", check: 1 });
    const recovered = (recovery: BidRecovery) => chatBidReducer(checking, { type: "recovered", session: 1, recovery });
    const clear = recovered({ status: "clear", viewerId: BUYER, listingId: MITSUBISHI, bidCount: 3 });
    expect(clear).toMatchObject({ phase: "asking", correction: "outcome_clear", draft: 88_000 });
    const updated = chatBidReducer(checking, { type: "auction", session: 1, listing: mitsubishi({ bid_count: 4 }) });
    const leading = chatBidReducer(updated, {
      type: "recovered", session: 1, recovery: { status: "leading", viewerId: BUYER, listingId: MITSUBISHI, bidCount: 4 },
    });
    expect(leading).toMatchObject({ phase: "placed", amount: null, bidCount: 4 });
    const unknown = recovered(unverified("failed"));
    expect(chatBidReducer(unknown, { type: "check_again" })).toMatchObject({ phase: "checking", check: 2 });
  });

  it("ignores an answer for an earlier bid", () => {
    const later = chatBidReducer(sending(), { type: "bid_turn", session: 2, listingId: KIA, words: "תציע" });
    const placed = { id: "b", amount: 88_000, current_price: 88_000, minimum_bid: 88_500, bid_count: 4 };
    expect(chatBidReducer(later, { type: "placed", session: 1, placed })).toBe(later);
  });

  it.each(["88 אלף", "88,000 ש״ח", "₪88,000", "88000 שקלים", "88.000"])("takes the Hebrew numeric reply %s as 88,000 for the same car", (reply) => {
    const bidTurn = say(start, "תציע על המיצובישי");
    const answered = say({ ...bidTurn, bid: readBack(bidTurn.bid) }, reply);
    expect(answered.decision).toBeNull();
    expect(answered.bid).toMatchObject({ phase: "confirming", amount: 88_000, target: { listingId: MITSUBISHI } });
  });

  it("routes an explicit search that contains a number as a search while the amount is pending", () => {
    const bidTurn = say(start, "תציע על המיצובישי");
    const asking = { ...bidTurn, bid: readBack(bidTurn.bid) };
    const search = say(asking, "תמצא לי טויוטה עד 90000");
    expect(search.decision?.route).toBe("find");
    expect(search.bid).toEqual({ phase: "ended", reason: "new_search" });
  });
});

describe("065J: two matching cars are chosen first, keeping the amount", () => {
  it("asks which car, then confirms the amount said before the choice without asking for it", () => {
    const twoCars: TurnView = {
      ...view(),
      visible: {
        ...view().visible,
        occurrences: view().visible.occurrences.map((car) => ({ ...car, colour: "לבן" })),
      },
    };
    const routed = routeTurn(INITIAL_REFERENCE_STATE, { turnId: "t1", words: "תציע 88000 על הלבן", view: twoCars });
    expect(routed.decision).toMatchObject({ route: "clarify", clarification: { intent: "bid" } });
    expect(followingAction(routed.decision, NO_BID)).toBeNull();

    const chosen = chooseListing(routed.state, { turnId: "t2", listingId: MITSUBISHI, available: [MITSUBISHI, KIA] });
    expect(chosen.decision).toMatchObject({ route: "bid", listingIds: [MITSUBISHI], words: "תציע 88000 על הלבן" });
    const action = bidTurnAction(chosen.decision, 1) as ChatBidAction;
    expect(readBack(chatBidReducer(NO_BID, action))).toMatchObject({ phase: "confirming", amount: 88_000 });
  });

  it("drops a confirmation in progress while another car must be chosen", () => {
    const turn = say(start, "תציע 88000 על המיצובישי");
    const confirming = readBack(turn.bid);
    if (confirming.phase !== "confirming") throw new Error(confirming.phase);
    const clarify: RoutingDecision = {
      route: "clarify",
      listingIds: [MITSUBISHI, KIA],
      words: "תציע 90000 על הלבן",
      clarification: { reason: "several_match", intent: "bid" },
      turnId: "t3",
      explorationId: 1,
    };
    expect(chatBidReducer(confirming, followingAction(clarify, confirming) as ChatBidAction)).toEqual({ phase: "ended", reason: "target_changed" });
  });
});
