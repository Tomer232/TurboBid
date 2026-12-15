import type { RoutingDecision } from "@/lib/references/route-turn";
import type { BidPlacedOut, ListingDetailOut, Problem } from "@/lib/api/types";
import { applyListingSnapshot, applyOwnBid, liveAuction } from "@/lib/live/auction-state";
import { MAXIMUM_BID } from "@/lib/price-limits";
import { amountProblem } from "../bid-controls";
import type { BidRecovery } from "../bid-recovery";
import { amountInBidWords, amountReply, type TypedAmount } from "./bid-amount";

/**
 * 065J: one bid prepared in the conversation, from 065H's bid decision to the server's answer.
 * Pure: the hook reads and posts, and every answer comes back here as an action stamped with
 * the session it belongs to, so an answer for an earlier bid or car is dropped.
 *
 * Nothing here sends a bid. `sending` is entered only from `confirming`, by the buyer's own
 * click on Confirm, for the exact car, amount and account the confirmation showed.
 */

/** The car the bid is for, fixed by 065H when the turn was sent. Words never move it. */
export interface BidTarget {
  session: number;
  listingId: string;
}

/** Why the buyer is asked for the amount again. */
export type Correction =
  | "unclear"
  | "below_minimum"
  | "above_maximum"
  /** The minimum rose past the amount: another bid came in, before or at the server. */
  | "minimum_rose"
  /** A bid whose answer was lost did not go through (read back, not assumed). */
  | "outcome_clear";

/** Why no bid can be prepared for this car now. */
export type Stop = "sign_in" | "own_listing" | "closed" | "capped" | "leading" | "missing" | "read_failed" | "rejected";

/** Why a bid in progress was dropped without sending anything. */
export type Ending =
  | "cancelled"
  | "target_changed"
  | "signed_out"
  | "buy"
  | "new_search"
  | "closed_view"
  /** A bid kept through the sign-in page could not be brought back. */
  | "return_expired";

export type ChatBid =
  | { phase: "idle" }
  | { phase: "reading"; target: BidTarget; amount: TypedAmount }
  | {
      phase: "asking";
      target: BidTarget;
      listing: ListingDetailOut;
      viewerId: string;
      correction: Correction | null;
      draft: number | null;
    }
  | {
      phase: "confirming";
      target: BidTarget;
      listing: ListingDetailOut;
      amount: number;
      viewerId: string;
      /** The auction moved since the amount was chosen, and the amount still stands. */
      priceMoved: boolean;
    }
  | { phase: "sending"; target: BidTarget; listing: ListingDetailOut; amount: number; viewerId: string }
  /** `check` counts the reads back of one lost answer: each is started once. */
  | { phase: "checking"; target: BidTarget; listing: ListingDetailOut; amount: number; viewerId: string; check: number }
  | { phase: "unverified"; target: BidTarget; listing: ListingDetailOut; amount: number; viewerId: string; check: number }
  /** `amount` is null when a read, not the 201, said the buyer holds the high bid. */
  | { phase: "placed"; target: BidTarget; listing: ListingDetailOut; amount: number | null; bidCount: number }
  | {
      phase: "stopped";
      target: BidTarget;
      listing: ListingDetailOut | null;
      reason: Stop;
      /** Kept for a guest: after sign-in it is checked and confirmed again. */
      amount: number | null;
      problem: Problem | null;
    }
  | { phase: "ended"; reason: Ending };

export const NO_BID: ChatBid = Object.freeze({ phase: "idle" });

type Stamped = { session: number };

export type ChatBidAction =
  | { type: "bid_turn"; session: number; listingId: string; words: string }
  /** A guest's bid kept through the sign-in page (056 Demo B), back on the car's page. */
  | { type: "returned"; session: number; listingId: string; amount: number | null }
  | ({ type: "read"; listing: ListingDetailOut; viewerId: string | null } & Stamped)
  | ({ type: "read_failed"; problem: Problem } & Stamped)
  | { type: "amount"; amount: TypedAmount }
  | { type: "edit" }
  | { type: "cancel" }
  | { type: "send"; viewerId: string | null }
  | ({ type: "placed"; placed: BidPlacedOut } & Stamped)
  | ({ type: "rejected"; problem: Problem } & Stamped)
  | ({ type: "outcome_unknown" } & Stamped)
  | ({ type: "recovered"; recovery: BidRecovery } & Stamped)
  | { type: "check_again" }
  | ({ type: "auction"; listing: ListingDetailOut } & Stamped)
  | { type: "signed_in" }
  | { type: "retry_read" }
  | { type: "end"; reason: Ending };

/** Whether the buyer has a bid in progress for a car. */
export function isActive(state: ChatBid): state is Exclude<ChatBid, { phase: "idle" } | { phase: "ended" }> {
  return state.phase !== "idle" && state.phase !== "ended";
}

/** The session an async answer must carry to be applied. */
export function sessionOf(state: ChatBid): number | null {
  return isActive(state) ? state.target.session : null;
}

