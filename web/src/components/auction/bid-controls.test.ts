import { describe, expect, it } from "vitest";
import { bidBlock, isUnknownOutcome, outcomeNotice } from "./bid-controls";
import { unverified, type BidRecovery } from "./bid-recovery";

const CLEAR: BidRecovery = { status: "clear", viewerId: "u-1", listingId: "l-1", bidCount: 3 };
const holds = () => true;
const moved = () => false;

describe("056 Demo G: when bidding is off (B-6, B-13)", () => {
  it("is open for a viewer who is not leading, before the end and under the cap", () => {
    expect(bidBlock(false, 73_000, null)).toBeNull();
    expect(bidBlock(false, 73_000, "outbid")).toBeNull();
  });

  it("G2: the leader, the closing auction and a minimum above ₪5,000,000 cannot bid", () => {
    expect(bidBlock(false, 73_000, "leading")).toBe("leading");
    expect(bidBlock(true, 73_000, null)).toBe("closing");
    expect(bidBlock(false, 5_000_500, "outbid")).toBe("capped");
  });

  it("a minimum of exactly ₪5,000,000 can still be bid", () => {
    expect(bidBlock(false, 5_000_000, null)).toBeNull();
  });

  it("closing wins over capped, and both over leading", () => {
    expect(bidBlock(true, 5_000_500, "leading")).toBe("closing");
    expect(bidBlock(false, 5_000_500, "leading")).toBe("capped");
  });
});

describe("G2 lost 201: which failures leave the outcome unknown", () => {
  it.each([
    ["no answer", { status: 0, code: "network_error", request_id: null }],
    ["a server error", { status: 503, code: "service_unavailable", request_id: "r" }],
    ["a gateway timeout page", { status: 504, code: "unknown", request_id: null }],
    ["a 4xx that is not a problem", { status: 404, code: "unknown", request_id: null }],
  ])("%s is unknown", (_, problem) => {
    expect(isUnknownOutcome(problem)).toBe(true);
  });

  it.each([
    ["bid_too_low", 409],
    ["bid_too_high", 422],
    ["own_listing", 403],
    ["not_authenticated", 401],
    ["auction_closed", 409],
  ])("a structured %s is a known rejection", (code, status) => {
    expect(isUnknownOutcome({ status, code, request_id: "r" })).toBe(false);
  });
});

describe("G2: what the form does with an outcome check", () => {
  it("no check: normal", () => {
    expect(outcomeNotice(null, holds, 3)).toEqual({ notice: null, blocksBidding: false });
  });

  it("checking and unverified block, whatever the auction does", () => {
    expect(outcomeNotice("checking", holds, 3)).toEqual({ notice: "checking", blocksBidding: true });
    expect(outcomeNotice(unverified("failed"), holds, 9)).toEqual({ notice: "unverified", blocksBidding: true });
  });

  it("clear allows a fresh attempt only while canBidAfter holds; then the normal path takes over", () => {
    expect(outcomeNotice(CLEAR, holds, 3)).toEqual({ notice: "clear", blocksBidding: false });
    expect(outcomeNotice(CLEAR, moved, 4)).toEqual({ notice: null, blocksBidding: false });
  });

  it("leading blocks until another bid moves the count", () => {
    const leading: BidRecovery = { ...CLEAR, status: "leading" };
    expect(outcomeNotice(leading, holds, 3).blocksBidding).toBe(true);
    expect(outcomeNotice(leading, holds, 4).blocksBidding).toBe(false);
  });

  it("closed always blocks", () => {
    expect(outcomeNotice({ ...CLEAR, status: "closed" }, holds, 5).blocksBidding).toBe(true);
  });
});
