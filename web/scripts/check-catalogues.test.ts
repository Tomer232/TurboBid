import { describe, expect, it } from "vitest";
import { catalogueProblems, readCatalogue, readEmailCatalogue } from "./check-catalogues.mjs";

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

  it("037b SF-2: keeps the two badge groups listing-service reads", () => {
    const en = readCatalogue("en");
    expect(Object.keys(en.badge_colours)).toEqual(["green", "yellow", "red", "grey"]);
    expect(Object.keys(en.badge_rules)).toEqual(["seller", "car"]);
    expect(Object.keys(en.badge_rules.seller)).toHaveLength(12);
    expect(Object.keys(en.badge_rules.car)).toHaveLength(17);
    for (const locale of ["he", "en"]) {
      expect(Object.keys(readEmailCatalogue(locale).badge_names)).toEqual(["seller", "car"]);
    }
  });

  it("spec 009 I-9.a: the email catalogues have the same keys and no empty value", () => {
    const email = { he: readEmailCatalogue("he"), en: readEmailCatalogue("en") };
    expect(catalogueProblems(email)).toEqual([]);
  });

  // SNS takes the subject as is: one line under 100 characters. listing-service cuts a long
  // fill; the fixed words leave room for a listing title.
  it("spec 009 I-9.e: every subject template is one line, under 80 characters before its fill", () => {
    for (const locale of ["he", "en"]) {
      const subjects = Object.values(readEmailCatalogue(locale))
        .map((entry) => (entry as { subject?: unknown }).subject)
        .filter((subject): subject is string => typeof subject === "string");
      expect(subjects).toHaveLength(10);
      for (const subject of subjects) {
        expect(subject).not.toContain("\n");
        expect(subject.replace(/\{\w+\}/g, "").length).toBeLessThan(80);
      }
    }
  });
});
