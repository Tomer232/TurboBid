import { act, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { jsonResponse, renderInApp } from "../../../test/render";
import { GoogleButton, SLOW_SIGN_IN_MS } from "./GoogleButton";

// 056 Demo B, AUTH-1 and AUTH-3: the button's states with Google Identity Services stubbed.

const CHALLENGE = { challenge_id: "c-1", nonce: "n-1", client_id: "client", expires_at: "2026-12-14T10:10:00Z" };
const USER = { id: "u-1", display_name: "Noa", locale: "he", created_at: "2026-12-01T00:00:00Z" } as const;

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

afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
  delete window.google;
});

describe("GoogleButton", () => {
  it("is not shown at all while Google sign-in is off", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
      jsonResponse(503, { status: 503, code: "provider_unavailable" }),
    );
    renderInApp(<GoogleButton onSignedIn={vi.fn()} withDivider />);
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
    renderInApp(<GoogleButton onSignedIn={onSignedIn} />, { locale: "he" });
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
    renderInApp(<GoogleButton purpose="link" onSignedIn={vi.fn()} />, { user: USER });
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
    renderInApp(<GoogleButton onSignedIn={vi.fn()} onProblem={onProblem} />);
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
    renderInApp(<GoogleButton onSignedIn={vi.fn()} />);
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
    renderInApp(<GoogleButton onSignedIn={vi.fn()} />);
    expect(await screen.findByText(/Google sign-in doesn't work in this browser/)).toBeVisible();
    expect(screen.getByRole("link", { name: "open this page in your browser" })).toHaveAttribute("target", "_blank");
  });

  it("asks for nothing and loads nothing when the session check says Google is off", async () => {
    const fetchMock = vi.spyOn(globalThis, "fetch");
    const append = vi.spyOn(document.head, "append");
    renderInApp(<GoogleButton onSignedIn={vi.fn()} withDivider />, { googleSignIn: "disabled" });
    await act(async () => {});
    expect(screen.queryByTestId("google-sign-in")).toBeNull();
    expect(screen.queryByText("or")).toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
    expect(append).not.toHaveBeenCalled();
  });

  it("leaves only email when the session check failed", async () => {
    const fetchMock = vi.spyOn(globalThis, "fetch");
    renderInApp(<GoogleButton onSignedIn={vi.fn()} />, { sessionPending: true, unavailable: true });
    await act(async () => {});
    expect(screen.queryByTestId("google-sign-in")).toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("waits for the session check before asking for a challenge", async () => {
    const fetchMock = vi.spyOn(globalThis, "fetch");
    renderInApp(<GoogleButton onSignedIn={vi.fn()} />, { sessionPending: true });
    await act(async () => {});
    expect(fetchMock).not.toHaveBeenCalled();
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
    renderInApp(<GoogleButton onSignedIn={vi.fn()} />);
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
    renderInApp(<GoogleButton onSignedIn={onSignedIn} />);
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
    renderInApp(<GoogleButton onSignedIn={vi.fn()} />);
    await screen.findByRole("button", { name: "Continue with Google" });
    const firstCallback = google.callback!;
    await act(async () => firstCallback({ credential: "id-token" }));
    await userEvent.click(await screen.findByRole("button", { name: "Try Google again" }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(3));
    await act(async () => firstCallback({ credential: "late-token" }));
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });
});
