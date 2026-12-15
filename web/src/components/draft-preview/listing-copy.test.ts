import { describe, expect, it, vi } from "vitest";
import { ApiError } from "@/lib/api/request";
import type { ListingTextOut } from "@/lib/api/types";
import { ListingCopy, type CopyRequest } from "./listing-copy";

const AUTOMATIC = { he: "מאזדה 3 2019", en: "Mazda 3 2019" };

function text(tag: string): ListingTextOut {
  return { title: { he: `כותרת ${tag}`, en: `Title ${tag}` }, description: { he: `תיאור ${tag}`, en: `About ${tag}` } };
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((done, fail) => {
    resolve = done;
    reject = fail;
  });
  return { promise, resolve, reject };
}

describe("065E listing copy", () => {
  it("writes once per relevant change and sends the current copy with an instruction", async () => {
    const write = vi.fn(async (request: CopyRequest) => text(request.edit ? "edited" : "first"));
    const copy = new ListingCopy(write, () => AUTOMATIC, () => {});
    expect(await copy.request("1234567", 81000)).toBe(true);
    expect(await copy.request("1234567", 81000)).toBe(false);
    await copy.request("1234567", 81000, "stress the safety systems");
    expect(write).toHaveBeenCalledTimes(2);
    expect(write.mock.calls[1][0]).toEqual({
      plate: "1234567",
      mileage: 81000,
      edit: { instruction: "stress the safety systems", current: text("first") },
    });
    expect(copy.current()).toEqual(text("edited"));
  });

  it("E1: drops a late answer to an older request", async () => {
    const first = deferred<ListingTextOut>();
    const second = deferred<ListingTextOut>();
    const write = vi.fn().mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);
    const copy = new ListingCopy(write, () => AUTOMATIC, () => {});
    const older = copy.request("1234567", 81000);
    const newer = copy.request("1234567", 82000);
    second.resolve(text("new"));
    await newer;
    first.resolve(text("old"));
    await older;
    expect(copy.current()).toEqual(text("new"));
    expect(copy.writing).toBe(false);
  });

  it("E1: keeps the factual fallback when writing fails, and asks again on the next try", async () => {
    const write = vi.fn().mockRejectedValueOnce(new ApiError({ status: 503, code: "text_unavailable", request_id: null }));
    write.mockResolvedValueOnce(text("retry"));
    const copy = new ListingCopy(write, () => AUTOMATIC, () => {});
    await copy.request("1234567", 81000);
    expect(copy.result).toMatchObject({ kind: "fallback", problem: { code: "text_unavailable" } });
    expect(copy.current()).toEqual({ title: AUTOMATIC, description: { he: "", en: "" } });
    expect(await copy.request("1234567", 81000)).toBe(true);
    expect(copy.current()).toEqual(text("retry"));
  });

  it("E1: a manual edit survives a new text in its language and field only", async () => {
    const write = vi.fn().mockResolvedValueOnce(text("first")).mockResolvedValueOnce(text("second"));
    const copy = new ListingCopy(write, () => AUTOMATIC, () => {});
    await copy.request("1234567", 81000);
    copy.editByHand("title", "he", "המאזדה של אבא");
    await copy.request("1234567", 81000, "stress the safety systems");
    expect(copy.current()).toEqual({
      title: { he: "המאזדה של אבא", en: "Title second" },
      description: text("second").description,
    });
    copy.editByHand("title", "he", null);
    expect(copy.current()?.title.he).toBe("כותרת second");
  });
});
