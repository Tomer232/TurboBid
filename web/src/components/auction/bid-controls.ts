import type { Problem } from "@/lib/api/types";
import { MAXIMUM_BID } from "@/lib/price-limits";
import type { BidRecovery } from "./bid-recovery";
import type { BidStanding } from "./bid-standing";

/**
 * Why the viewer cannot bid right now (056 Demo G), or null when they can:
 *
 * - `closing`: the server's clock has passed the end and the close is still being read.
 * - `capped`: the next minimum is above the ₪5,000,000 limit, so no valid bid remains.
 * - `leading`: the viewer's own authorized read says they hold the high bid.
 *
 * The seller never gets a bid form at all, so they are not a reason here.
 */
export type BidBlock = "closing" | "capped" | "leading";

export function bidBlock(hasEnded: boolean, minimumBid: number, standing: BidStanding | null): BidBlock | null {
  if (hasEnded) return "closing";
  if (minimumBid > MAXIMUM_BID) return "capped";
  if (standing === "leading") return "leading";
  return null;
}

/** Why an amount cannot be bid (spec 044), or null when it can: a bid is a whole number of
 * shekels from the minimum up to the cap. */
export type AmountProblem = "below-minimum" | "above-maximum";

export function amountProblem(amount: string, minimumBid: number): AmountProblem | null {
  const value = Number(amount);
  if (amount === "" || !Number.isInteger(value) || value < minimumBid) return "below-minimum";
  if (value > MAXIMUM_BID) return "above-maximum";
  return null;
}

/**
 * Whether a failed bid request may still have been accepted: no answer at all, a server
 * error, or an answer that cannot be read. A 4xx carrying a structured code is a known
 * rejection and says nothing was placed.
 */
export function isUnknownOutcome(problem: Problem): boolean {
  return problem.status === 0 || problem.status >= 500 || problem.code === "unknown";
}

/** Where the form stands after a bid request with an unknown outcome. */
export type BidOutcomeCheck = "checking" | BidRecovery;

/**
 * What the form says and whether it may send, for the outcome check it holds. Read on every
 * render: `canBidAfter` turns false as soon as the auction or the account moves on.
 *
 * - `checking` and `unverified` block: the bid may have been accepted, so nothing is sent
 *   until a read settles it, and an unverified read is only retried on the person's action.
 * - `clear` lets a fresh, explicitly confirmed bid through while it still holds; once it no
 *   longer holds, the normal path (the new minimum and the standing) takes over.
 * - `leading` blocks until another bid moves the count; the standing line says why.
 * - `closed` blocks; the bar shows the outcome.
 */
export interface OutcomeNotice {
  notice: "checking" | "unverified" | "clear" | null;
  blocksBidding: boolean;
}

export function outcomeNotice(
  check: BidOutcomeCheck | null,
  canBidAfter: (recovery: BidRecovery) => boolean,
  bidCount: number,
): OutcomeNotice {
  if (check === null) return { notice: null, blocksBidding: false };
  if (check === "checking") return { notice: "checking", blocksBidding: true };
  switch (check.status) {
    case "unverified":
      return { notice: "unverified", blocksBidding: true };
    case "clear":
      return canBidAfter(check) ? { notice: "clear", blocksBidding: false } : { notice: null, blocksBidding: false };
    case "leading":
      return { notice: null, blocksBidding: check.bidCount === bidCount };
    case "closed":
      return { notice: null, blocksBidding: true };
  }
}
