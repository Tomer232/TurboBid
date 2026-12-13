import { keepReturnIntent, redeemReturnIntent } from "@/lib/api/listing-browser";
import type { ReturnAction, ReturnIntentIn, ReturnIntentOut, UserOut } from "@/lib/api/types";

/** 056 Demo B, AUTH-2: the way back to a protected action after signing in on the sign-in page.
 *
 * The action's details (an amount, typed text, a plate) wait on the server. This tab keeps only
 * a pointer: the opaque handle, the action, where it returns to and in which language. The
 * pointer lives in sessionStorage, so it belongs to this tab, survives a reload and goes when
 * the tab closes; it never holds the details and never enters a URL. Redeeming it works once,
 * within ten minutes, in this browser, and only puts the action back for review. */

const STORAGE_KEY = "turbobid.return";

export interface ReturnPointer {
  handle: string;
  action: ReturnAction;
  destination: string;
  locale: UserOut["locale"];
  expiresAt: string;
}

function destinationOf(intent: ReturnIntentIn): string {
  return intent.action === "sell" ? "/" : `/listings/${intent.listing_id}`;
}

function storage(): Storage | null {
  try {
    return window.sessionStorage;
  } catch {
    return null; // storage blocked: the return is simply not kept
  }
}

export function pendingReturn(now: number = Date.now()): ReturnPointer | null {
  const raw = storage()?.getItem(STORAGE_KEY);
  if (!raw) return null;
  try {
    const pointer = JSON.parse(raw) as ReturnPointer;
    if (typeof pointer.handle === "string" && Date.parse(pointer.expiresAt) > now) return pointer;
  } catch {
    // Not ours or damaged: drop it below.
  }
  forgetReturn();
  return null;
}

export function forgetReturn(): void {
  storage()?.removeItem(STORAGE_KEY);
}

/** Keeps the guest's chosen action before they leave for the sign-in page. A failure keeps
 * nothing: signing in still works, the action just does not come back. */
export async function rememberReturn(intent: ReturnIntentIn): Promise<void> {
  forgetReturn();
  try {
    const kept = await keepReturnIntent(intent);
    const pointer: ReturnPointer = {
      handle: kept.handle,
      action: intent.action,
      destination: destinationOf(intent),
      locale: intent.locale,
      expiresAt: kept.expires_at,
    };
    storage()?.setItem(STORAGE_KEY, JSON.stringify(pointer));
  } catch {
    forgetReturn();
  }
}

export type Redeemed = { kind: "intent"; intent: ReturnIntentOut } | { kind: "expired" };

// A redemption until the page has put it back, so an effect React runs twice sees one result.
const redemptions = new Map<string, Promise<Redeemed>>();

function redemptionKey(action: ReturnAction, destination: string): string {
  return `${action} ${destination}`;
}

/** The waiting action for this page, redeemed once. `null` when none waits here. */
export function redeemReturn(action: ReturnAction, destination: string): Promise<Redeemed> | null {
  const key = redemptionKey(action, destination);
  const started = redemptions.get(key);
  if (started) return started;
  const pointer = pendingReturn();
  if (!pointer || pointer.action !== action || pointer.destination !== destination) return null;
  forgetReturn();
  const redemption = redeemReturnIntent(pointer.handle).then(
    (intent): Redeemed => ({ kind: "intent", intent }),
    (): Redeemed => ({ kind: "expired" }),
  );
  redemptions.set(key, redemption);
  return redemption;
}

/** The page has put the action back: a later visit starts clean. */
export function settleReturn(action: ReturnAction, destination: string): void {
  redemptions.delete(redemptionKey(action, destination));
}
