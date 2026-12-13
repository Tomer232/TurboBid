import { afterEach, describe, expect, it, vi } from "vitest";
import { jsonResponse } from "../../test/render";
import { forgetReturn, pendingReturn, redeemReturn, rememberReturn, settleReturn } from "./return-intent";

// 056 Demo B, AUTH-2 and AUTH-3: the tab keeps only a pointer to the action waiting on the server.

const LISTING = "0b5e7a10-0000-4000-8000-00000000000a";
const BID = { action: "bid", locale: "he", listing_id: LISTING, amount: 73000 } as const;
const KEPT = { handle: "h".repeat(43), expires_at: "2026-12-14T10:10:00Z" };
const NOW = Date.parse("2026-12-14T10:00:00Z");

function keepAnswer() {
  return vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(jsonResponse(201, KEPT));
}

afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
  forgetReturn();
  settleReturn("bid", `/listings/${LISTING}`);
});

describe("rememberReturn", () => {
  it("keeps the details on the server and only a pointer in this tab", async () => {
    const fetchMock = keepAnswer();
    await rememberReturn(BID);
    expect(fetchMock).toHaveBeenCalledWith(
      "/api/listing/sessions/return-intents",
      expect.objectContaining({ method: "POST", body: JSON.stringify(BID) }),
    );
    const stored = window.sessionStorage.getItem("turbobid.return")!;
    expect(stored).not.toContain("73000");
    expect(JSON.parse(stored)).toEqual({
      handle: KEPT.handle,
      action: "bid",
      destination: `/listings/${LISTING}`,
      locale: "he",
      expiresAt: KEPT.expires_at,
    });
    expect(window.localStorage.length).toBe(0);
  });

  it("keeps nothing when the server refuses, so sign-in still works plainly", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(jsonResponse(409, { status: 409, code: "already_signed_in" }));
    await rememberReturn(BID);
    expect(pendingReturn(NOW)).toBeNull();
  });
});

describe("pendingReturn", () => {
  it("drops a pointer past its ten minutes", async () => {
    keepAnswer();
    await rememberReturn(BID);
    expect(pendingReturn(NOW)?.handle).toBe(KEPT.handle);
    expect(pendingReturn(Date.parse(KEPT.expires_at))).toBeNull();
    expect(window.sessionStorage.getItem("turbobid.return")).toBeNull();
  });

  it("drops a damaged pointer", () => {
    window.sessionStorage.setItem("turbobid.return", "{not json");
    expect(pendingReturn(NOW)).toBeNull();
    expect(window.sessionStorage.getItem("turbobid.return")).toBeNull();
  });
});

describe("redeemReturn", () => {
  it("redeems once for its own page, even when asked twice", async () => {
    vi.useFakeTimers({ now: NOW, toFake: ["Date"] });
    keepAnswer();
    await rememberReturn(BID);
    const intent = { ...BID, text: null, destination: `/listings/${LISTING}` };
    const fetchMock = vi.spyOn(globalThis, "fetch");
    fetchMock.mockClear().mockResolvedValueOnce(jsonResponse(200, intent));
    const first = redeemReturn("bid", `/listings/${LISTING}`);
    const second = redeemReturn("bid", `/listings/${LISTING}`);
    expect(second).toBe(first);
    expect(await first).toEqual({ kind: "intent", intent });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(pendingReturn()).toBeNull();
  });

  it("leaves a pointer for another page alone", async () => {
    vi.useFakeTimers({ now: NOW, toFake: ["Date"] });
    keepAnswer();
    await rememberReturn(BID);
    expect(redeemReturn("sell", "/")).toBeNull();
    expect(redeemReturn("publish_question", `/listings/${LISTING}`)).toBeNull();
    expect(pendingReturn()?.handle).toBe(KEPT.handle);
  });

  it("reports an expired or used handle without bringing anything back", async () => {
    vi.useFakeTimers({ now: NOW, toFake: ["Date"] });
    keepAnswer();
    await rememberReturn(BID);
    vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(jsonResponse(410, { status: 410, code: "return_expired" }));
    expect(await redeemReturn("bid", `/listings/${LISTING}`)).toEqual({ kind: "expired" });
  });
});