/** The bid turn 065H handed over, for exactly one car. The amount of a turn that needed a car
 * chosen first stays in 065H's pending words and comes back here with the chosen car. */
export function bidTurnAction(turn: Pick<RoutingDecision, "listingIds" | "words">, session: number): ChatBidAction | null {
  if (turn.listingIds.length !== 1) return null;
  return { type: "bid_turn", session, listingId: turn.listingIds[0], words: turn.words };
}

/** What any other routed turn does to the bid in progress, or null for nothing. A question
 * about the same car leaves it alone ("מה המחיר?" never bids); another car, a choice still to
 * make, or a search or sale drops it. A bid turn is left to {@link bidTurnAction}, so its one
 * taker starts it once. */
export function followingAction(decision: RoutingDecision, state: ChatBid): ChatBidAction | null {
  if (decision.route === "bid" || !isActive(state)) return null;
  if (decision.route === "find" || decision.route === "sell") return { type: "end", reason: "new_search" };
  const sameCar = decision.listingIds.length === 1 && decision.listingIds[0] === state.target.listingId;
  return decision.route === "ask" && sameCar ? null : { type: "end", reason: "target_changed" };
}

/** A sent turn that answers "how much?", or changes the amount being confirmed, before 065H
 * routes it: "88,000" alone keeps the car the bid is for. */
export function amountReplyAction(state: ChatBid, words: string): ChatBidAction | null {
  if (state.phase !== "asking" && state.phase !== "confirming") return null;
  const amount = amountReply(words);
  return amount === null ? null : { type: "amount", amount };
}

export function acceptsBids(listing: ListingDetailOut): boolean {
  const pastDeadline = listing.ends_at !== null && Date.parse(listing.server_time) >= Date.parse(listing.ends_at);
  return listing.status === "live" && !pastDeadline;
}

function stopped(target: BidTarget, listing: ListingDetailOut | null, reason: Stop, amount: number | null = null, problem: Problem | null = null): ChatBid {
  return { phase: "stopped", target, listing, reason, amount, problem };
}

/** Why this viewer cannot bid on this car at all, from a fresh read. Leadership is left to the
 * server's 409: only the viewer's own authorized answers may claim it. */
function eligibilityStop(listing: ListingDetailOut, viewerId: string | null): Stop | null {
  if (viewerId === null) return "sign_in";
  if (listing.seller.id === viewerId) return "own_listing";
  if (!acceptsBids(listing)) return "closed";
  if (listing.minimum_bid > MAXIMUM_BID) return "capped";
  return null;
}

/** The amount checked against the minimum as last read: confirmed, or asked for again. Never
 * raised to the minimum on the buyer's behalf. */
function withAmount(target: BidTarget, listing: ListingDetailOut, viewerId: string, amount: TypedAmount): ChatBid {
  const ask = (correction: Correction | null, draft: number | null): ChatBid =>
    ({ phase: "asking", target, listing, viewerId, correction, draft });
  if (amount.kind === "none") return ask(null, null);
  if (amount.kind === "unclear") return ask("unclear", null);
  const problem = amountProblem(String(amount.value), listing.minimum_bid);
  if (problem === "below-minimum") return ask("below_minimum", amount.value);
  if (problem === "above-maximum") return ask("above_maximum", amount.value);
  return { phase: "confirming", target, listing, amount: amount.value, viewerId, priceMoved: false };
}

function afterRead(state: Extract<ChatBid, { phase: "reading" }>, listing: ListingDetailOut, viewerId: string | null): ChatBid {
  const amount = state.amount.kind === "amount" ? state.amount.value : null;
  const stop = eligibilityStop(listing, viewerId);
  if (stop !== null || viewerId === null) return stopped(state.target, listing, stop ?? "sign_in", amount);
  return withAmount(state.target, listing, viewerId, state.amount);
}

function afterRejection(state: Extract<ChatBid, { phase: "sending" }>, problem: Problem): ChatBid {
  const { target, listing, amount, viewerId } = state;
  switch (problem.code) {
    case "bid_too_low": {
      const minimum = Math.max(problem.minimum_bid ?? listing.minimum_bid, listing.minimum_bid);
      return { phase: "asking", target, listing: { ...listing, minimum_bid: minimum }, viewerId, correction: "minimum_rose", draft: amount };
    }
    case "bid_too_high":
      return { phase: "asking", target, listing, viewerId, correction: "above_maximum", draft: amount };
    case "auction_closed":
      return stopped(target, listing, "closed");
    case "already_highest_bidder":
      return stopped(target, listing, "leading");
    case "own_listing":
      return stopped(target, listing, "own_listing");
    case "not_found":
      return stopped(target, listing, "missing");
    default:
      return problem.status === 401 ? stopped(target, listing, "sign_in", amount) : stopped(target, listing, "rejected", null, problem);
  }
}

