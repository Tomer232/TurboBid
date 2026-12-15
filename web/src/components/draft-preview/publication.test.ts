import { describe, expect, it, vi } from "vitest";
import { ApiError } from "@/lib/api/request";
import type { ListingStatus, Problem } from "@/lib/api/types";
import { Publication, type PublicationCalls, type PublicationState } from "./publication";

const DRAFT_ID = "d1000000-0000-4000-8000-000000000001";

function problem(status: number, code: string, extra: Partial<Problem> & Record<string, unknown> = {}): ApiError {
  return new ApiError({ status, code, request_id: null, ...extra });
}

/** A listing-service stand-in: one draft that becomes one listing, whatever the retries. */
function server(statuses: ListingStatus[] = ["live"]) {
  let status: ListingStatus = "draft";
  let afterSubmit = [...statuses];
  const auctions = new Set<string>();
  const calls = {
    complete: vi.fn<PublicationCalls["complete"]>(async () => ({ kind: "listing", id: DRAFT_ID, status: "draft" })),
    submit: vi.fn(async (listingId: string) => {
      auctions.add(listingId);
      status = "checking";
    }),
    readStatus: vi.fn(async () => {
      if (status === "checking" && afterSubmit.length) status = afterSubmit.shift()!;
      return status;
    }),
    sleep: vi.fn(async () => {}),
  } satisfies PublicationCalls;
  return {
    calls,
    auctions,
    setStatus: (next: ListingStatus) => (status = next),
    setAfterSubmit: (next: ListingStatus[]) => (afterSubmit = next),
  };
}

function publication(calls: PublicationCalls) {
  const states: PublicationState[] = [];
  return { flow: new Publication(DRAFT_ID, (state) => states.push(state), calls), states };
}

