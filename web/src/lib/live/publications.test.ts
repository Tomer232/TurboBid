import { describe, expect, it, vi } from "vitest";
import { ApiError } from "@/lib/api/request";
import { getRecentPublications } from "./publications";
import { listingLiveEvent } from "./testkit";

function answer(body: unknown, status = 200) {
  const headers = { "Content-Type": "application/json" };
  return vi
    .spyOn(globalThis, "fetch")
    .mockImplementation(async () => new Response(JSON.stringify(body), { status, headers }));
}

const page = {
  items: [listingLiveEvent()],
  cursor: "43",
  next_page_token: "41",
  reset: false,
  server_time: "2026-12-16T09:30:05Z",
};

describe("getRecentPublications (NEW-3)", () => {
  it("asks the same-origin route with the cursor or page token, uncached", async () => {
    const fetch = answer(page);
    const publications = await getRecentPublications({ since: "40", limit: 10 });
    expect(publications.items).toHaveLength(1);
    expect(fetch.mock.calls[0][0]).toBe("/api/listing/live/publications?since=40&limit=10");
    expect(fetch.mock.calls[0][1]).toMatchObject({ cache: "no-store" });

    await getRecentPublications({ pageToken: "41" });
    expect(fetch.mock.calls[1][0]).toBe("/api/listing/live/publications?page_token=41");
  });

  it("rejects a body that breaks the contract", async () => {
    answer({ items: [] });
    await expect(getRecentPublications()).rejects.toEqual(
      new ApiError({ status: 200, code: "invalid_response", request_id: null }),
    );
  });

  it("passes the API's problem on", async () => {
    answer({ status: 422, code: "validation_error", request_id: "r1" }, 422);
    await expect(getRecentPublications({ pageToken: "x" })).rejects.toMatchObject({
      problem: { code: "validation_error" },
    });
  });
});
