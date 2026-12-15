"use client";

import { useCallback, useEffect, useLayoutEffect, useReducer, useRef } from "react";
import { useSession } from "@/components/session/SessionProvider";
import { useReturnedIntent } from "@/components/session/useReturnedIntent";
import { getListing, placeBid } from "@/lib/api/listing-browser";
import { problemOf } from "@/lib/api/request";
import type { ListingDetailOut } from "@/lib/api/types";
import { applyFeedEvents, liveAuction } from "@/lib/live/auction-state";
import { liveFeed } from "@/lib/live/feed";
import type { RoutingDecision } from "@/lib/references/route-turn";
import { isUnknownOutcome } from "../bid-controls";
import { decideRecovery, unverified, type BidRecovery } from "../bid-recovery";
import { findMyBid } from "../my-bid-search";
import { amountReply } from "./bid-amount";
import {
  NO_BID,
  amountReplyAction,
  bidTurnAction,
  chatBidReducer,
  followingAction,
  isActive,
  sessionOf,
  type ChatBid,
  type Ending,
} from "./chat-bid-state";

/** A bid answer slower than this is treated as lost: the form reads back what happened
 * instead of spinning. A 201 that still arrives afterwards is not applied; the read finds it. */
export const BID_ANSWER_TIMEOUT_MS = 10_000;

const TIMED_OUT = Symbol("timed out");

export interface ChatBidControls {
  state: ChatBid;
  /** For each sent turn, before 065H routes it: true when the words were the amount asked
   * for, which then keeps the car the bid is for and is not routed. */
  takeAmountReply: (words: string) => boolean;
  /** The bid turn 065H handed to this conversation's one bid taker. */
  startBid: (turn: Pick<RoutingDecision, "listingIds" | "words">) => void;
  /** Every turn 065H routed; a bid turn itself is left to `startBid`. */
  followDecision: (decision: RoutingDecision) => void;
  /** The amount typed into the inline field. */
  submitAmount: (typed: string) => void;
  /** The buyer's explicit click. The only way a bid is sent. */
  confirm: () => void;
  edit: () => void;
  cancel: () => void;
  checkAgain: () => void;
  retryRead: () => void;
  /** Buy, a new search, sign-out or closing the conversation. */
  end: (reason: Ending) => void;
}

interface Options {
  /** The car page open now: a bid the conversation kept through the sign-in page comes back
   * there (056 Demo B). Null elsewhere. */
  returnListingId?: string | null;
  onReturned?: () => void;
}

// No kept bid ever returns to this destination.
const NO_RETURN_PAGE = "";

function viewerOf(state: ChatBid): string | null {
  return "viewerId" in state ? state.viewerId : null;
}

/** Reads the auction and the viewer's bids after a bid whose answer was lost. Never posts. */
async function readBackBid(listingId: string, viewerId: string, stillWanted: () => boolean): Promise<{ recovery: BidRecovery; listing: ListingDetailOut | null }> {
  try {
    const listing = await getListing(listingId);
    const lookup = await findMyBid(listingId, stillWanted);
    if (lookup.kind === "superseded") return { recovery: unverified("superseded"), listing };
    return { recovery: decideRecovery(listing, lookup, viewerId), listing };
  } catch {
    return { recovery: unverified("failed"), listing: null };
  }
}

function withinDeadline<T>(request: Promise<T>): Promise<T | typeof TIMED_OUT> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => resolve(TIMED_OUT), BID_ANSWER_TIMEOUT_MS);
    request.then(resolve, reject).finally(() => clearTimeout(timer));
  });
}

