import { describe, expect, it } from "vitest";
import { createFormats } from "./format";

describe("formatting (I-5.a)", () => {
  it("AC-8: a price is the locale's ILS currency format, whole shekels", () => {
    expect(createFormats("en").price(14200)).toBe("₪14,200");
    // Hebrew puts the sign after the number, with right-to-left marks around it.
    expect(createFormats("he").price(14200)).toMatch(/^‏?14,200\s‏?₪$/);
  });

  it("AC-8: a UTC time near midnight is shown in Israel time, on the next day", () => {
    // 22:30 UTC on 4 Dec 2026 is 00:30 on 5 Dec in Jerusalem (UTC+2 in winter).
    const formatted = createFormats("en").dateTime("2026-12-04T22:30:00Z");
    expect(formatted).toContain("5 Dec 2026");
    expect(formatted).toContain("00:30");
  });

  it("a date reads day, month, year in English (design README voice)", () => {
    expect(createFormats("en").date("2026-11-29")).toBe("29 Nov 2026");
  });
});
