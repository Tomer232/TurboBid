import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { jsonResponse } from "../../test/render";
import {
  cancelReturnSave,
  forgetReturn,
  leaveReturnPage,
  pendingReturn,
  redeemReturn,
  rememberReturn,
  RETURN_SAVE_TIMEOUT_MS,
  waitingReturn,
} from "./return-intent";

// 056 Demo B, AUTH-2 and AUTH-3: the tab keeps only a pointer to the action waiting on the server,
// redeemed once, for one account, while it is still wanted.

const LISTING = "0b5e7a10-0000-4000-8000-00000000000a";
const CAR = `/listings/${LISTING}`;
const BID = { action: "bid", locale: "he", listing_id: LISTING, amount: 73000 } as const;
const KEPT = { handle: "h".repeat(43), expires_at: "2026-12-14T10:10:00Z" };
const NOW = Date.parse("2026-12-14T10:00:00Z");
const INTENT = { ...BID, text: null, destination: CAR };
const POINTER = { handle: KEPT.handle, action: "bid", destination: CAR, locale: "he", expiresAt: KEPT.expires_at };

function keepAnswer() {
  return vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(jsonResponse(201, KEPT));
}

/** A fetch that answers only when the test says, and reports whether it was abandoned. */
function heldFetch() {
  const answer = Promise.withResolvers<Response>();
  let signal: AbortSignal | undefined;
  const fetchMock = vi.spyOn(globalThis, "fetch").mockImplementationOnce((_input, init) => {
    signal = init?.signal ?? undefined;
    signal?.addEventListener("abort", () => answer.reject(new DOMException("aborted", "AbortError")));
    return answer.promise;
  });
  return { fetchMock, answer, aborted: () => signal?.aborted === true };
}

function storePointer(pointer: object = POINTER) {
  window.sessionStorage.setItem("turbobid.return", JSON.stringify(pointer));
}

beforeEach(() => {
  vi.useFakeTimers({ now: NOW, toFake: ["Date", "setTimeout", "clearTimeout"] });
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
  forgetReturn();
});

describe("rememberReturn", () => {
  it("keeps the details on the server and only a pointer in this tab", async () => {
    const fetchMock = keepAnswer();
    expect(await rememberReturn(BID)).toBe("kept");
    expect(fetchMock).toHaveBeenCalledWith(
      "/api/listing/sessions/return-intents",
      expect.objectContaining({ method: "POST", body: JSON.stringify(BID) }),
    );
    const stored = window.sessionStorage.getItem("turbobid.return")!;
    expect(stored).not.toContain("73000");
    expect(JSON.parse(stored)).toEqual(POINTER);
    expect(window.localStorage.length).toBe(0);
  });

  it("keeps nothing when the server refuses, and says so", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(jsonResponse(409, { status: 409, code: "already_signed_in" }));
    expect(await rememberReturn(BID)).toBe("failed");
    expect(waitingReturn()).toBeNull();
  });

  it("gives up a save with no answer after ten seconds, keeping nothing", async () => {
    const held = heldFetch();
    const outcome = rememberReturn(BID);
    await vi.advanceTimersByTimeAsync(RETURN_SAVE_TIMEOUT_MS);
    expect(held.aborted()).toBe(true);
    expect(await outcome).toBe("failed");
    expect(waitingReturn()).toBeNull();
  });

  it.each([
    ["the action is dropped", forgetReturn],
    ["the guest signs in", cancelReturnSave],
  ])("ignores a save answered late after %s", async (_case, interrupt) => {
    const held = heldFetch();
    const outcome = rememberReturn(BID);
    interrupt();
    held.answer.resolve(jsonResponse(201, KEPT));
    expect(await outcome).toBe("superseded");
    expect(waitingReturn()).toBeNull();
  });

  it("ignores the earlier of two saves when the later one was chosen", async () => {
    const first = heldFetch();
    const earlier = rememberReturn(BID);
    keepAnswer();
    expect(await rememberReturn({ ...BID, amount: 74000 })).toBe("kept");
    first.answer.resolve(jsonResponse(201, { ...KEPT, handle: "e".repeat(43) }));
    expect(await earlier).toBe("superseded");
    expect(waitingReturn()?.handle).toBe(KEPT.handle);
  });

  it("refuses a handle that does not look like one", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(jsonResponse(201, { ...KEPT, handle: "../x" }));
    expect(await rememberReturn(BID)).toBe("failed");
    expect(waitingReturn()).toBeNull();
  });
});

const SECURITY_ERROR = () => new DOMException("The operation is insecure.", "SecurityError");

