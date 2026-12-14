import { describe, expect, it } from "vitest";
import { adoptServerTitles, changedOverrides, normalizedTitle, serverTitleProblems, titleProblem } from "./title-edit";

describe("059E AT-4, AT-5: Edit title", () => {
  it("collapses spaces the way listing-service stores the title", () => {
    expect(normalizedTitle("  Audi   Q3\t2024 ")).toBe("Audi Q3 2024");
  });

  it.each([
    ["", "missing"],
    ["   ", "missing"],
    ["  ab  ", "string_too_short"],
    ["abcd", "string_too_short"],
    ["x".repeat(121), "string_too_long"],
    ["Audi Q3", null],
    ["x".repeat(120), null],
    // E3: listing-service counts Unicode code points; a car emoji is one, not two UTF-16 units.
    ["abc\u{1F697}", "string_too_short"],
    ["abcd\u{1F697}", null],
    ["x".repeat(119) + "\u{1F697}", null],
    ["x".repeat(120) + "\u{1F697}", "string_too_long"],
  ])("checks %j", (typed, problem) => {
    expect(titleProblem(typed)).toBe(problem);
  });

  it("sends only the languages the seller changed", () => {
    const current = { he: "Audi Q3 2024", en: "Audi Q3 2024" };
    expect(changedOverrides({ he: "Audi Q3 2024 ", en: "Audi Q3 2024" }, current)).toEqual({});
    expect(changedOverrides({ he: "אאודי  שמורה", en: "Audi Q3 2024" }, current)).toEqual({ he: "אאודי שמורה" });
    expect(changedOverrides({ he: "אאודי שמורה", en: "My Audi" }, current)).toEqual({ he: "אאודי שמורה", en: "My Audi" });
  });

  it("E3: compares normalized text on both sides, so an untouched legacy title is not an edit", () => {
    const legacy = { he: "קיה  פיקנטו   2018", en: "Kia  Picanto   2018" };
    expect(changedOverrides({ ...legacy }, legacy)).toEqual({});
    expect(changedOverrides({ ...legacy, en: "Kia Picanto 2018" }, legacy)).toEqual({});
    expect(changedOverrides({ ...legacy, en: "Kia Picanto, city car" }, legacy)).toEqual({ en: "Kia Picanto, city car" });
  });

  it("E3: collapses the whitespace Python's str.split() does, and no other", () => {
    expect(normalizedTitle("\u00a0Audi\u3000Q3\u2028\u001f2024\u0085")).toBe("Audi Q3 2024");
    expect(normalizedTitle("Audi\ufeffQ3")).toBe("Audi\ufeffQ3");
  });

  it("places listing-service's override problems on their language", () => {
    const problem = {
      type: "about:blank",
      title: "validation_error",
      status: 422,
      detail: "",
      code: "validation_error",
      request_id: "r",
      errors: [
        { field: "title_overrides.en", message: "string_too_short" },
        { field: "mileage", message: "int_parsing" },
      ],
    };
    expect(serverTitleProblems(problem)).toEqual({ en: "string_too_short" });
  });
});

describe("059E E3 follow-up: two writers on one draft", () => {
  const OPENED = { he: "מאזדה 3 2019", en: "Mazda 3 2019" };
  const NEWER = { he: "Other session saved this", en: "Mazda 3 2019" };

  it("an untouched language takes the server's newer text, so it is not an edit", () => {
    const adopted = adoptServerTitles({ typed: OPENED, baseline: OPENED }, NEWER);
    expect(adopted).toEqual({ typed: NEWER, baseline: NEWER });
    expect(changedOverrides(adopted.typed, adopted.baseline)).toEqual({});
  });

  it("a real edit stays exactly as typed, invalid or not, while the other language adopts", () => {
    const typed = { he: OPENED.he, en: " ab " };
    const adopted = adoptServerTitles({ typed, baseline: OPENED }, NEWER);
    expect(adopted).toEqual({ typed: { he: NEWER.he, en: " ab " }, baseline: { he: NEWER.he, en: OPENED.en } });
    expect(changedOverrides(adopted.typed, adopted.baseline)).toEqual({ en: "ab" });
  });

  it("text returned to its original, or changed only in spaces, is not an edit and adopts", () => {
    const typed = { he: `  ${OPENED.he} `, en: OPENED.en };
    expect(adoptServerTitles({ typed, baseline: OPENED }, NEWER)).toEqual({ typed: NEWER, baseline: NEWER });
  });

  it("with no newer text, the field keeps what is being typed, spaces and all", () => {
    const typed = { he: `${OPENED.he} `, en: OPENED.en };
    expect(adoptServerTitles({ typed, baseline: OPENED }, OPENED)).toEqual({ typed, baseline: OPENED });
  });
});
