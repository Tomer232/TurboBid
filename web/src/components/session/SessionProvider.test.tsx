import { act, renderHook, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { getCurrentSession } from "@/lib/api/listing-browser";
import { ApiError } from "@/lib/api/request";
import type { SessionCheck, UserOut } from "@/lib/api/types";
import { pendingReturn } from "@/lib/return-intent";
import { SELLER } from "../../../test/fixtures.mjs";
import { SessionProvider, useSession } from "./SessionProvider";

vi.mock("@/lib/api/listing-browser", () => ({ getCurrentSession: vi.fn() }));

const seller: UserOut = { ...SELLER, locale: "he" };
const POINTER = {
  handle: "h".repeat(43),
  action: "bid",
  destination: "/listings/0b5e7a10-0000-4000-8000-00000000000a",
  locale: "en",
  expiresAt: "2999-01-01T00:00:00Z",
};

beforeEach(() => {
  vi.mocked(getCurrentSession).mockReset();
  sessionStorage.clear();
});

describe("UI-4, ADR 015: the initial session check", () => {
  it("cannot undo sign-in when an earlier guest answer arrives late", async () => {
    const initial = Promise.withResolvers<SessionCheck>();
    vi.mocked(getCurrentSession).mockReturnValueOnce(initial.promise);
    const { result } = renderHook(useSession, { wrapper: SessionProvider });
    expect(result.current.user).toBeUndefined();
    act(() => result.current.setUser(seller));
    await act(async () => initial.resolve({ user: null, googleSignIn: "enabled" }));
    expect(result.current.user).toEqual(seller);
  });

  it("cannot restore the previous user after sign-out", async () => {
    const initial = Promise.withResolvers<SessionCheck>();
    vi.mocked(getCurrentSession).mockReturnValueOnce(initial.promise);
    const { result } = renderHook(useSession, { wrapper: SessionProvider });
    act(() => result.current.setUser(null));
    await act(async () => initial.resolve({ user: seller, googleSignIn: "enabled" }));
    expect(result.current.user).toBeNull();
  });

  it("asks once and reads a guest as null, without a 401", async () => {
    vi.mocked(getCurrentSession).mockResolvedValue({ user: null, googleSignIn: "unknown" });
    const { result, rerender } = renderHook(useSession, { wrapper: SessionProvider });
    await waitFor(() => expect(result.current.user).toBeNull());
    rerender();
    expect(getCurrentSession).toHaveBeenCalledTimes(1);
    expect(result.current.unavailable).toBe(false);
  });

  it("keeps a sign-in made while the check was in flight, and still learns whether Google is on", async () => {
    const initial = Promise.withResolvers<SessionCheck>();
    vi.mocked(getCurrentSession).mockReturnValueOnce(initial.promise);
    const { result } = renderHook(useSession, { wrapper: SessionProvider });
    expect(result.current.googleSignIn).toBeUndefined();
    act(() => result.current.setUser(seller));
    await act(async () => initial.resolve({ user: null, googleSignIn: "disabled" }));
    expect(result.current.user).toEqual(seller);
    expect(result.current.googleSignIn).toBe("disabled");
    act(() => result.current.setUser(null));
    expect(result.current.googleSignIn).toBe("disabled");
  });

  it("does not report a service outage as a guest", async () => {
    vi.mocked(getCurrentSession).mockRejectedValue(new ApiError({ status: 503, code: "unknown", request_id: null }));
    const { result } = renderHook(useSession, { wrapper: SessionProvider });
    await waitFor(() => expect(result.current.unavailable).toBe(true));
    expect(result.current.user).toBeUndefined();
  });
});

describe("056 Demo B: a kept action belongs to whoever chose it", () => {
  it("is dropped on sign-out and on a change of account, kept when a guest signs in", async () => {
    vi.mocked(getCurrentSession).mockResolvedValue({ user: null, googleSignIn: "unknown" });
    const { result } = renderHook(useSession, { wrapper: SessionProvider });
    await waitFor(() => expect(result.current.user).toBeNull());
    sessionStorage.setItem("turbobid.return", JSON.stringify(POINTER));
    act(() => result.current.setUser(seller));
    expect(pendingReturn()).not.toBeNull();
    act(() => result.current.setUser({ ...seller, id: "someone-else" }));
    expect(pendingReturn()).toBeNull();
    sessionStorage.setItem("turbobid.return", JSON.stringify(POINTER));
    act(() => result.current.setUser(null));
    expect(pendingReturn()).toBeNull();
  });
});
