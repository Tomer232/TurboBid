import { describe, expect, it } from "vitest";
import { coalesced } from "./coalesced";

function deferredReads() {
  const pending: (() => void)[] = [];
  const read = () => new Promise<void>((resolve) => pending.push(resolve));
  return { read, pending };
}

describe("coalesced", () => {
  it("answers requests made during a read with exactly one read after it", async () => {
    const { read, pending } = deferredReads();
    const request = coalesced(read);
    const first = request();
    const second = request();
    const third = request();
    expect(pending).toHaveLength(1);
    expect(third).toBe(second);

    pending[0]();
    await first;
    await Promise.resolve();
    expect(pending).toHaveLength(2);
    pending[1]();
    await second;
    expect(pending).toHaveLength(2);
  });

  it("starts a fresh read once nothing is in flight", async () => {
    const { read, pending } = deferredReads();
    const request = coalesced(read);
    const first = request();
    pending[0]();
    await first;
    void request();
    expect(pending).toHaveLength(2);
  });
});
