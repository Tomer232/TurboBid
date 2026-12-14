import { describe, expect, it } from "vitest";
import { changedOverrides, normalizedTitle, serverTitleProblems, titleProblem } from "./title-edit";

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
  ])("checks %j", (typed, problem) => {
    expect(titleProblem(typed)).toBe(problem);
  });

  it("sends only the languages the seller changed", () => {
    const current = { he: "Audi Q3 2024", en: "Audi Q3 2024" };
    expect(changedOverrides({ he: "Audi Q3 2024 ", en: "Audi Q3 2024" }, current)).toEqual({});
    expect(changedOverrides({ he: "אאודי  שמורה", en: "Audi Q3 2024" }, current)).toEqual({ he: "אאודי שמורה" });
    expect(changedOverrides({ he: "אאודי שמורה", en: "My Audi" }, current)).toEqual({ he: "אאודי שמורה", en: "My Audi" });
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