/** The tab's storage as a privacy setting or an embedded browser may leave it. */
const BLOCKED_STORAGE = {
  "a denied store": () =>
    vi.spyOn(window, "sessionStorage", "get").mockImplementation(() => {
      throw SECURITY_ERROR();
    }),
  "a throwing write": () =>
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new DOMException("The quota has been exceeded.", "QuotaExceededError");
    }),
  "a write silently discarded": () => vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {}),
  "a throwing read": () =>
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
      throw SECURITY_ERROR();
    }),
};

describe("unusable tab storage", () => {
  it.each(Object.entries(BLOCKED_STORAGE))(
    "treats a save the tab cannot read back as failed, after %s",
    async (_case, block) => {
      keepAnswer();
      block();
      expect(await rememberReturn(BID)).toBe("failed");
      expect(waitingReturn()).toBeNull();
      expect(pendingReturn()).toBeNull();
      expect(redeemReturn("bid", CAR, "u-1")).toBeNull();
    },
  );

  it.each(Object.entries(BLOCKED_STORAGE))("never throws on sign-out or leaving a page, with %s", (_case, block) => {
    storePointer();
    block();
    expect(() => forgetReturn()).not.toThrow();
    expect(() => leaveReturnPage("/")).not.toThrow();
    expect(() => cancelReturnSave()).not.toThrow();
  });

  it("drops a pointer on sign-out even when the tab refuses to remove it", () => {
    storePointer();
    vi.spyOn(Storage.prototype, "removeItem").mockImplementation(() => {
      throw SECURITY_ERROR();
    });
    expect(() => forgetReturn()).not.toThrow();
    expect(waitingReturn()).toBeNull();
    expect(redeemReturn("bid", CAR, "u-1")).toBeNull();
  });

  it("drops an expired pointer when the tab refuses both to remove and to overwrite it", () => {
    storePointer();
    vi.spyOn(Storage.prototype, "removeItem").mockImplementation(() => {
      throw SECURITY_ERROR();
    });
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw SECURITY_ERROR();
    });
    vi.setSystemTime(Date.parse(KEPT.expires_at));
    expect(pendingReturn()).toBeNull();
    expect(waitingReturn()).toBeNull();
    expect(redeemReturn("bid", CAR, "u-1")).toBeNull();
  });

  it("redeems once even when the tab cannot remove the pointer it redeemed", async () => {
    storePointer();
    vi.spyOn(Storage.prototype, "removeItem").mockImplementation(() => {
      throw SECURITY_ERROR();
    });
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw SECURITY_ERROR();
    });
    vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(jsonResponse(200, INTENT));
    const redemption = redeemReturn("bid", CAR, "u-1")!;
    expect(await redemption.result).toEqual({ kind: "intent", intent: INTENT });
    expect(redemption.settle()).toBe(true);
    expect(redeemReturn("bid", CAR, "u-1")).toBeNull();
  });

  it("keeps the next action once the tab's storage works again", async () => {
    const denied = BLOCKED_STORAGE["a throwing write"]();
    keepAnswer();
    expect(await rememberReturn(BID)).toBe("failed");
    denied.mockRestore();
    keepAnswer();
    expect(await rememberReturn(BID)).toBe("kept");
    expect(waitingReturn()).toEqual(POINTER);
  });
});

const REDEEM_URL = "/api/listing/sessions/return-intents/redeem";

function redemptionRequests(fetchMock: { mock: { calls: unknown[][] } }): number {
  return fetchMock.mock.calls.filter(([input]) => input === REDEEM_URL).length;
}

/** Storage that fails only while the pointer is being dropped, then works again. */
const FAILING_WHILE_DROPPED = {
  "a removal silently ignored": () => [vi.spyOn(Storage.prototype, "removeItem").mockImplementation(() => {})],
  "a read that throws": () => [
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
      throw SECURITY_ERROR();
    }),
  ],
  "a denied store": () => [
    vi.spyOn(window, "sessionStorage", "get").mockImplementation(() => {
      throw SECURITY_ERROR();
    }),
  ],
  "a removal ignored and an overwrite refused": () => [
    vi.spyOn(Storage.prototype, "removeItem").mockImplementation(() => {}),
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw SECURITY_ERROR();
    }),
  ],
};

