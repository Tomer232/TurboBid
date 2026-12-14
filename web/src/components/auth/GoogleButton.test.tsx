import { act, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { SessionContext } from "@/components/session/SessionProvider";
import { jsonResponse, renderInApp } from "../../../test/render";
import { GoogleButton, SLOW_SIGN_IN_MS } from "./GoogleButton";

// 056 Demo B, AUTH-1 and AUTH-3: the button's states with Google Identity Services stubbed.

const CHALLENGE = { challenge_id: "c-1", nonce: "n-1", client_id: "client", expires_at: "2026-12-14T10:10:00Z" };
const USER = { id: "u-1", display_name: "Noa", locale: "he", created_at: "2026-12-01T00:00:00Z" } as const;
// The session check's `X-Google-Sign-In: enabled`: the only state in which Google starts.
const GOOGLE_ON = { googleSignIn: "enabled" } as const;

type Callback = (response: { credential?: string }) => void;

/** A stand-in for Google's script: renders a button that answers with a credential. */
function fakeGoogle() {
  const seen: { callback?: Callback; nonce?: string; locale?: string; initialized: number } = { initialized: 0 };
  window.google = {
    accounts: {
      id: {
        initialize: (config) =>
          Object.assign(seen, { callback: config.callback, nonce: config.nonce, initialized: seen.initialized + 1 }),
        renderButton: (parent, options) => {
          seen.locale = String(options.locale);
          const button = document.createElement("button");
          button.textContent = "Continue with Google";
          button.onclick = () => seen.callback?.({ credential: "id-token" });
          parent.append(button);
        },
      },
    },
  };
  return seen;
}

/** Records each script the button adds and fails it at once, so no load stays pending. */
function spyOnScriptLoads() {
  return vi.spyOn(document.head, "append").mockImplementation((script) => {
    queueMicrotask(() => (script as HTMLScriptElement).onerror?.(new Event("error")));
  });
}

/** Answers a held challenge and lets everything waiting on it run. */
async function answerLate(challenge: PromiseWithResolvers<Response>) {
  await act(async () => {
    challenge.resolve(jsonResponse(201, CHALLENGE));
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

/** A page whose session check said Google is on, until the test turns it off. */
function SwitchableGoogle() {
  const [googleSignIn, setGoogleSignIn] = useState<"enabled" | "disabled">("enabled");
  return (
    <SessionContext.Provider value={{ user: null, googleSignIn, setUser: vi.fn() }}>
      <button type="button" onClick={() => setGoogleSignIn("disabled")}>
        Turn Google off
      </button>
      <GoogleButton onSignedIn={vi.fn()} />
    </SessionContext.Provider>
  );
}

afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
  delete window.google;
});

describe("GoogleButton", () => {
  it("hides itself when its challenge says Google is unavailable", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
      jsonResponse(503, { status: 503, code: "provider_unavailable" }),
    );
    renderInApp(<GoogleButton onSignedIn={vi.fn()} withDivider />, GOOGLE_ON);
    await waitFor(() => expect(screen.queryByTestId("google-sign-in")).toBeNull());
    expect(screen.queryByText("or")).toBeNull();
  });

  it("starts its own challenge in the page's language and signs in with the credential", async () => {
    const google = fakeGoogle();
    const fetchMock = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(jsonResponse(201, CHALLENGE))
      .mockResolvedValueOnce(jsonResponse(200, USER));
    const onSignedIn = vi.fn();
    renderInApp(<GoogleButton onSignedIn={onSignedIn} />, { ...GOOGLE_ON, locale: "he" });
    await userEvent.click(await screen.findByRole("button", { name: "Continue with Google" }));
    await waitFor(() => expect(onSignedIn).toHaveBeenCalledWith(USER));
    expect(google).toMatchObject({ nonce: "n-1", locale: "he" });
    expect(fetchMock.mock.calls[0][1]?.body).toBe(JSON.stringify({ locale: "he", purpose: "sign_in" }));
    expect(fetchMock.mock.calls[1][0]).toBe("/api/listing/sessions/google");
    expect(fetchMock.mock.calls[1][1]?.body).toBe(
      JSON.stringify({ challenge_id: "c-1", credential: "id-token", locale: "he" }),
    );
  });

  it("links to the signed-in account when asked to", async () => {
    fakeGoogle();
    const fetchMock = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(jsonResponse(201, CHALLENGE))
      .mockResolvedValueOnce(jsonResponse(200, USER));
    renderInApp(<GoogleButton purpose="link" onSignedIn={vi.fn()} />, { ...GOOGLE_ON, user: USER });
    await userEvent.click(await screen.findByRole("button", { name: "Continue with Google" }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
    expect(fetchMock.mock.calls[1][0]).toBe("/api/listing/users/me/identities/google");
  });

  it("shows a refused credential and lets the user try again with a fresh challenge", async () => {
    fakeGoogle();
    const fetchMock = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(jsonResponse(201, CHALLENGE))
      .mockResolvedValueOnce(jsonResponse(401, { status: 401, code: "google_sign_in_failed" }))
      .mockResolvedValueOnce(jsonResponse(201, { ...CHALLENGE, challenge_id: "c-2" }));
    const onProblem = vi.fn();
    renderInApp(<GoogleButton onSignedIn={vi.fn()} onProblem={onProblem} />, GOOGLE_ON);
    await userEvent.click(await screen.findByRole("button", { name: "Continue with Google" }));
    expect(await screen.findByText("Google sign-in didn't work. Try again, or sign in with email.")).toBeVisible();
    expect(onProblem).toHaveBeenCalledWith(expect.objectContaining({ code: "google_sign_in_failed" }));
    await userEvent.click(screen.getByRole("button", { name: "Try Google again" }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(3));
  });

  it("offers a way out when Google's answer is slow", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    fakeGoogle();
    vi.spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(jsonResponse(201, CHALLENGE))
      .mockReturnValueOnce(new Promise<Response>(() => {}));
    renderInApp(<GoogleButton onSignedIn={vi.fn()} />, GOOGLE_ON);
    (await screen.findByRole("button", { name: "Continue with Google" })).click();
    expect(await screen.findByText("Signing in with Google…")).toBeVisible();
    await act(async () => {
      vi.advanceTimersByTime(SLOW_SIGN_IN_MS);
    });
    expect(screen.getByText("This is taking longer than usual. Try again, or sign in with email.")).toBeVisible();
    expect(screen.getByRole("button", { name: "Try Google again" })).toBeVisible();
  });

  it("says when Google cannot load, so email is the way in", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(jsonResponse(201, CHALLENGE));
    vi.spyOn(document.head, "append").mockImplementation((script) => {
      queueMicrotask(() => (script as HTMLScriptElement).onerror?.(new Event("error")));
    });
    renderInApp(<GoogleButton onSignedIn={vi.fn()} />, GOOGLE_ON);
    expect(await screen.findByText(/Google sign-in doesn't work in this browser/)).toBeVisible();
    expect(screen.getByRole("link", { name: "open this page in your browser" })).toHaveAttribute("target", "_blank");
  });

  it.each([
    ["the session check has not answered", { sessionPending: true }],
    ["the header is missing", { googleSignIn: "unknown" }],
    ["the header says Google is off", { googleSignIn: "disabled" }],
    ["the session check failed", { sessionPending: true, unavailable: true }],
    ["the session check failed after an enabled header", { googleSignIn: "enabled", sessionPending: true, unavailable: true }],
  ] as const)("asks for nothing, loads nothing and shows nothing when %s", async (_case, session) => {
    const fetchMock = vi.spyOn(globalThis, "fetch");
    const append = spyOnScriptLoads();
    const { container } = renderInApp(<GoogleButton onSignedIn={vi.fn()} withDivider />, session);
    await act(async () => {});
    expect(container).toBeEmptyDOMElement();
    expect(fetchMock).not.toHaveBeenCalled();
    expect(append).not.toHaveBeenCalled();
  });

  it("loads no script for a challenge that answers after Google was turned off", async () => {
    const challenge = Promise.withResolvers<Response>();
    vi.spyOn(globalThis, "fetch").mockReturnValueOnce(challenge.promise);
    const append = spyOnScriptLoads();
    renderInApp(<SwitchableGoogle />);
    await userEvent.click(screen.getByRole("button", { name: "Turn Google off" }));
    await answerLate(challenge);
    expect(append).not.toHaveBeenCalled();
    expect(screen.queryByTestId("google-sign-in")).toBeNull();
  });

  it("loads no script for a challenge that answers after the button is gone", async () => {
    const challenge = Promise.withResolvers<Response>();
    vi.spyOn(globalThis, "fetch").mockReturnValueOnce(challenge.promise);
    const append = spyOnScriptLoads();
    const { unmount } = renderInApp(<GoogleButton onSignedIn={vi.fn()} />, GOOGLE_ON);
    unmount();
    await answerLate(challenge);
    expect(append).not.toHaveBeenCalled();
  });

  it("starts when the session check says Google is on", async () => {
    fakeGoogle();
    vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(jsonResponse(201, CHALLENGE));
    renderInApp(<GoogleButton onSignedIn={vi.fn()} />, { googleSignIn: "enabled" });
    expect(await screen.findByRole("button", { name: "Continue with Google" })).toBeVisible();
  });

  it("offers a retry when the challenge is slow to start, and ignores the late one", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const google = fakeGoogle();
    const slowChallenge = Promise.withResolvers<Response>();
    const fetchMock = vi
      .spyOn(globalThis, "fetch")
      .mockReturnValueOnce(slowChallenge.promise)
      .mockResolvedValueOnce(jsonResponse(201, { ...CHALLENGE, challenge_id: "c-2", nonce: "n-2" }));
    renderInApp(<GoogleButton onSignedIn={vi.fn()} />, GOOGLE_ON);
    await act(async () => {
      vi.advanceTimersByTime(SLOW_SIGN_IN_MS);
    });
    expect(screen.getByText("This is taking longer than usual. Try again, or sign in with email.")).toBeVisible();
    await act(async () => screen.getByRole("button", { name: "Try Google again" }).click());
    expect(await screen.findByRole("button", { name: "Continue with Google" })).toBeVisible();
    await act(async () => slowChallenge.resolve(jsonResponse(201, CHALLENGE)));
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(google).toMatchObject({ nonce: "n-2", initialized: 1 });
  });

  it("sends Google's answer once, even when the callback repeats", async () => {
    const google = fakeGoogle();
    const fetchMock = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(jsonResponse(201, CHALLENGE))
      .mockResolvedValueOnce(jsonResponse(200, USER));
    const onSignedIn = vi.fn();
    renderInApp(<GoogleButton onSignedIn={onSignedIn} />, GOOGLE_ON);
    await screen.findByRole("button", { name: "Continue with Google" });
    await act(async () => {
      google.callback?.({ credential: "id-token" });
      google.callback?.({ credential: "id-token" });
    });
    await waitFor(() => expect(onSignedIn).toHaveBeenCalledTimes(1));
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("ignores a callback from an earlier attempt after a retry", async () => {
    const google = fakeGoogle();
    const fetchMock = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(jsonResponse(201, CHALLENGE))
      .mockResolvedValueOnce(jsonResponse(401, { status: 401, code: "google_sign_in_failed" }))
      .mockResolvedValueOnce(jsonResponse(201, { ...CHALLENGE, challenge_id: "c-2" }));
    renderInApp(<GoogleButton onSignedIn={vi.fn()} />, GOOGLE_ON);
    await screen.findByRole("button", { name: "Continue with Google" });
    const firstCallback = google.callback!;
    await act(async () => firstCallback({ credential: "id-token" }));
    await userEvent.click(await screen.findByRole("button", { name: "Try Google again" }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(3));
    await act(async () => firstCallback({ credential: "late-token" }));
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it.each([
    ["en", "New to TurboBid? We'll send one confirmation email from AWS Notifications. Click its link once to get TurboBid emails."],
    ["he", "חדשים בטורבוביד? נשלח אליך מייל אישור אחד מ-AWS Notifications. יש ללחוץ על הקישור שבו פעם אחת כדי לקבל מיילים מטורבוביד."],
  ] as const)("explains the one confirmation email before a /%s sign-in that may register", async (locale, notice) => {
    fakeGoogle();
    vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(jsonResponse(201, CHALLENGE));
    renderInApp(<GoogleButton onSignedIn={vi.fn()} />, { ...GOOGLE_ON, locale });
    const button = await screen.findByRole("button", { name: "Continue with Google" });
    const explained = screen.getByText(notice);
    expect(explained.compareDocumentPosition(button) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it("says nothing about a confirmation email when linking to the signed-in account", async () => {
    fakeGoogle();
    vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(jsonResponse(201, CHALLENGE));
    renderInApp(<GoogleButton purpose="link" onSignedIn={vi.fn()} />, { ...GOOGLE_ON, user: USER });
    await screen.findByRole("button", { name: "Continue with Google" });
    expect(screen.queryByText(/confirmation email/)).toBeNull();
  });

  it("leaves the notice to the page when the page already says it", async () => {
    fakeGoogle();
    vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(jsonResponse(201, CHALLENGE));
    renderInApp(<GoogleButton onSignedIn={vi.fn()} registrationNotice={false} />, GOOGLE_ON);
    await screen.findByRole("button", { name: "Continue with Google" });
    expect(screen.queryByText(/confirmation email/)).toBeNull();
  });
});
