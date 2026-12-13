import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { jsonResponse, renderInApp } from "../../../test/render";
import { forgetReturn, rememberReturn } from "@/lib/return-intent";
import { SignInForm } from "./SignInForm";

// 056 Demo B, AUTH-2 and Demo L F8: which language a successful sign-in lands in.

const replace = vi.hoisted(() => vi.fn());
vi.mock("@/i18n/navigation", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/i18n/navigation")>()),
  useRouter: () => ({ replace, push: vi.fn(), refresh: vi.fn(), prefetch: vi.fn() }),
}));

const LISTING = "0b5e7a10-0000-4000-8000-00000000000a";
// The account was saved in Hebrew; the pages below are in English.
const HEBREW_ACCOUNT = { id: "u-1", display_name: "Noa", locale: "he", created_at: "2026-12-01T00:00:00Z" };

async function signInOnEnglishPage() {
  vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(jsonResponse(200, HEBREW_ACCOUNT));
  const { setUser } = renderInApp(<SignInForm nextPath="/?status=closed" />);
  await userEvent.type(screen.getByLabelText("Email"), "noa@example.test");
  await userEvent.type(screen.getByLabelText("Password"), "long-enough-password");
  await userEvent.click(screen.getByRole("button", { name: "Sign in" }));
  await waitFor(() => expect(setUser).toHaveBeenCalledWith(HEBREW_ACCOUNT));
}

afterEach(() => {
  vi.restoreAllMocks();
  replace.mockClear();
  forgetReturn();
});

describe("finishing a sign-in", () => {
  it("F8: a plain sign-in goes to the page it came from, in the account's language", async () => {
    await signInOnEnglishPage();
    expect(replace).toHaveBeenCalledWith("/?status=closed", { locale: "he" });
  });

  it("AUTH-2: a protected return goes back to its action in the language it started in", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
      jsonResponse(201, { handle: "h".repeat(43), expires_at: new Date(Date.now() + 600_000).toISOString() }),
    );
    await rememberReturn({ action: "bid", locale: "en", listing_id: LISTING, amount: 73000 });
    await signInOnEnglishPage();
    expect(replace).toHaveBeenCalledWith(`/listings/${LISTING}`, { locale: "en" });
  });
});