describe("a dropped pointer after storage recovers", () => {
  it("never brings back a save that could not be read back", async () => {
    const fetchMock = keepAnswer();
    const reads = BLOCKED_STORAGE["a throwing read"]();
    expect(await rememberReturn(BID)).toBe("failed");
    reads.mockRestore();
    expect(waitingReturn()).toBeNull();
    expect(pendingReturn()).toBeNull();
    expect(redeemReturn("bid", CAR, "u-1")).toBeNull();
    forgetReturn(); // "Sign in without it"
    expect(waitingReturn()).toBeNull();
    expect(redeemReturn("bid", CAR, "u-1")).toBeNull();
    expect(redemptionRequests(fetchMock)).toBe(0);
  });

  it.each(Object.entries(FAILING_WHILE_DROPPED))(
    "keeps a pointer dropped on sign-out unusable after %s",
    async (_case, fail) => {
      const fetchMock = keepAnswer();
      expect(await rememberReturn(BID)).toBe("kept");
      const failures = fail();
      forgetReturn();
      failures.forEach((failure) => failure.mockRestore());
      expect(waitingReturn()).toBeNull();
      expect(pendingReturn()).toBeNull();
      expect(redeemReturn("bid", CAR, "u-1")).toBeNull();
      expect(redemptionRequests(fetchMock)).toBe(0);
    },
  );

  it("keeps and redeems a fresh pointer on retry after a save that could not be read back", async () => {
    const fetchMock = keepAnswer();
    const reads = BLOCKED_STORAGE["a throwing read"]();
    expect(await rememberReturn(BID)).toBe("failed");
    reads.mockRestore();
    const fresh = { ...KEPT, handle: "f".repeat(43) };
    fetchMock.mockResolvedValueOnce(jsonResponse(201, fresh));
    expect(await rememberReturn(BID)).toBe("kept");
    expect(waitingReturn()).toEqual({ ...POINTER, handle: fresh.handle });
    fetchMock.mockResolvedValueOnce(jsonResponse(200, INTENT));
    expect(await redeemReturn("bid", CAR, "u-1")!.result).toEqual({ kind: "intent", intent: INTENT });
    expect(fetchMock).toHaveBeenLastCalledWith(
      REDEEM_URL,
      expect.objectContaining({ body: JSON.stringify({ handle: fresh.handle }) }),
    );
    expect(redemptionRequests(fetchMock)).toBe(1);
  });

  it("still redeems a kept pointer after an ordinary reload", async () => {
    keepAnswer();
    expect(await rememberReturn(BID)).toBe("kept");
    vi.resetModules(); // a reload: the tab's storage stays, the page's memory goes
    const reloaded = await import("./return-intent");
    const fetchMock = vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(jsonResponse(200, INTENT));
    expect(reloaded.waitingReturn()).toEqual(POINTER);
    expect(await reloaded.redeemReturn("bid", CAR, "u-1")!.result).toEqual({ kind: "intent", intent: INTENT });
    expect(redemptionRequests(fetchMock)).toBe(1);
  });
});

describe("pendingReturn and waitingReturn", () => {
  it("keep an expired pointer for its page to explain, but pendingReturn drops it", () => {
    storePointer();
    expect(pendingReturn(NOW)?.handle).toBe(KEPT.handle);
    vi.setSystemTime(Date.parse(KEPT.expires_at));
    expect(waitingReturn()?.handle).toBe(KEPT.handle);
    expect(pendingReturn()).toBeNull();
    expect(window.sessionStorage.getItem("turbobid.return")).toBeNull();
  });

  it.each([
    ["damaged JSON", "{not json"],
    ["an outside destination", JSON.stringify({ ...POINTER, destination: "//evil.example" })],
    ["a destination that is not a car", JSON.stringify({ ...POINTER, destination: "/listings/../me" })],
    ["a car for Sell", JSON.stringify({ ...POINTER, action: "sell" })],
    ["home for a bid", JSON.stringify({ ...POINTER, destination: "/" })],
    ["an unknown action", JSON.stringify({ ...POINTER, action: "delete" })],
    ["an unknown language", JSON.stringify({ ...POINTER, locale: "fr" })],
    ["a short handle", JSON.stringify({ ...POINTER, handle: "h" })],
    ["no expiry", JSON.stringify({ ...POINTER, expiresAt: "soon" })],
  ])("drop a pointer with %s", (_case, raw) => {
    window.sessionStorage.setItem("turbobid.return", raw);
    expect(waitingReturn()).toBeNull();
    expect(window.sessionStorage.getItem("turbobid.return")).toBeNull();
  });
});

