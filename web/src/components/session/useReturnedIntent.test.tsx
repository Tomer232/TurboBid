import { act, render } from "@testing-library/react";
import { StrictMode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { UserOut } from "@/lib/api/types";
import { forgetReturn, leaveReturnPage } from "@/lib/return-intent";
import { jsonResponse } from "../../../test/render";
import { SessionContext } from "./SessionProvider";
import { useReturnedIntent } from "./useReturnedIntent";

// 056 Demo B, AUTH-2 and AUTH-3: a kept action reaches its page once, for the account that
// signed in, and leaves the page with that account.

const LISTING = "0b5e7a10-0000-4000-8000-00000000000a";
const CAR = `/listings/${LISTING}`;
const POINTER = { handle: "h".repeat(43), action: "publish_question", destination: CAR, locale: "en", expiresAt: "2999-01-01T00:00:00Z" };
const INTENT = { action: "publish_question", locale: "en", destination: CAR, listing_id: LISTING, amount: null, text: "Was the clutch replaced?" };
const NOA: UserOut = { id: "u-noa", display_name: "Noa", locale: "en" };
const DAN: UserOut = { id: "u-dan", display_name: "Dan", locale: "en" };

interface Props {
  user: UserOut | null;
  destination: string;
}

function setup(initial: Props, { strict = false } = {}) {
  const onReturned = vi.fn();
  const onOwnerLeft = vi.fn();
  const keptInline: { forAccount: (userId: string) => void } = { forAccount: () => {} };
  function Page({ destination }: { destination: string }) {
    keptInline.forAccount = useReturnedIntent("publish_question", destination, { onReturned, onOwnerLeft });
    return null;
  }
  function tree({ user, destination }: Props) {
    const page = (
      <SessionContext.Provider value={{ user, setUser: vi.fn() }}>
        <Page destination={destination} />
      </SessionContext.Provider>
    );
    return strict ? <StrictMode>{page}</StrictMode> : page;
  }
  const view = render(tree(initial));
  return {
    unmount: view.unmount,
    rerender: (next: Props) => view.rerender(tree(next)),
    onReturned,
    onOwnerLeft,
    keptInline,
  };
}

/** The redemption answers only when the test says. */
function heldRedemption() {
  const answer = Promise.withResolvers<Response>();
  const fetchMock = vi.spyOn(globalThis, "fetch").mockImplementation((_input, init) => {
    init?.signal?.addEventListener("abort", () => answer.reject(new DOMException("aborted", "AbortError")));
    return answer.promise;
  });
  return { fetchMock, answer };
}

beforeEach(() => {
  sessionStorage.setItem("turbobid.return", JSON.stringify(POINTER));
});

afterEach(() => {
  vi.restoreAllMocks();
  forgetReturn();
});

describe("useReturnedIntent", () => {
  it("redeems once and hands the action back once under strict mode", async () => {
    const fetchMock = vi.spyOn(globalThis, "fetch").mockResolvedValue(jsonResponse(200, INTENT));
    const { onReturned } = setup({ user: NOA, destination: CAR }, { strict: true });
    await act(async () => {});
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(onReturned).toHaveBeenCalledTimes(1);
    expect(onReturned).toHaveBeenCalledWith({ kind: "intent", intent: INTENT }, NOA.id);
  });

  it("waits for a signed-in user before redeeming", async () => {
    const fetchMock = vi.spyOn(globalThis, "fetch");
    setup({ user: null, destination: CAR });
    await act(async () => {});
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("ignores a slow answer when the user signed out meanwhile", async () => {
    const { answer } = heldRedemption();
    const { rerender, onReturned, onOwnerLeft } = setup({ user: NOA, destination: CAR });
    act(() => rerender({ user: null, destination: CAR }));
    await act(async () => answer.resolve(jsonResponse(200, INTENT)));
    expect(onReturned).not.toHaveBeenCalled();
    expect(onOwnerLeft).not.toHaveBeenCalled();
  });

  it("never gives one account's action to another that signed in before the answer", async () => {
    const { answer, fetchMock } = heldRedemption();
    const { rerender, onReturned } = setup({ user: NOA, destination: CAR });
    act(() => rerender({ user: DAN, destination: CAR }));
    await act(async () => answer.resolve(jsonResponse(200, INTENT)));
    expect(onReturned).not.toHaveBeenCalled();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("clears what it put back when its account leaves", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(jsonResponse(200, INTENT));
    const { rerender, onReturned, onOwnerLeft } = setup({ user: NOA, destination: CAR });
    await act(async () => {});
    expect(onReturned).toHaveBeenCalledTimes(1);
    act(() => rerender({ user: DAN, destination: CAR }));
    expect(onOwnerLeft).toHaveBeenCalledTimes(1);
    act(() => rerender({ user: null, destination: CAR }));
    expect(onOwnerLeft).toHaveBeenCalledTimes(1);
  });

  it("clears what it put back when the same component moves to another page", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(jsonResponse(200, INTENT));
    const { rerender, onOwnerLeft } = setup({ user: NOA, destination: CAR });
    await act(async () => {});
    act(() => rerender({ user: NOA, destination: "/listings/0b5e7a10-0000-4000-8000-00000000000b" }));
    expect(onOwnerLeft).toHaveBeenCalledTimes(1);
  });

  it("hands the action to the page when it mounts again before the answer", async () => {
    const { answer, fetchMock } = heldRedemption();
    const first = setup({ user: NOA, destination: CAR });
    first.unmount();
    const again = setup({ user: NOA, destination: CAR });
    await act(async () => answer.resolve(jsonResponse(200, INTENT)));
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(first.onReturned).not.toHaveBeenCalled();
    expect(again.onReturned).toHaveBeenCalledTimes(1);
  });

  it("drops a redemption when the tab leaves the page; a revisit of the same car brings nothing", async () => {
    const { answer, fetchMock } = heldRedemption();
    const first = setup({ user: NOA, destination: CAR });
    first.unmount();
    leaveReturnPage("/");
    const revisit = setup({ user: NOA, destination: CAR });
    await act(async () => answer.resolve(jsonResponse(200, INTENT)));
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(first.onReturned).not.toHaveBeenCalled();
    expect(revisit.onReturned).not.toHaveBeenCalled();
  });

  it("clears a draft kept through an inline sign-in when that account signs out, with no redemption", async () => {
    sessionStorage.clear();
    const fetchMock = vi.spyOn(globalThis, "fetch");
    const { rerender, onOwnerLeft, keptInline } = setup({ user: null, destination: CAR });
    act(() => keptInline.forAccount(NOA.id));
    act(() => rerender({ user: NOA, destination: CAR }));
    await act(async () => {});
    expect(onOwnerLeft).not.toHaveBeenCalled();
    act(() => rerender({ user: null, destination: CAR }));
    expect(onOwnerLeft).toHaveBeenCalledTimes(1);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("clears a draft kept through an inline sign-in when another account takes over", () => {
    sessionStorage.clear();
    const { rerender, onOwnerLeft, keptInline } = setup({ user: null, destination: CAR });
    act(() => keptInline.forAccount(NOA.id));
    act(() => rerender({ user: NOA, destination: CAR }));
    act(() => rerender({ user: DAN, destination: CAR }));
    expect(onOwnerLeft).toHaveBeenCalledTimes(1);
  });
});
