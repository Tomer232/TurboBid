import { describe, expect, it } from "vitest";
import { amountIn, isBareAmount, mileageProblem, plateIn, startingPriceProblem, withoutPlate } from "./sell-intake";

describe("065B B2: amounts parse separators and Hebrew thousands", () => {
  it.each([
    ["42000", 42_000, null],
    ["42,000", 42_000, null],
    ["42.000", 42_000, null],
    ["42 000", 42_000, null],
    ["42 אלף", 42_000, null],
    ["42.5 אלף", 42_500, null],
    ["42K", 42_000, null],
    ["₪42,000", 42_000, "ils"],
    ["42,000 ש״ח", 42_000, "ils"],
    ["ב-42 אלף שקל", 42_000, "ils"],
    ["85,000 ק״מ", 85_000, "km"],
    ["85000 km", 85_000, "km"],
    ["1.2 מיליון", 1_200_000, null],
  ] as const)("reads %j as %d", (words, value, unit) => {
    expect(amountIn(words)).toEqual({ value, unit });
    expect(isBareAmount(words)).toBe(true);
  });

  it("refuses a fraction of a shekel and two different numbers", () => {
    expect(amountIn("42000.5")).toBeNull();
    expect(amountIn("40 אלף או 45 אלף")).toBeNull();
  });

  it("is not a bare amount inside a sentence", () => {
    expect(isBareAmount("תוריד ל-42 אלף")).toBe(false);
    expect(isBareAmount("for a week at 40000")).toBe(false);
  });
});

describe("065B B1: a plate in the seller's words", () => {
  it("finds one plate written whole or in groups", () => {
    expect(plateIn("אני רוצה למכור את 12-345-678")).toBe("12345678");
    expect(plateIn("sell 1234567 please")).toBe("1234567");
    expect(plateIn("123 45 678")).toBe("12345678");
  });

  it("is not a price with separators, and two plates are no plate", () => {
    expect(plateIn("42,000")).toBeNull();
    expect(plateIn("1234567 or 7654321")).toBeNull();
  });

  it("reads digits in one block as an amount when an amount is expected", () => {
    expect(plateIn("1500000", true)).toBeNull();
    expect(plateIn("12-345-678", true)).toBe("12345678");
  });

  it("leaves the rest of the words without the plate", () => {
    expect(withoutPlate("למכור 12-345-678 ב-40 אלף", "12345678").trim()).toBe("למכור   ב-40 אלף".trim());
  });
});

describe("065B: listing-service's bounds", () => {
  it("checks the opening price limits", () => {
    expect(startingPriceProblem(499)).toBe("starting_price_too_low");
    expect(startingPriceProblem(500)).toBeNull();
    expect(startingPriceProblem(5_000_001)).toBe("starting_price_too_high");
  });

  it("uses the registry only as a lower bound", () => {
    expect(mileageProblem(80_000, 81_250)).toBe("mileage_below_registry");
    expect(mileageProblem(81_250, 81_250)).toBeNull();
    expect(mileageProblem(90_000, null)).toBeNull();
    expect(mileageProblem(1_000_000, null)).toBe("mileage_too_high");
  });
});
