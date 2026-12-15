import { describe, expect, it } from "vitest";
import type { CarCard } from "./api/types";
import { buyerListingTitle } from "./buyer-listing";
import { displayTitle, titleInLocale } from "./localized-text";

const car: CarCard = {
  make_en: "Audi",
  make_he: "אאודי גרמניה",
  model_he: "F3-TEST",
  commercial_name: " Q3  ",
  trim: " S LINE ",
  year: 2024,
  vin: null,
  fuel: null,
  owner_type: null,
};
const title = { en: "Inspected in May", he: "נבדקה במאי" };

describe("buyer listing names (spec 026, CD-2, HM-5, CP-1)", () => {
  it.each(["en", "he"] as const)("uses the same clean components in /%s", (locale) => {
    expect(buyerListingTitle({ car, title }, locale)).toBe("Audi Q3 S-Line 2024");
  });

  it.each([
    ["AUDI Q3 (S-LINE) 2024", "Audi Q3 (S-Line) 2024"],
    ["Audi Q3 S LINE", "Audi Q3 S-Line 2024"],
    ["Audi Q3 2024", "Audi Q3 S-Line 2024"],
    ["AUDIQ3", "Audi AUDIQ3 S-Line 2024"],
    ["Q32024", "Audi Q32024 S-Line 2024"],
  ])("protects whole words and real model digits in %s", (commercial_name, expected) => {
    expect(buyerListingTitle({ car: { ...car, commercial_name }, title }, "en")).toBe(expected);
  });

  it("keeps acronyms and multiword makes", () => {
    expect(buyerListingTitle({
      car: { ...car, make_en: "Land Rover", commercial_name: "LAND ROVER DEFENDER", trim: "V8" }, title,
    }, "en")).toBe("Land Rover DEFENDER V8 2024");
    expect(buyerListingTitle({ car: { ...car, make_en: "BMW", commercial_name: "iX3", trim: "M" }, title }, "en"))
      .toBe("BMW iX3 M 2024");
  });

  it("uses only available clean fields in old snapshots", () => {
    const old = { ...car, make_en: undefined, trim: undefined, year: null };
    expect(buyerListingTitle({ car: old, title }, "en")).toBe("Q3");
    expect(buyerListingTitle({ car: { ...old, commercial_name: null }, title }, "he")).toBeNull();
    expect(buyerListingTitle({ car: { ...old, commercial_name: null, year: 2024 }, title }, "he")).toBe("2024");
  });

  it("retains the seller's localized title for personal imports", () => {
    const personalImport = { plate: "", status: "personal_import" as const };
    expect(buyerListingTitle({ car: personalImport, title }, "he")).toBe(title.he);
    expect(buyerListingTitle({ car: personalImport, title: { ...title, en: "" } }, "en")).toBe(title.he);
  });
});

describe("059E AT-3, AT-6: the stored title for automatic and edited languages", () => {
  const automatic = { he: "Audi Q3 2024", en: "Audi Q3 2024" };

  it("shows an automatic title as stored, without trim or a second year", () => {
    const listing = { car, title: automatic, title_source: { he: "automatic", en: "automatic" } } as const;
    expect(buyerListingTitle(listing, "en")).toBe("Audi Q3 2024");
    expect(buyerListingTitle(listing, "he")).toBe("Audi Q3 2024");
  });

  it("judges each language on its own: an edited one, and a legacy one beside it", () => {
    const listing = {
      car,
      title: { he: "אאודי Q3 שמורה", en: "Inspected in May" },
      title_source: { he: "manual", en: "legacy" },
    } as const;
    expect(buyerListingTitle(listing, "he")).toBe("אאודי Q3 שמורה");
    expect(buyerListingTitle(listing, "en")).toBe("Audi Q3 S-Line 2024");
  });

  it("keeps 026 for responses without a source and for legacy rows", () => {
    expect(buyerListingTitle({ car, title }, "en")).toBe("Audi Q3 S-Line 2024");
    const legacy = { car, title, title_source: { he: "legacy", en: "legacy" } } as const;
    expect(buyerListingTitle(legacy, "he")).toBe("Audi Q3 S-Line 2024");
  });

  it("shows a personal import's automatic neutral title in each language", () => {
    const personalImport = { plate: "", status: "personal_import" as const };
    const listing = {
      car: personalImport,
      title: { he: "רכב ביבוא אישי", en: "Imported vehicle" },
      title_source: { he: "automatic", en: "automatic" },
    } as const;
    expect(buyerListingTitle(listing, "en")).toBe("Imported vehicle");
    expect(buyerListingTitle(listing, "he")).toBe("רכב ביבוא אישי");
  });
});

describe("065L: a demo listing's simulated stage marker stays out of its title", () => {
  const marked = { en: "KIA NIRO 2022 · Demo S3/3", he: "KIA NIRO 2022 · הדמיה S0/3" };

  it.each(["en", "he"] as const)("shows the car's name alone in %s", (locale) => {
    const listing = { car, title: marked, title_source: { he: "automatic", en: "automatic" } } as const;
    expect(buyerListingTitle(listing, locale)).toBe("KIA NIRO 2022");
  });

  it("strips the marker from a personal import's stored title too", () => {
    const personalImport = { plate: "", status: "personal_import" as const };
    expect(buyerListingTitle({ car: personalImport, title: marked }, "he")).toBe("KIA NIRO 2022");
  });
});

describe("065L: displayTitle removes only the exact trailing marker", () => {
  it.each([
    ["KIA NIRO 2022 · Demo S1/3", "KIA NIRO 2022"],
    ["קיה נירו 2022 · הדמיה S2/3", "קיה נירו 2022"],
  ])("%s reads as %s", (stored, shown) => {
    expect(displayTitle(stored)).toBe(shown);
  });

  it.each([
    "KIA NIRO 2022 · Demo S4/3",
    "KIA NIRO 2022 · Demo S1/3 garage kept",
    "Demo S1/3 KIA NIRO",
    "KIA NIRO 2022 Demo S1/3",
    "KIA NIRO 2022 · demo s1/3",
  ])("keeps the seller's own text %s", (stored) => {
    expect(displayTitle(stored)).toBe(stored);
  });

  it("picks the reader's language before stripping", () => {
    expect(titleInLocale({ en: "Audi Q3 · Demo S0/3", he: "אאודי Q3 · הדמיה S0/3" }, "he")).toBe("אאודי Q3");
  });
});
