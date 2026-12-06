import { describe, expect, it } from "vitest";
import { browseQuery } from "./browse-query";
import { englishCarName } from "./car";
import { safeNextPath } from "./next-path";
import { timeLeft } from "./time-left";

describe("safeNextPath (W-5)", () => {
  it.each([
    ["/listings/abc", "/listings/abc"],
    ["/listings/abc?y=1", "/listings/abc?y=1"],
    ["/he/listings/abc", "/listings/abc"],
    ["/en", "/"],
    ["//evil.example/path", "/"],
    ["https://evil.example", "/"],
    ["/\\evil.example", "/"],
    [undefined, "/"],
    [["/a", "/b"], "/"],
  ])("%s goes to %s", (raw, expected) => {
    expect(safeNextPath(raw)).toBe(expected);
  });
});

describe("timeLeft (B-7.b)", () => {
  const ends = "2026-12-06T12:00:00Z";
  it("counts days and hours while a day or more remains", () => {
    expect(timeLeft(ends, Date.parse("2026-12-04T08:30:00Z"))).toEqual({ kind: "days", days: 2, hours: 3 });
  });
  it("counts a clock in the last day", () => {
    expect(timeLeft(ends, Date.parse("2026-12-06T09:45:30Z"))).toEqual({
      kind: "clock",
      hours: 2,
      minutes: 14,
      seconds: 30,
    });
  });
  it("is over at zero", () => {
    expect(timeLeft(ends, Date.parse(ends))).toEqual({ kind: "over" });
  });
});

describe("browseQuery (W-1)", () => {
  it("keeps the API's filters and drops empty fields and anything else", () => {
    const query = browseQuery({ make: " Mazda ", model: "", year_min: "2018", page: "3", other: "x" });
    expect(query.toString()).toBe("make=Mazda&year_min=2018");
  });
});

describe("englishCarName", () => {
  it("does not repeat the make when the commercial name starts with it", () => {
    expect(englishCarName("Mazda", "MAZDA 3")).toBe("MAZDA 3");
  });

  it("does not repeat a make of two words", () => {
    expect(englishCarName("Alfa Romeo", "ALFA ROMEO GIULIA")).toBe("ALFA ROMEO GIULIA");
  });

  it("joins the make and a commercial name that does not start with it", () => {
    expect(englishCarName("Mazda", "CX-5")).toBe("Mazda CX-5");
  });

  it("joins when the make is only the start of a longer word", () => {
    expect(englishCarName("Mini", "MINICOOPER")).toBe("Mini MINICOOPER");
  });

  it("skips a missing part", () => {
    expect(englishCarName(null, "CX-5")).toBe("CX-5");
    expect(englishCarName("Mazda", null)).toBe("Mazda");
    expect(englishCarName(null, null)).toBe("");
  });
});
