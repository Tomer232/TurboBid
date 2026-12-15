import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { redeemReturnIntent } from "@/lib/api/listing-browser";
import { forgetReturn, redeemReturn, waitingReturn } from "./return-intent";

vi.mock("@/lib/api/listing-browser", () => ({ keepReturnIntent: vi.fn(), redeemReturnIntent: vi.fn() }));

/** 065J: a kept bid has one claimant on the car's page: the conversation for a bid it kept, the
 * page's own bid bar for every other, pointers from before origins included. */

const LISTING = "00000000-0000-4000-8000-000000000002";
const DESTINATION = `/listings/${LISTING}`;

function keep(origin?: "page" | "chat") {
  const pointer = { handle: "h".repeat(43), action: "bid", destination: DESTINATION, locale: "en", expiresAt: "2999-01-01T00:00:00Z" };
  sessionStorage.setItem("turbobid.return", JSON.stringify(origin === undefined ? pointer : { ...pointer, origin }));
}

beforeEach(() => {
  vi.mocked(redeemReturnIntent).mockReturnValue(new Promise(() => {}));
});

afterEach(() => {
  forgetReturn();
});

describe("065J: who takes a kept bid back", () => {
  it("gives a conversation's bid to the conversation, never to the page's bar", () => {
    keep("chat");
    expect(redeemReturn("bid", DESTINATION, "buyer-1")).toBeNull();
    expect(waitingReturn()?.origin).toBe("chat");
    expect(redeemReturn("bid", DESTINATION, "buyer-1", "chat")).not.toBeNull();
    expect(redeemReturnIntent).toHaveBeenCalledTimes(1);
  });

  it.each([undefined, "page" as const])("gives the bar's bid (origin %s) to the bar, never to the conversation", (origin) => {
    keep(origin);
    expect(redeemReturn("bid", DESTINATION, "buyer-1", "chat")).toBeNull();
    expect(redeemReturn("bid", DESTINATION, "buyer-1")).not.toBeNull();
  });

  it("drops a pointer with an origin it does not know", () => {
    sessionStorage.setItem(
      "turbobid.return",
      JSON.stringify({ handle: "h".repeat(43), origin: "other", action: "bid", destination: DESTINATION, locale: "en", expiresAt: "2999-01-01T00:00:00Z" }),
    );
    expect(waitingReturn()).toBeNull();
  });
});