/** 065J: a bid prepared in the conversation for the car 065H resolved, sent only on Confirm. */
export function useChatBid({ returnListingId = null, onReturned }: Options = {}): ChatBidControls {
  const [state, dispatch] = useReducer(chatBidReducer, NO_BID);
  const { user } = useSession();
  const viewerId = user === undefined ? undefined : (user?.id ?? null);
  const latest = useRef(state);
  // A reply or Confirm can arrive as soon as the controls appear, before passive effects.
  useLayoutEffect(() => {
    latest.current = state;
  }, [state]);
  const sessions = useRef(0);
  // A second Confirm in the same frame, before React re-renders, sends nothing.
  const sending = useRef(false);

  // A full redirect through the sign-in page: the kept amount is read again and confirmed again.
  // Only bids the conversation kept come back here; the car page's own bar takes back its own.
  const returnPage = returnListingId === null ? NO_RETURN_PAGE : `/listings/${returnListingId}`;
  useReturnedIntent("bid", returnPage, {
    onReturned(redeemed) {
      // A redirect has no routed turn to reveal the confirmation or expiry notice.
      onReturned?.();
      if (redeemed.kind === "expired" || redeemed.intent.listing_id === null) {
        dispatch({ type: "end", reason: "return_expired" });
        return;
      }
      sessions.current += 1;
      const { listing_id: listingId, amount } = redeemed.intent;
      dispatch({ type: "returned", session: sessions.current, listingId, amount });
    },
    onOwnerLeft() {
      dispatch({ type: "end", reason: "signed_out" });
    },
  }, "chat");

  const stillCurrent = useCallback((session: number) => sessionOf(latest.current) === session, []);

  // Eligibility, the minimum and the auction state, read fresh for every bid and after sign-in.
  const reading = state.phase === "reading" && viewerId !== undefined ? state : null;
  useEffect(() => {
    if (reading === null) return;
    const { session, listingId } = reading.target;
    getListing(listingId).then(
      (listing) => dispatch({ type: "read", session, listing, viewerId: viewerId ?? null }),
      (error: unknown) => dispatch({ type: "read_failed", session, problem: problemOf(error) }),
    );
  }, [reading, viewerId]);

  // Sign-in returns a guest's bid for a fresh read and a fresh confirmation; any other change
  // of account drops the bid.
  useEffect(() => {
    const current = latest.current;
    if (viewerId === undefined || !isActive(current) || current.phase === "reading") return;
    if (current.phase === "stopped" && current.reason === "sign_in") {
      if (viewerId !== null) dispatch({ type: "signed_in" });
      return;
    }
    const held = viewerOf(current);
    if (held !== null && held !== viewerId) dispatch({ type: "end", reason: "signed_out" });
  }, [viewerId]);

  // Bids from others move the minimum while the buyer decides.
  const followedListing = isActive(state) && state.phase !== "reading" && state.phase !== "stopped" ? state.target : null;
  useEffect(() => {
    if (followedListing === null) return;
    const { session, listingId } = followedListing;
    const merge = (listing: ListingDetailOut) => dispatch({ type: "auction", session, listing });
    return liveFeed().subscribe(listingId, {
      onEvents: (events) => {
        const current = latest.current;
        if (!("listing" in current) || current.listing === null) return;
        merge(applyFeedEvents(liveAuction(current.listing, []), events).listing);
      },
      onRecover: () => void getListing(listingId).then(merge, () => undefined),
    });
  }, [followedListing]);

  // A lost answer is read back before anything else is offered.
  const checkingTarget = state.phase === "checking" ? state.target : null;
  const checkingViewer = state.phase === "checking" ? state.viewerId : null;
  const check = state.phase === "checking" ? state.check : 0;
  useEffect(() => {
    if (checkingTarget === null || checkingViewer === null) return;
    const { session, listingId } = checkingTarget;
    void readBackBid(listingId, checkingViewer, () => stillCurrent(session)).then(({ recovery, listing }) => {
      if (listing !== null) dispatch({ type: "auction", session, listing });
      dispatch({ type: "recovered", session, recovery });
    });
  }, [checkingTarget, checkingViewer, check, stillCurrent]);

  const confirm = useCallback(() => {
    const current = latest.current;
    if (sending.current || current.phase !== "confirming" || viewerId === undefined) return;
    if (current.viewerId !== viewerId) {
      dispatch({ type: "send", viewerId });
      return;
    }
    sending.current = true;
    const { session, listingId } = current.target;
    dispatch({ type: "send", viewerId });
    withinDeadline(placeBid(listingId, current.amount))
      .then(
        (answer) => {
          if (answer === TIMED_OUT) return dispatch({ type: "outcome_unknown", session });
          dispatch({ type: "placed", session, placed: answer });
        },
        (error: unknown) => {
          const problem = problemOf(error);
          dispatch(isUnknownOutcome(problem) ? { type: "outcome_unknown", session } : { type: "rejected", session, problem });
        },
      )
      .finally(() => {
        sending.current = false;
      });
  }, [viewerId]);

  const takeAmountReply = useCallback((words: string) => {
    const action = amountReplyAction(latest.current, words);
    if (action !== null) dispatch(action);
    return action !== null;
  }, []);

  const startBid = useCallback((turn: Pick<RoutingDecision, "listingIds" | "words">) => {
    const action = bidTurnAction(turn, sessions.current + 1);
    if (action === null) return;
    sessions.current += 1;
    dispatch(action);
  }, []);

  const followDecision = useCallback((decision: RoutingDecision) => {
    const action = followingAction(decision, latest.current);
    if (action !== null) dispatch(action);
  }, []);

  const submitAmount = useCallback((typed: string) => {
    dispatch({ type: "amount", amount: amountReply(typed) ?? { kind: "unclear" } });
  }, []);

  return {
    state,
    takeAmountReply,
    startBid,
    followDecision,
    submitAmount,
    confirm,
    edit: useCallback(() => dispatch({ type: "edit" }), []),
    cancel: useCallback(() => dispatch({ type: "cancel" }), []),
    checkAgain: useCallback(() => dispatch({ type: "check_again" }), []),
    retryRead: useCallback(() => dispatch({ type: "retry_read" }), []),
    end: useCallback((reason: Ending) => dispatch({ type: "end", reason }), []),
  };
}
