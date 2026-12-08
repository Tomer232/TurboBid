import { screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import type { ListingDetailOut } from "@/lib/api/types";
import { endingSoonListing, liveListing, MAZDA_MODEL_STATS } from "../../../test/fixtures.mjs";
import { renderInApp } from "../../../test/render";
import { ModelStatsPanel } from "./ModelStatsPanel";

const NOW = Date.parse("2026-12-04T10:00:00Z");
const mazda: ListingDetailOut = liveListing(NOW);

/** Each figure of the panel as [label, value]. */
function figures(): [string | null, string | null][] {
  return within(screen.getByTestId("model-stats"))
    .getAllByRole("definition")
    .map((value) => [value.previousElementSibling?.textContent ?? null, value.textContent]);
}

describe("the model's statistics beside the badges (AC-9, MS-4, C-19)", () => {
  it("AC-9: is titled as about the model in Israel, says it is not about this car, and gives every figure", () => {
    renderInApp(<ModelStatsPanel car={mazda.car} stats={mazda.model_stats} />);

    expect(screen.getByRole("heading", { name: "About the 2019 Mazda 3 in Israel" })).toBeInTheDocument();
    expect(screen.getByText(/They describe the model, not this car\./)).toBeInTheDocument();
    expect(figures()).toEqual([
      ["Cars in the registry", "4,821"],
      ["Recall campaigns", "3"],
      ["Median mileage at the last annual test", "87,250 km"],
      ["Started as leasing or rental", "37%"],
      ["Median number of owners", "2.5"],
    ]);
    expect(screen.getByText(/Ministry of Transport registry, figures as of/)).toHaveTextContent("01/12/2026");
  });

  it("AC-9, I-4.a: in Hebrew the title, figures and date are Hebrew around left-to-right numbers", () => {
    renderInApp(<ModelStatsPanel car={mazda.car} stats={mazda.model_stats} />, { locale: "he" });

    expect(screen.getByRole("heading", { name: "על Mazda 3 מודל 2019 בישראל" })).toBeInTheDocument();
    for (const text of ["2019", "4,821", "87,250", "1.12.2026"]) {
      const value = screen.getByText(text);
      expect(value).toHaveAttribute("dir", "ltr");
      expect(value).toHaveClass("number");
    }
    expect(screen.getByText("מספר בעלים חציוני")).toBeInTheDocument();
  });

  it("MS-4: carries no badge colour", () => {
    renderInApp(<ModelStatsPanel car={mazda.car} stats={mazda.model_stats} />);
    expect(screen.getByTestId("model-stats").querySelector("[data-colour]")).toBeNull();
  });

  it("MS-1: a figure the registry has no value for says so", () => {
    const stats = { ...MAZDA_MODEL_STATS, median_last_test_km: null, leasing_or_rental_share: null, median_owner_count: null };
    renderInApp(<ModelStatsPanel car={mazda.car} stats={stats} />);
    expect(figures().slice(2)).toEqual([
      ["Median mileage at the last annual test", "No figure"],
      ["Started as leasing or rental", "No figure"],
      ["Median number of owners", "No figure"],
    ]);
  });

  it("AC-9: no panel when the listing's model has no statistics, or the API does not send them yet", () => {
    const toyota = endingSoonListing(NOW);
    renderInApp(<ModelStatsPanel car={toyota.car} stats={toyota.model_stats} />);
    renderInApp(<ModelStatsPanel car={toyota.car} stats={undefined} />);
    expect(screen.queryByTestId("model-stats")).not.toBeInTheDocument();
  });
});
