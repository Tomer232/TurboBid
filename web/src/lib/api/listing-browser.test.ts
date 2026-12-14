import { afterEach, describe, expect, it, vi } from "vitest";
import { getCurrentSession } from "./listing-browser";

// 056 Demo B: the session check's `X-Google-Sign-In` header, read exactly as sent.

function sessionAnswer(google: string | null): Response {
  const headers = new Headers({ "Content-Type": "application/json" });
  if (google !== null) headers.set("X-Google-Sign-In", google);
  return new Response(JSON.stringify({ user: null }), { status: 200, headers });
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("getCurrentSession", () => {
  it.each([
    ["enabled", "enabled"],
    ["disabled", "disabled"],
    [null, "unknown"],
    ["", "unknown"],
    ["Enabled", "unknown"],
    ["true", "unknown"],
    ["enabled, disabled", "unknown"],
  ] as const)("reads the header %j as %s", async (header, expected) => {
    vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(sessionAnswer(header));
    expect(await getCurrentSession()).toEqual({ user: null, googleSignIn: expected });
  });
});
