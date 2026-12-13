import { describe, expect, it } from "vitest";
import { browseQuery, countPanelFilters, findFiltersQuery, navigationQuery, pageQuery } from "./browse-query";
import { joinMakeAndModel, registryColour } from "./car";
import { safeNextPath } from "./next-path";
import { timeLeft } from "./time-left";

describe("safeNextPath (W-5)", () => {
  it.each([
    ["/listings/abc", "/listings/abc"],
    ["/he/listings/abc", "/listings/abc"],
    ["/en", "/"],
    ["//evil.example/path", "/"],
    ["https://evil.example", "/"],
    ["/\\evil.example", "/"],
    [undefined, "/"],
    [["/a", "/b"], "/"],
    // 056 Demo B: the path is checked again once the language is gone.
    ["/he//evil.example/path", "/"],
    ["/en/\\evil.example", "/"],
    ["/en/\t/evil.example", "/"],
    ["/he\t//evil.example", "/"],
    // Demo L F7: the list's own query travels; private values never do.
    ["/he?status=closed", "/?status=closed"],
    ["/en/?status=closed&sort=rank&green=seller", "/?status=closed&sort=rank&green=seller"],
    ["/listings/abc?y=1", "/listings/abc"],
    ["/listings/abc?plate=12345678&text=secret&handle=h&status=closed", "/listings/abc?status=closed"],
  ])("%s goes to %s", (raw, expected) => {
    expect(safeNextPath(raw)).toBe(expected);
  });
});

describe("navigationQuery (Demo L F7, 056 Demo B)", () => {
  it("keeps the list's filters, page and badges and drops anything private", () => {
    const query = navigationQuery(new URLSearchParams("status=closed&page=2&green=seller&plate=1234567&text=hi&handle=x&open=n-1"));
    expect(query.toString()).toBe("status=closed&page=2&green=seller");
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

  it("HM-8: counts the panel's filters, not the status or the sort", () => {
    expect(countPanelFilters(new URLSearchParams("status=closed&sort=ending&make=Mazda&max_price=90000"))).toBe(2);
  });

  it("HM-7: one page of the list is 12 cards", () => {
    expect(pageQuery(new URLSearchParams("sort=ending"), 2).toString()).toBe("sort=ending&page=2&page_size=12");
  });

  it("HM-15: the find filters as list filters, a list repeating its parameter", () => {
    const query = findFiltersQuery({ max_price: 80000, fuel: ["petrol", "electric"], no_red: true });
    expect(query.toString()).toBe("sort=rank&max_price=80000&fuel=petrol&fuel=electric&no_red=true");
  });

  it("AC-7 (TB-7): find and browse send repeated green badge names and keep no_red", () => {
    const find = findFiltersQuery({ green: ["car", "seller"], no_red: true });
    const browse = browseQuery({ green: ["car", "seller", "unknown", "seller"], no_red: "true" });
    for (const query of [find, browse]) {
      expect(query.getAll("green")).toEqual(["seller", "car"]);
      expect(query.get("no_red")).toBe("true");
    }
    expect(browseQuery({ green: "car" }).get("green")).toBe("car");
  });
});

describe("joinMakeAndModel", () => {
  it("does not repeat the make when the commercial name starts with it", () => {
    expect(joinMakeAndModel("Mazda", "MAZDA 3")).toBe("MAZDA 3");
  });

  it("does not repeat a make of two words", () => {
    expect(joinMakeAndModel("Alfa Romeo", "ALFA ROMEO GIULIA")).toBe("ALFA ROMEO GIULIA");
  });

  it("joins the make and a commercial name that does not start with it", () => {
    expect(joinMakeAndModel("Mazda", "CX-5")).toBe("Mazda CX-5");
  });

  it("joins when the make is only the start of a longer word", () => {
    expect(joinMakeAndModel("Mini", "MINICOOPER")).toBe("Mini MINICOOPER");
  });

  it("does not repeat a Hebrew make when the model starts with it", () => {
    expect(joinMakeAndModel("מאזדה", "מאזדה 3")).toBe("מאזדה 3");
  });

  it("does not repeat a Hebrew make of two words", () => {
    expect(joinMakeAndModel("אלפא רומיאו", "אלפא רומיאו ג'וליה")).toBe("אלפא רומיאו ג'וליה");
  });

  it("joins a Hebrew make and a model that does not start with it", () => {
    expect(joinMakeAndModel("טויוטה יפן", "ZRE211L")).toBe("טויוטה יפן ZRE211L");
  });

  it("skips a missing part", () => {
    expect(joinMakeAndModel(null, "CX-5")).toBe("CX-5");
    expect(joinMakeAndModel("Mazda", null)).toBe("Mazda");
    expect(joinMakeAndModel(null, null)).toBe("");
  });
});

describe("registryColour (041 SC-3, I-13)", () => {
  it("keeps the original registry label when it has no English name", () => {
    expect(registryColour("en", "צבע מיוחד")).toBe("צבע מיוחד");
    expect(registryColour("he", "שחור")).toBe("שחור");
  });
});
