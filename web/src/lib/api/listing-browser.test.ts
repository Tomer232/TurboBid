import { afterEach, describe, expect, it, vi } from "vitest";
import { deleteSellDraft, getCurrentSession } from "./listing-browser";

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

describe("deleteSellDraft (PD-4)", () => {
  const DRAFT_ID = "d1000000-0000-4000-8000-000000000001";
  const OPERATION_ID = "a1000000-0000-4000-8000-000000000002";

  it("sends DELETE with the expected revision and operation ID in the query and answers nothing on 204", async () => {
    const fetch = vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(new Response(null, { status: 204 }));
    await expect(deleteSellDraft(DRAFT_ID, 3, OPERATION_ID)).resolves.toBeUndefined();
    const [url, init] = fetch.mock.calls[0];
    expect(url).toBe(`/api/listing/sell/drafts/${DRAFT_ID}?expected_revision=3&operation_id=${OPERATION_ID}`);
    expect(init?.method).toBe("DELETE");
  });

  it("throws the problem with its fields, as a stale revision answers", async () => {
    const body = { status: 409, code: "draft_changed", request_id: "r-1", revision: 4 };
    vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(new Response(JSON.stringify(body), { status: 409 }));
    await expect(deleteSellDraft(DRAFT_ID, 3, OPERATION_ID)).rejects.toMatchObject({ problem: body });
  });
});
