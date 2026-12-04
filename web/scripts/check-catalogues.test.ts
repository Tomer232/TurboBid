import { describe, expect, it } from "vitest";
import { catalogueProblems, readCatalogue } from "./check-catalogues.mjs";

describe("catalogue check (I-1.a)", () => {
  it("passes on the committed Hebrew and English catalogues", () => {
    expect(catalogueProblems({ he: readCatalogue("he"), en: readCatalogue("en") })).toEqual([]);
  });

  it("AC-3: fails when a key is removed from one locale", () => {
    const he = readCatalogue("he");
    const en = readCatalogue("en");
    delete en.auction.submit;
    expect(catalogueProblems({ he, en })).toContain("auction.submit is in he but not in en");
  });

  it("AC-3: fails when a value is empty", () => {
    const he = readCatalogue("he");
    he.badge_colours.green = " ";
    expect(catalogueProblems({ he, en: readCatalogue("en") })).toContain(
      "badge_colours.green is empty in he",
    );
  });

  it("keeps the keys listing-service reads (badge_colours, badge_rules)", () => {
    const en = readCatalogue("en");
    expect(Object.keys(en.badge_colours)).toEqual(["green", "yellow", "red", "grey"]);
    expect(Object.keys(en.badge_rules)).toEqual(["identity", "history", "condition"]);
  });
});
