import { keepReturnIntent, redeemReturnIntent } from "@/lib/api/listing-browser";
import type { ReturnAction, ReturnIntentIn, ReturnIntentOut, UserOut } from "@/lib/api/types";

/** 056 Demo B, AUTH-2: the way back to a protected action after signing in on the sign-in page.
 *
 * The action's details (an amount, typed text, a plate) wait on the server. This tab keeps only
 * a pointer: the opaque handle, the action, where it returns to and in which language. The
 * pointer lives in sessionStorage, so it belongs to this tab, survives a reload and goes when
 * the tab closes; it never holds the details and never enters a URL. Redeeming it works once,
 * within ten minutes, in this browser, for the account that signed in, and only puts the
 * action back for review. */

const STORAGE_KEY = "turbobid.return";
// 056 Demo B NFR: a save that has not answered by now is given up, and the guest can choose.
export const RETURN_SAVE_TIMEOUT_MS = 10_000;

const ACTIONS: readonly ReturnAction[] = ["sell", "bid", "publish_question", "contact_seller"];
const LOCALES: readonly UserOut["locale"][] = ["he", "en"];
const HANDLE = /^[A-Za-z0-9_-]{16,256}$/;
const LISTING_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Who kept the action and takes it back: the car page's own controls, or the conversation
 * (065J). Each page part redeems only its own, so one kept action has one claimant. The origin
 * stays in this tab's pointer; the server's intent is the same for both. */
export type ReturnOrigin = "page" | "chat";
const ORIGINS: readonly ReturnOrigin[] = ["page", "chat"];

export interface ReturnPointer {
  handle: string;
  /** Absent in a pointer kept before origins existed: the page's. */
  origin?: ReturnOrigin;
  action: ReturnAction;
  destination: string;
  locale: UserOut["locale"];
  expiresAt: string;
}

/** The only places an action returns to: home for Sell, the car's own page otherwise. */
export function returnDestination(action: ReturnAction, listingId: string | null | undefined): string | null {
  if (action === "sell") return "/";
  return typeof listingId === "string" && LISTING_ID.test(listingId) ? `/listings/${listingId}` : null;
}

function listingIdOf(destination: string): string | null {
  return destination.startsWith("/listings/") ? destination.slice("/listings/".length) : null;
}

function isPointer(value: unknown): value is ReturnPointer {
  if (typeof value !== "object" || value === null) return false;
  const pointer = value as Partial<ReturnPointer>;
  return (
    typeof pointer.handle === "string" &&
    HANDLE.test(pointer.handle) &&
    (pointer.origin === undefined || ORIGINS.includes(pointer.origin)) &&
    ACTIONS.includes(pointer.action as ReturnAction) &&
    LOCALES.includes(pointer.locale as UserOut["locale"]) &&
    typeof pointer.expiresAt === "string" &&
    !Number.isNaN(Date.parse(pointer.expiresAt)) &&
    typeof pointer.destination === "string" &&
    pointer.destination === returnDestination(pointer.action as ReturnAction, listingIdOf(pointer.destination))
  );
}

function storage(): Storage | null {
  try {
    return window.sessionStorage;
  } catch {
    return null; // storage blocked: the return is simply not kept
  }
}

// True when this page dropped the stored pointer but the tab would not confirm it is gone. Until
// this page writes and reads back a new pointer, whatever the tab still holds is never read, even
// once its storage works again.
let storedPointerDropped = false;

function readPointer(): string | null {
  if (storedPointerDropped) return null;
  try {
    return storage()?.getItem(STORAGE_KEY) ?? null;
  } catch {
    return null; // reading is blocked: nothing is kept
  }
}

/** Whether the tab confirms it holds `expected`; a store that cannot be read confirms nothing. */
function storedValueIs(expected: string | null): boolean {
  try {
    const store = storage();
    return store !== null && store.getItem(STORAGE_KEY) === expected;
  } catch {
    return false;
  }
}

/** Stores the pointer and reports whether it reads back as written, since a blocked or
 * private-mode store may refuse it, throw, or drop it without a word. A pointer that does not
 * read back is dropped at once, so it cannot come back when the store recovers. */
function writePointer(raw: string): boolean {
  try {
    storage()?.setItem(STORAGE_KEY, raw);
  } catch {
    // Refused: dropped below, with anything older the tab may still hold.
  }
  if (storedValueIs(raw)) {
    storedPointerDropped = false;
    return true;
  }
  clearPointer();
  return false;
}

/** Removes the stored pointer and checks that it is gone. When the tab throws or ignores the
 * removal, an empty value takes its place, which reads as no pointer; when even that cannot be
 * confirmed, this page stops reading the stored pointer altogether. */
function clearPointer(): void {
  try {
    storage()?.removeItem(STORAGE_KEY);
  } catch {
    // Refused: checked below.
  }
  if (storedValueIs(null)) {
    storedPointerDropped = false;
    return;
  }
  try {
    storage()?.setItem(STORAGE_KEY, "");
  } catch {
    // Refused as well: checked below.
  }
  storedPointerDropped = !storedValueIs("");
}

/** The kept pointer, whether or not its ten minutes are over, so the page it returns to can
 * say so. Anything damaged or not ours is dropped. */
export function waitingReturn(): ReturnPointer | null {
  const raw = readPointer();
  if (!raw) return null;
  try {
    const pointer: unknown = JSON.parse(raw);
    if (isPointer(pointer)) return pointer;
  } catch {
    // Not ours or damaged: drop it below.
  }
  clearPointer();
  return null;
}

/** The kept pointer while its ten minutes last. */
export function pendingReturn(now: number = Date.now()): ReturnPointer | null {
  const pointer = waitingReturn();
  if (pointer && Date.parse(pointer.expiresAt) > now) return pointer;
  if (pointer) clearPointer();
  return null;
}

