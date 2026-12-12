import { act, renderHook } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { getMe } from "@/lib/api/listing-browser";
import type { UserOut } from "@/lib/api/types";
import { SELLER } from "../../../test/fixtures.mjs";
import { SessionProvider, useSession } from "./SessionProvider";

vi.mock("@/lib/api/listing-browser", () => ({ getMe: vi.fn() }));

const seller: UserOut = { ...SELLER, locale: "he" };

describe("UI-4: the initial session read", () => {
  it("cannot undo sign-in when an earlier signed-out response arrives late", async () => {
    const initial = Promise.withResolvers<UserOut>();
    vi.mocked(getMe).mockReturnValueOnce(initial.promise);
    const { result } = renderHook(useSession, { wrapper: SessionProvider });
    expect(result.current.user).toBeUndefined();
    act(() => result.current.setUser(seller));
    await act(async () => initial.reject(new Error("not_authenticated")));
    expect(result.current.user).toEqual(seller);
  });

  it("cannot restore the previous user after sign-out", async () => {
    const initial = Promise.withResolvers<UserOut>();
    vi.mocked(getMe).mockReturnValueOnce(initial.promise);
    const { result } = renderHook(useSession, { wrapper: SessionProvider });
    act(() => result.current.setUser(null));
    await act(async () => initial.resolve(seller));
    expect(result.current.user).toBeNull();
  });
});
