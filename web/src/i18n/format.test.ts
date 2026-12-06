import { describe, expect, it } from "vitest";
import { createFormats } from "./format";

const HEBREW_LETTER = /[֐-׿]/;

describe("formatting (I-5.a)", () => {
  it("AC-8: a price is the locale's ILS currency format, whole shekels", () => {
    expect(createFormats("en").price(14200)).toBe("₪14,200");
    // Hebrew puts the sign after the number, with right-to-left marks around it.
    expect(createFormats("he").price(14200)).toMatch(/^‏?14,200\s‏?₪$/);
  });

  it("AC-8: a UTC time near midnight is shown in Israel time, on the next day", () => {
    // 22:30 UTC on 4 Dec 2026 is 00:30 on 5 Dec in Jerusalem (UTC+2 in winter).
    expect(createFormats("he").dateTime("2026-12-04T22:30:00Z")).toBe("5.12.2026, 00:30");
    expect(createFormats("en").dateTime("2026-12-04T22:30:00Z")).toBe("05/12/2026, 00:30");
  });

  it("AC-8: a Hebrew date and date-time are numeric only, so they read left to right (I-4.a)", () => {
    const hebrew = createFormats("he");
    const date = hebrew.date("2026-11-29");
    const dateTime = hebrew.dateTime("2026-12-05T15:09:00Z");
    expect(date).toBe("29.11.2026");
    expect(dateTime).toMatch(/^\d{1,2}\.\d{1,2}\.\d{4}, \d{2}:\d{2}$/);
    expect(dateTime).toBe("5.12.2026, 17:09");
    expect(date).not.toMatch(HEBREW_LETTER);
    expect(dateTime).not.toMatch(HEBREW_LETTER);
  });

  it("an English date is numeric day, month, year", () => {
    expect(createFormats("en").date("2026-11-29")).toBe("29/11/2026");
  });
});