export type Redeemed = { kind: "intent"; intent: ReturnIntentOut } | { kind: "expired" };

/** One redemption not yet claimed by its page. Only one exists at a time, for one handle and
 * one account. It outlives a remount of its page, never the page itself. */
interface Attempt {
  action: ReturnAction;
  origin: ReturnOrigin;
  destination: string;
  userId: string;
  expiresAt: number;
  result: Promise<Redeemed>;
  abort: AbortController;
}

let attempt: Attempt | null = null;
// Bumped whenever a save in flight stops being wanted, so its late answer keeps nothing.
let saveGeneration = 0;

function abandonAttempt(): void {
  attempt?.abort.abort();
  attempt = null;
}

/** Drops the kept action and everything on its way: the pointer, a save not yet answered and
 * a redemption not yet put back. Sign-out, a change of account, Back from the sign-in page and
 * a newer action all end here. */
export function forgetReturn(): void {
  saveGeneration += 1;
  abandonAttempt();
  clearPointer();
}

/** A save still on its way is no longer wanted (the guest signed in meanwhile). */
export function cancelReturnSave(): void {
  saveGeneration += 1;
}

function pointerFrom(intent: ReturnIntentIn, origin: ReturnOrigin, handle: unknown, expiresAt: unknown): ReturnPointer | null {
  const pointer = {
    handle,
    action: intent.action,
    destination: returnDestination(intent.action, "listing_id" in intent ? intent.listing_id : null),
    locale: intent.locale,
    expiresAt,
    // A page's pointer stays as it was before origins: only the conversation marks its own.
    ...(origin === "chat" ? { origin } : {}),
  };
  return isPointer(pointer) ? pointer : null;
}

export type KeepOutcome = "kept" | "failed" | "superseded";

/** Keeps the guest's chosen action before they leave for the sign-in page. `failed` keeps
 * nothing, after a refusal, {@link RETURN_SAVE_TIMEOUT_MS} without an answer or a tab that
 * cannot store the pointer, so the page can leave the draft where it is; `superseded` means
 * something newer took over meanwhile. */
export async function rememberReturn(intent: ReturnIntentIn, origin: ReturnOrigin = "page"): Promise<KeepOutcome> {
  forgetReturn();
  const generation = saveGeneration;
  const abort = new AbortController();
  const timer = setTimeout(() => abort.abort(), RETURN_SAVE_TIMEOUT_MS);
  try {
    const kept = await keepReturnIntent(intent, abort.signal);
    if (generation !== saveGeneration) return "superseded";
    const pointer = pointerFrom(intent, origin, kept.handle, kept.expires_at);
    // A pointer this tab cannot read back would leave the guest signed in without the action.
    return pointer && writePointer(JSON.stringify(pointer)) ? "kept" : "failed";
  } catch {
    return generation === saveGeneration ? "failed" : "superseded";
  } finally {
    clearTimeout(timer);
  }
}

/** The server's answer belongs to the pointer it was redeemed with. */
function matchesPointer(intent: ReturnIntentOut, pointer: ReturnPointer): boolean {
  return (
    intent.action === pointer.action &&
    intent.locale === pointer.locale &&
    intent.destination === pointer.destination &&
    returnDestination(intent.action, intent.listing_id) === pointer.destination
  );
}

function redeem(pointer: ReturnPointer, abort: AbortController): Promise<Redeemed> {
  const expired: Redeemed = { kind: "expired" };
  if (Date.parse(pointer.expiresAt) <= Date.now()) return Promise.resolve(expired);
  return redeemReturnIntent(pointer.handle, abort.signal).then(
    (intent): Redeemed =>
      matchesPointer(intent, pointer) && Date.parse(pointer.expiresAt) > Date.now() ? { kind: "intent", intent } : expired,
    () => expired,
  );
}

export interface Redemption {
  result: Promise<Redeemed>;
  /** Claims the result for the page, once. False when it was claimed or dropped meanwhile. */
  settle(): boolean;
}

/** The waiting action for this page and this account, redeemed once. `null` when none waits
 * here. A pointer whose ten minutes are over is reported as expired without asking. Asking
 * again before the result is claimed (React's strict-mode repeat, or the page mounting again)
 * shares the same redemption. */
export function redeemReturn(
  action: ReturnAction,
  destination: string,
  userId: string,
  origin: ReturnOrigin = "page",
): Redemption | null {
  // Another account never receives it; another action on the page simply is not the one kept.
  if (attempt && attempt.userId !== userId) abandonAttempt();
  if (attempt && (attempt.action !== action || attempt.destination !== destination || attempt.origin !== origin)) return null;
  if (attempt && attempt.expiresAt <= Date.now()) {
    abandonAttempt();
    attempt = { action, origin, destination, userId, expiresAt: 0, result: Promise.resolve({ kind: "expired" }), abort: new AbortController() };
  }
  if (!attempt) {
    const pointer = waitingReturn();
    const pointerOrigin = pointer?.origin ?? "page";
    if (!pointer || pointer.action !== action || pointer.destination !== destination || pointerOrigin !== origin) return null;
    clearPointer();
    const abort = new AbortController();
    const expiresAt = Date.parse(pointer.expiresAt);
    attempt = { action, origin, destination, userId, expiresAt, result: redeem(pointer, abort), abort };
  }
  const mine = attempt;
  return {
    result: mine.result,
    settle() {
      if (attempt !== mine) return false;
      attempt = null;
      return true;
    },
  };
}

/** The tab is now on `path` (without its language): a redemption for any other page has been
 * abandoned, and its answer, whenever it comes, is never shown. */
export function leaveReturnPage(path: string): void {
  if (attempt && attempt.destination !== path) abandonAttempt();
}
