import { screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { jsonResponse, renderInApp } from "../../../test/render";
import { SignUpPanel } from "./SignUpPanel";

// 056 Demo B, N-6: one confirmation-email notice before both ways to register.

const CHALLENGE = { challenge_id: "c-1", nonce: "n-1", client_id: "client", expires_at: "2026-12-14T10:10:00Z" };
const PAGES = [
  {
    locale: "en",
    emailLabel: "Email",
    notice: "We'll send a confirmation email from AWS Notifications. Click its link once to get TurboBid emails.",
  },
  {
    locale: "he",
    emailLabel: "אימייל",
    notice: "נשלח אליך מייל אישור מ-AWS Notifications. יש ללחוץ על הקישור שבו פעם אחת כדי לקבל מיילים מטורבוביד.",
  },
] as const;

/** A stand-in for Google's script that draws a plain button. */
function fakeGoogle() {
  window.google = {
    accounts: {
      id: {
        initialize: () => {},
        renderButton: (parent) => {
          const button = document.createElement("button");
          button.textContent = "Continue with Google";
          parent.append(button);
        },
      },
    },
  };
}

function follows(earlier: Element, later: Element): boolean {
  return Boolean(earlier.compareDocumentPosition(later) & Node.DOCUMENT_POSITION_FOLLOWING);
}

/** How many times the panel explains the confirmation email (its sender appears once in each). */
function confirmationExplanations(container: HTMLElement): number {
  return (container.textContent ?? "").split("AWS Notifications").length - 1;
}

afterEach(() => {
  vi.restoreAllMocks();
  delete window.google;
});

describe("sign-up panel (N-6)", () => {
  it.each(PAGES)("$locale: the notice comes before Google and the form, once", async ({ locale, emailLabel, notice }) => {
    fakeGoogle();
    vi.spyOn(globalThis, "fetch").mockResolvedValue(jsonResponse(201, CHALLENGE));
    const { container } = renderInApp(<SignUpPanel nextPath="/" />, { locale, googleSignIn: "enabled" });

    const google = await screen.findByRole("button", { name: "Continue with Google" });
    const noticeText = screen.getByText(notice);
    expect(noticeText).toBeVisible();
    expect(follows(noticeText, google)).toBe(true);
    expect(follows(noticeText, screen.getByLabelText(emailLabel))).toBe(true);
    expect(screen.getByLabelText(emailLabel)).toHaveAccessibleDescription(notice);
    expect(confirmationExplanations(container)).toBe(1);
  });

  it.each(PAGES)("$locale: with Google off the notice still precedes the form", ({ locale, emailLabel, notice }) => {
    const fetchMock = vi.spyOn(globalThis, "fetch");
    const { container } = renderInApp(<SignUpPanel nextPath="/" />, { locale, googleSignIn: "disabled" });

    expect(screen.queryByTestId("google-sign-in")).toBeNull();
    expect(screen.getByText(notice)).toBeVisible();
    expect(follows(screen.getByText(notice), screen.getByLabelText(emailLabel))).toBe(true);
    expect(screen.getByLabelText(emailLabel)).toHaveAccessibleDescription(notice);
    expect(confirmationExplanations(container)).toBe(1);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("keeps the notice when Google's challenge says it is unavailable", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(jsonResponse(503, { status: 503, code: "provider_unavailable" }));
    const { container } = renderInApp(<SignUpPanel nextPath="/" />, { googleSignIn: "enabled" });

    await waitFor(() => expect(screen.queryByTestId("google-sign-in")).toBeNull());
    expect(screen.getByText(PAGES[0].notice)).toBeVisible();
    expect(confirmationExplanations(container)).toBe(1);
  });

  it("keeps the notice once when Google fails", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(jsonResponse(500, { status: 500, code: "internal_error" }));
    const { container } = renderInApp(<SignUpPanel nextPath="/" />, { googleSignIn: "enabled" });

    expect(await screen.findByRole("button", { name: "Try Google again" })).toBeVisible();
    expect(follows(screen.getByText(PAGES[0].notice), screen.getByTestId("google-sign-in"))).toBe(true);
    expect(confirmationExplanations(container)).toBe(1);
  });
});