function afterRecovery(state: Extract<ChatBid, { phase: "checking" }>, recovery: BidRecovery): ChatBid {
  const { target, listing, amount, viewerId, check } = state;
  if (!acceptsBids(listing) || recovery.status === "closed") return stopped(target, listing, "closed");
  // The private read can only settle the bid at the count it actually observed.
  if (
    recovery.status === "unverified" ||
    recovery.bidCount !== listing.bid_count ||
    recovery.viewerId !== viewerId ||
    recovery.listingId !== target.listingId
  ) {
    return { phase: "unverified", target, listing, amount, viewerId, check };
  }
  switch (recovery.status) {
    case "clear":
      return { phase: "asking", target, listing, viewerId, correction: "outcome_clear", draft: amount };
    case "leading":
      return { phase: "placed", target, listing, amount: null, bidCount: recovery.bidCount };
  }
}

/** A newer read or event of the same car while the bid is prepared. A confirmation shown for
 * a minimum that has since risen past its amount is withdrawn; nothing waits on it. */
function afterAuctionMoved(state: ChatBid, incoming: ListingDetailOut): ChatBid {
  if (!isActive(state) || state.phase === "reading" || state.phase === "stopped") return state;
  const listing = applyListingSnapshot(liveAuction(state.listing, []), incoming).listing;
  if (state.phase === "sending" || state.phase === "checking" || state.phase === "unverified" || state.phase === "placed") {
    return { ...state, listing };
  }
  if (!acceptsBids(listing)) return stopped(state.target, listing, "closed");
  if (state.phase === "asking") return { ...state, listing };
  if (listing.minimum_bid > state.amount) {
    const { target, viewerId, amount } = state;
    return { phase: "asking", target, listing, viewerId, correction: "minimum_rose", draft: amount };
  }
  const moved = listing.bid_count !== state.listing.bid_count || state.priceMoved;
  return { ...state, listing, priceMoved: moved };
}

export function chatBidReducer(state: ChatBid, action: ChatBidAction): ChatBid {
  const startsSession = action.type === "bid_turn" || action.type === "returned";
  if ("session" in action && !startsSession && action.session !== sessionOf(state)) return state;
  switch (action.type) {
    case "bid_turn": {
      const target = { session: action.session, listingId: action.listingId };
      return { phase: "reading", target, amount: amountInBidWords(action.words) };
    }
    case "returned": {
      // Read again and confirmed again: what was chosen before sign-in is never sent as it was.
      const target = { session: action.session, listingId: action.listingId };
      const amount: TypedAmount = action.amount === null ? { kind: "none" } : { kind: "amount", value: action.amount };
      return { phase: "reading", target, amount };
    }
    case "read":
      return state.phase === "reading" ? afterRead(state, action.listing, action.viewerId) : state;
    case "read_failed":
      if (state.phase !== "reading") return state;
      return stopped(state.target, null, action.problem.status === 404 ? "missing" : "read_failed");
    case "amount":
      if (state.phase !== "asking" && state.phase !== "confirming") return state;
      return withAmount(state.target, state.listing, state.viewerId, action.amount);
    case "edit":
      return state.phase === "confirming"
        ? { phase: "asking", target: state.target, listing: state.listing, viewerId: state.viewerId, correction: null, draft: state.amount }
        : state;
    case "send":
      if (state.phase !== "confirming") return state;
      if (action.viewerId !== state.viewerId) return { phase: "ended", reason: "signed_out" };
      return { phase: "sending", target: state.target, listing: state.listing, amount: state.amount, viewerId: state.viewerId };
    case "placed":
      if (state.phase !== "sending") return state;
      return {
        phase: "placed",
        target: state.target,
        listing: applyOwnBid(liveAuction(state.listing, []), action.placed).listing,
        amount: action.placed.amount,
        bidCount: action.placed.bid_count,
      };
    case "rejected":
      return state.phase === "sending" ? afterRejection(state, action.problem) : state;
    case "outcome_unknown":
      return state.phase === "sending" ? { ...state, phase: "checking", check: 1 } : state;
    case "recovered":
      return state.phase === "checking" ? afterRecovery(state, action.recovery) : state;
    case "check_again":
      return state.phase === "unverified" ? { ...state, phase: "checking", check: state.check + 1 } : state;
    case "auction":
      return afterAuctionMoved(state, action.listing);
    case "signed_in":
      return state.phase === "stopped" && state.reason === "sign_in" ? reread(state) : state;
    case "retry_read":
      return state.phase === "stopped" && state.reason === "read_failed" ? reread(state) : state;
    case "cancel":
      return isActive(state) && state.phase !== "sending" ? { phase: "ended", reason: "cancelled" } : state;
    case "end":
      // A kept bid that cannot come back is said so even when nothing else was in progress.
      return isActive(state) || action.reason === "return_expired" ? { phase: "ended", reason: action.reason } : state;
  }
}

/** Every read again from the server: a returning guest's amount is checked and confirmed anew. */
function reread(state: Extract<ChatBid, { phase: "stopped" }>): ChatBid {
  const amount: TypedAmount = state.amount === null ? { kind: "none" } : { kind: "amount", value: state.amount };
  return { phase: "reading", target: state.target, amount };
}