describe("065E publication", () => {
  it("E2: sends nothing until Publish is pressed, then converts, submits and follows the checks to live", async () => {
    const { calls, auctions } = server(["checking", "live"]);
    const { flow, states } = publication(calls);
    expect(calls.complete).not.toHaveBeenCalled();
    expect(calls.submit).not.toHaveBeenCalled();
    await flow.publish(4);
    expect(calls.complete).toHaveBeenCalledWith(DRAFT_ID, expect.objectContaining({ expected_revision: 4 }));
    expect(auctions.size).toBe(1);
    expect(states.map((state) => state.kind)).toEqual(["converting", "submitting", "checking", "live"]);
    expect(flow.locked).toBe(true);
  });

  it("E2: a double click converts and submits once", async () => {
    const { calls } = server();
    const { flow } = publication(calls);
    await Promise.all([flow.publish(4), flow.publish(4)]);
    expect(calls.complete).toHaveBeenCalledTimes(1);
    expect(calls.submit).toHaveBeenCalledTimes(1);
  });

  it("E2: a stale revision asks for a fresh approval and converts nothing", async () => {
    const { calls } = server();
    calls.complete.mockRejectedValueOnce(problem(409, "draft_changed"));
    const { flow } = publication(calls);
    await flow.publish(4);
    expect(flow.state).toEqual({ kind: "changed" });
    expect(flow.locked).toBe(false);
    expect(calls.submit).not.toHaveBeenCalled();
  });

  it("E2: a lost conversion answer retries with the same operation, and a converted draft is not converted again", async () => {
    const { calls, auctions } = server();
    calls.complete.mockRejectedValueOnce(problem(0, "network_error"));
    const { flow } = publication(calls);
    await flow.publish(4);
    expect(flow.state).toMatchObject({ kind: "failed", listingId: null });
    // DF-5 returns 201 with the existing listing for the same operation ID.
    await flow.publish(4);
    const [first, second] = calls.complete.mock.calls.map(([, body]) => body.operation_id);
    expect(second).toBe(first);
    expect(auctions.size).toBe(1);
    expect(flow.state).toEqual({ kind: "live", listingId: DRAFT_ID });
  });

  it.each(["draft", "check_failed", "checking", "live", "closed"] as const)(
    "E2: another tab converted a newer revision to %s, so stale clicks can only read",
    async (status) => {
      const { calls, setStatus } = server();
      setStatus(status);
      const destination = { kind: "listing", id: DRAFT_ID, status };
      calls.complete.mockRejectedValueOnce(problem(409, "draft_converted", { destination }));
      const { flow } = publication(calls);
      await flow.publish(4);
      await flow.publish(4);
      expect(calls.submit).not.toHaveBeenCalled();
      expect(calls.complete).toHaveBeenCalledOnce();
      expect(flow.locked).toBe(true);
      expect(flow.state).toMatchObject({ kind: status === "checking" ? "live" : status, listingId: DRAFT_ID });
    },
  );

  it("keeps another operation read-only even when status cannot be refreshed", async () => {
    const { calls } = server();
    const destination = { kind: "listing", id: DRAFT_ID, status: "check_failed" };
    calls.complete.mockRejectedValueOnce(problem(409, "draft_converted", { destination }));
    calls.readStatus.mockRejectedValue(problem(0, "network_error"));
    const { flow } = publication(calls);
    await flow.publish(4);
    await flow.publish(4);
    expect(flow.state.kind).toBe("check_failed");
    expect(calls.submit).not.toHaveBeenCalled();
  });

  it("recovers a closed listing on a successful operation replay without submitting", async () => {
    const { calls } = server();
    calls.complete.mockRejectedValueOnce(problem(0, "network_error"));
    calls.complete.mockResolvedValueOnce({ kind: "listing", id: DRAFT_ID, status: "closed" });
    const { flow } = publication(calls);
    await flow.publish(4);
    await flow.publish(4);
    expect(flow.state.kind).toBe("closed");
    expect(calls.submit).not.toHaveBeenCalled();
  });

  it("reports closed on resume and on retry after a refused submit", async () => {
    const { calls, setStatus } = server();
    setStatus("closed");
    const { flow } = publication(calls);
    await flow.resume({ kind: "listing", id: DRAFT_ID, status: "closed" });
    expect(flow.state.kind).toBe("closed");
    const retry = publication(calls).flow;
    calls.submit.mockRejectedValueOnce(problem(409, "photo_review_pending"));
    await retry.publish(4);
    await retry.publish(4);
    expect(retry.state.kind).toBe("closed");
    expect(calls.readStatus).toHaveBeenCalledTimes(2); // Once each on resume and retry.
    expect(calls.submit).toHaveBeenCalledOnce();
  });

  it("E2: a lost submit answer is read back before any retry, so no second submit is sent", async () => {
    const { calls, setStatus } = server();
    calls.submit.mockImplementationOnce(async () => {
      setStatus("checking");
      throw problem(0, "network_error");
    });
    const { flow } = publication(calls);
    await flow.publish(4);
    expect(flow.state).toEqual({ kind: "live", listingId: DRAFT_ID });
    expect(calls.submit).toHaveBeenCalledTimes(1);
  });

  it("E2: a pending photo refuses the submit, and the next click reads the status before submitting once", async () => {
    const { calls } = server();
    calls.submit.mockRejectedValueOnce(problem(409, "photo_review_pending"));
    const { flow } = publication(calls);
    await flow.publish(4);
    expect(flow.state).toMatchObject({ kind: "failed", listingId: DRAFT_ID, problem: { code: "photo_review_pending" } });
    expect(flow.locked).toBe(true);
    const readsBefore = calls.readStatus.mock.calls.length;
    await flow.publish(4);
    expect(calls.readStatus.mock.calls.length).toBeGreaterThan(readsBefore);
    expect(calls.complete).toHaveBeenCalledTimes(1);
    expect(calls.submit).toHaveBeenCalledTimes(2);
    expect(flow.state).toEqual({ kind: "live", listingId: DRAFT_ID });
  });

  it("E2: check_failed waits for the seller, and a retry submits the same listing", async () => {
    const { calls, auctions, setAfterSubmit } = server(["check_failed"]);
    const { flow } = publication(calls);
    await flow.publish(4);
    expect(flow.state).toEqual({ kind: "check_failed", listingId: DRAFT_ID });
    setAfterSubmit(["live"]);
    await flow.publish(4);
    expect(calls.complete).toHaveBeenCalledTimes(1);
    expect(calls.submit).toHaveBeenCalledTimes(2);
    expect(auctions).toEqual(new Set([DRAFT_ID]));
    expect(flow.state).toEqual({ kind: "live", listingId: DRAFT_ID });
  });

  it("resumes a converted draft without sending anything", async () => {
    const { calls, setStatus } = server();
    setStatus("draft");
    const { flow } = publication(calls);
    await flow.resume({ kind: "listing", id: DRAFT_ID, status: "draft" });
    await flow.publish(4);
    expect(flow.state).toEqual({ kind: "draft", listingId: DRAFT_ID });
    expect(calls.complete).not.toHaveBeenCalled();
    expect(calls.submit).not.toHaveBeenCalled();
  });

  it("stops waiting after the check budget and says the checks are slow", async () => {
    const { calls } = server([]);
    const { flow } = publication(calls);
    await flow.publish(4);
    expect(flow.state).toEqual({ kind: "checking", listingId: DRAFT_ID, slow: true });
  });
});
