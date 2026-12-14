import { act, fireEvent, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { forgetReturn, RETURN_SAVE_TIMEOUT_MS, waitingReturn } from "@/lib/return-intent";
import { jsonResponse, renderInApp } from "../../../test/render";
import { ReturnLink } from "./ReturnLink";

// 056 Demo B, AUTH-2 and AUTH-3: the action is kept before the sign-in page opens; if it cannot
// be kept, the page stays with the draft and offers a way forward.

const push = vi.hoisted(() => vi.fn());
vi.mock("@/i18n/navigation", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/i18n/navigation")>()),
  useRouter: () => ({ replace: vi.fn(), push, refresh: vi.fn(), prefetch: vi.fn() }),
}));

const LISTING = "0b5e7a10-0000-4000-8000-00000000000a";
const QUESTION = { action: "publish_question", locale: "en", listing_id: LISTING, text: "Was the clutch replaced?" } as const;
const KEPT = { handle: "h".repeat(43), expires_at: "2999-01-01T00:00:00Z" };

function renderLink() {
  return renderInApp(
    <ReturnLink intent={QUESTION} next={`/listings/${LISTING}`}>
      Sign in to ask a question
    </ReturnLink>,
  );
}

const settle = () => act(() => vi.advanceTimersByTimeAsync(0));

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  push.mockReset();
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
  forgetReturn();
});

describe("ReturnLink", () => {
  it("keeps the action, then opens the sign-in page with only the page to return to", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(jsonResponse(201, KEPT));
    renderLink();
    fireEvent.click(screen.getByRole("link", { name: "Sign in to ask a question" }));
    await settle();
    expect(push).toHaveBeenCalledWith({ pathname: "/sign-in", query: { next: `/listings/${LISTING}` } });
    expect(waitingReturn()?.handle).toBe(KEPT.handle);
  });

  it("stays on the page when the action cannot be kept, and offers to try again or go on without it", async () => {
    const fetchMock = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(jsonResponse(503, { status: 503, code: "service_unavailable" }))
      .mockResolvedValueOnce(jsonResponse(201, KEPT));
    renderLink();
    fireEvent.click(screen.getByRole("link", { name: "Sign in to ask a question" }));
    await settle();
    expect(push).not.toHaveBeenCalled();
    const alert = screen.getByTestId("return-save-failed");
    expect(alert).toHaveTextContent("We couldn't keep this for after you sign in. What you entered is still here.");
    expect(screen.getByRole("link", { name: "Sign in without it" })).toHaveAttribute(
      "href",
      `/en/sign-in?next=${encodeURIComponent(`/listings/${LISTING}`)}`,
    );
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    await settle();
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(push).toHaveBeenCalledTimes(1);
  });

  it("stays with the draft when the server kept it but this tab cannot store its pointer", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(jsonResponse(201, KEPT));
    vi.spyOn(window, "sessionStorage", "get").mockImplementation(() => {
      throw new DOMException("The operation is insecure.", "SecurityError");
    });
    renderLink();
    fireEvent.click(screen.getByRole("link", { name: "Sign in to ask a question" }));
    await settle();
    expect(push).not.toHaveBeenCalled();
    expect(screen.getByTestId("return-save-failed")).toHaveTextContent("What you entered is still here.");
    expect(screen.getByRole("button", { name: "Try again" })).toBeVisible();
    expect(screen.getByRole("link", { name: "Sign in without it" })).toBeVisible();
  });

  it("gives up a save with no answer after ten seconds and shows the same way forward", async () => {
    vi.spyOn(globalThis, "fetch").mockImplementationOnce(
      (_input, init) =>
        new Promise<Response>((_resolve, reject) =>
          init?.signal?.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError"))),
        ),
    );
    renderLink();
    fireEvent.click(screen.getByRole("link", { name: "Sign in to ask a question" }));
    await act(() => vi.advanceTimersByTimeAsync(RETURN_SAVE_TIMEOUT_MS - 1));
    expect(screen.queryByTestId("return-save-failed")).toBeNull();
    await act(() => vi.advanceTimersByTimeAsync(1));
    expect(screen.getByTestId("return-save-failed")).toBeInTheDocument();
    expect(push).not.toHaveBeenCalled();
    expect(waitingReturn()).toBeNull();
  });

  it("sends one save for repeated clicks and keeps nothing when it answers after the page is gone", async () => {
    const answer = Promise.withResolvers<Response>();
    const fetchMock = vi.spyOn(globalThis, "fetch").mockReturnValueOnce(answer.promise);
    const { unmount } = renderLink();
    const link = screen.getByRole("link", { name: "Sign in to ask a question" });
    fireEvent.click(link);
    fireEvent.click(link);
    unmount();
    await act(async () => answer.resolve(jsonResponse(201, KEPT)));
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(push).not.toHaveBeenCalled();
    expect(waitingReturn()).toBeNull();
  });
});
