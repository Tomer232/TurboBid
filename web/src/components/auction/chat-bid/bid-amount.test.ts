import { describe, expect, it } from "vitest";
import { amountInBidWords, amountReply } from "./bid-amount";

describe("065J B-14: the amount in a bid turn, whole shekels only", () => {
  it.each([
    ["תציע 88000 על המיצובישי", 88_000],
    ["תציע 88,000 על המיצובישי", 88_000],
    ["תציע 88.000 על המיצובישי", 88_000],
    ["תציע 88 אלף על המיצובישי", 88_000],
    ["תציע 88.5 אלף", 88_500],
    ["תציע ₪88,000", 88_000],
    ["תציע 88000 ש״ח", 88_000],
    ["bid 90k on the Corolla", 90_000],
    ["place a bid of 90,000 NIS", 90_000],
  ])("reads %s as %i", (words, value) => {
    expect(amountInBidWords(words)).toEqual({ kind: "amount", value });
  });

  it.each([
    "תציע עליו",
    "תציע על המיצובישי 2018",
    "bid on the Peugeot 208",
    "תציע על המאזדה 3",
    "תציע על הרכב עם 120000 ק״מ",
  ])("finds no amount in %s, so the amount is asked for", (words) => {
    expect(amountInBidWords(words)).toEqual({ kind: "none" });
  });

  it("keeps the year apart from the amount", () => {
    expect(amountInBidWords("תציע 90 אלף על הקורולה 2018")).toEqual({ kind: "amount", value: 90_000 });
  });

  it.each(["תציע 88000 או 90000", "תציע 88000.5", "bid 88.5"])("asks rather than picking one in %s", (words) => {
    expect(amountInBidWords(words)).toEqual({ kind: "unclear" });
  });
});

describe("065J: a reply to the amount question", () => {
  it.each([
    ["88,000", 88_000],
    ["88000", 88_000],
    ["88 אלף", 88_000],
    ["₪88,000", 88_000],
    ["88000 שקלים", 88_000],
    ["90K", 90_000],
    // Below any minimum, but it is an amount: the minimum is checked next, not here.
    ["500", 500],
  ])("reads %s as %i", (words, value) => {
    expect(amountReply(words)).toEqual({ kind: "amount", value });
  });

  it("reads a fraction of a shekel as unclear", () => {
    expect(amountReply("88000.5")).toEqual({ kind: "unclear" });
  });

  it.each(["מה המחיר?", "תציע עליו", "כמה ק״מ יש לו?", "88,000 על הקיה"])("leaves %s to be routed as a new turn", (words) => {
    expect(amountReply(words)).toBeNull();
  });
});