describe("redeemReturn", () => {
  it("redeems once for its own page, even when React asks twice", async () => {
    storePointer();
    const fetchMock = vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(jsonResponse(200, INTENT));
    const first = redeemReturn("bid", CAR, "u-1")!;
    const second = redeemReturn("bid", CAR, "u-1")!; // strict mode, or the page mounting again
    expect(second.result).toBe(first.result);
    expect(await second.result).toEqual({ kind: "intent", intent: INTENT });
    expect(second.settle()).toBe(true);
    expect(first.settle()).toBe(false);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(waitingReturn()).toBeNull();
  });

  it("leaves a pointer for another page alone", () => {
    storePointer();
    expect(redeemReturn("sell", "/", "u-1")).toBeNull();
    expect(redeemReturn("publish_question", CAR, "u-1")).toBeNull();
    expect(waitingReturn()?.handle).toBe(KEPT.handle);
  });

  it("reports an expired or used handle without bringing anything back", async () => {
    storePointer();
    vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(jsonResponse(410, { status: 410, code: "return_expired" }));
    expect(await redeemReturn("bid", CAR, "u-1")!.result).toEqual({ kind: "expired" });
  });

  it("reports a pointer past its ten minutes as expired without asking the server", async () => {
    storePointer();
    vi.setSystemTime(Date.parse(KEPT.expires_at) + 1);
    const fetchMock = vi.spyOn(globalThis, "fetch");
    expect(await redeemReturn("bid", CAR, "u-1")!.result).toEqual({ kind: "expired" });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("treats an answer that arrives after the ten minutes as expired", async () => {
    storePointer();
    const held = heldFetch();
    const redemption = redeemReturn("bid", CAR, "u-1")!;
    vi.setSystemTime(Date.parse(KEPT.expires_at));
    held.answer.resolve(jsonResponse(200, INTENT));
    expect(await redemption.result).toEqual({ kind: "expired" });
  });

  it.each([
    ["another car", { listing_id: "0b5e7a10-0000-4000-8000-00000000000b", destination: "/listings/0b5e7a10-0000-4000-8000-00000000000b" }],
    ["another language", { locale: "en" }],
    ["another action", { action: "publish_question", text: "hello" }],
    ["an outside destination", { destination: "https://evil.example" }],
    ["a destination that does not match its car", { listing_id: "0b5e7a10-0000-4000-8000-00000000000b" }],
  ])("shows nothing when the answer is for %s", async (_case, change) => {
    storePointer();
    vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(jsonResponse(200, { ...INTENT, ...change }));
    expect(await redeemReturn("bid", CAR, "u-1")!.result).toEqual({ kind: "expired" });
  });

  it("drops the attempt on sign-out, so a late answer is never claimed", async () => {
    storePointer();
    const held = heldFetch();
    const redemption = redeemReturn("bid", CAR, "u-1")!;
    forgetReturn();
    expect(held.aborted()).toBe(true);
    await redemption.result;
    expect(redemption.settle()).toBe(false);
  });

  it("abandons the attempt when the tab leaves its page, and a revisit does not redeem again", async () => {
    storePointer();
    const held = heldFetch();
    const abandoned = redeemReturn("bid", CAR, "u-1")!;
    leaveReturnPage(CAR); // still here: nothing changes
    expect(held.aborted()).toBe(false);
    leaveReturnPage("/");
    expect(held.aborted()).toBe(true);
    await abandoned.result;
    expect(abandoned.settle()).toBe(false);
    expect(redeemReturn("bid", CAR, "u-1")).toBeNull();
    expect(held.fetchMock).toHaveBeenCalledTimes(1);
  });

  it("holds an unclaimed answer for its page past its ten minutes only as expired", async () => {
    storePointer();
    vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(jsonResponse(200, INTENT));
    await redeemReturn("bid", CAR, "u-1")!.result; // answered while nobody claimed it
    vi.setSystemTime(Date.parse(KEPT.expires_at));
    const late = redeemReturn("bid", CAR, "u-1")!;
    expect(await late.result).toEqual({ kind: "expired" });
    expect(late.settle()).toBe(true);
  });

  it("leaves an attempt alone when another part of the page asks for another action", async () => {
    storePointer();
    const held = heldFetch();
    const bid = redeemReturn("bid", CAR, "u-1")!;
    expect(redeemReturn("publish_question", CAR, "u-1")).toBeNull();
    expect(redeemReturn("sell", "/", "u-1")).toBeNull();
    expect(held.aborted()).toBe(false);
    held.answer.resolve(jsonResponse(200, INTENT));
    expect(await bid.result).toEqual({ kind: "intent", intent: INTENT });
    expect(bid.settle()).toBe(true);
  });

  it("keeps one attempt: another account asking drops the first and finds nothing", async () => {
    storePointer();
    const held = heldFetch();
    const first = redeemReturn("bid", CAR, "u-1")!;
    expect(redeemReturn("bid", CAR, "u-2")).toBeNull();
    expect(held.aborted()).toBe(true);
    await first.result;
    expect(first.settle()).toBe(false);
  });

  it("drops a pending redemption when a newer action is kept", async () => {
    storePointer();
    const held = heldFetch();
    const pending = redeemReturn("bid", CAR, "u-1")!;
    keepAnswer();
    await rememberReturn({ action: "sell", locale: "en", text: "my car" });
    expect(held.aborted()).toBe(true);
    await pending.result;
    expect(pending.settle()).toBe(false);
  });
});
