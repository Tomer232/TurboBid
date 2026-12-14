import { screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import type { ListingDetailOut, ModelStatsOut } from "@/lib/api/types";
import { endingSoonListing, liveListing, MAZDA_MODEL_STATS, YOUNG_MAZDA_MODEL_STATS } from "../../../test/fixtures.mjs";
import { renderInApp } from "../../../test/render";
import { ModelStatsPanel } from "./ModelStatsPanel";

const NOW = Date.parse("2026-12-04T10:00:00Z");
const mazda: ListingDetailOut = liveListing(NOW);

/** Each figure of the panel as [label, value], secondary details included. */
function figures(): [string | null, string | null][] {
  return within(screen.getByTestId("model-stats"))
    .getAllByRole("definition", { hidden: true })
    .map((value) => [value.previousElementSibling?.textContent ?? null, value.textContent]);
}

function renderPanel(stats: ModelStatsOut | null | undefined, locale: "en" | "he" = "en") {
  renderInApp(<ModelStatsPanel car={mazda.car} stats={stats} />, { locale });
}

describe("the model's dated registry comparison (spec 060 RI-5, AC4)", () => {
  it("AC4: is titled as about the model in Israel, scoped to the model, with every figure's denominator", () => {
    renderPanel(MAZDA_MODEL_STATS);

    expect(screen.getByRole("heading", { name: "About the 2019 Mazda 3 in Israel" })).toBeInTheDocument();
    expect(screen.getByText(/^Model only: every active/)).toHaveTextContent(
      "Model only: every active MAZDA 3 made and first registered in 2019, in the Ministry of Transport registry. These figures describe the model, not this car.",
    );
    expect(figures()).toEqual([
      ["Active cars in Israel", "4,821"],
      [
        "Mileage at the last annual test",
        "Median 87,250 km, at a median 60 months after first registrationFrom 4,402 of 4,821 cars with a valid reading",
      ],
      ["Most common colour", "White: 1,702 of 4,650 cars with a known colour"],
      ["This exact version", "1,210 of the cars"],
      [
        "Recorded ownership periods",
        "Median 2.5, from 4,790 cars with a recorded history. Start months on record, dealers included; not the number of owners",
      ],
      ["Marked as originally leasing or rental", "1,634 of 4,415 cars with a mileage record (37%)"],
      ["Open recall records on the load date", "311 of 4,821 cars; 3 open campaigns, service campaigns included"],
      ["Change since 30/11/2026", "-2 cars"],
    ]);
    expect(screen.getByText(/Ministry of Transport registry, loaded/)).toHaveTextContent("01/12/2026");
  });

  it("AC2, AC4: a young cohort explains the missing median with its readings, and hides a small version count", () => {
    renderPanel(YOUNG_MAZDA_MODEL_STATS);

    const shown = Object.fromEntries(figures());
    expect(shown["Mileage at the last annual test"]).toBe("Too few readings for a median: 8 of 239 cars have a valid reading");
    expect(shown["Most common colour"]).toBe("No single most common colour");
    expect(shown).not.toHaveProperty("This exact version");
    expect(Object.keys(shown).some((label) => label?.startsWith("Change since"))).toBe(false);
    expect(screen.getByTestId("model-stats")).not.toHaveTextContent(/\bkm\b/);
  });

  it("RI-2: readings skewed by fleet use give the neutral reason, never a median", () => {
    renderPanel({ ...MAZDA_MODEL_STATS, mileage_withheld_reason: "insufficient_comparable_readings", median_last_test_km: null, median_test_age_months: null });

    expect(Object.fromEntries(figures())["Mileage at the last annual test"]).toBe(
      "Not enough comparable readings for a median: 4,402 of 4,821 cars have a valid reading",
    );
    expect(screen.queryByText(/87,250/)).not.toBeInTheDocument();
  });

  it("RI-2: withheld periods and leasing say so with the cars they rest on", () => {
    renderPanel({ ...YOUNG_MAZDA_MODEL_STATS, median_owner_count: null, timeline_count: 20, leasing_or_rental_count: null, leasing_or_rental_share: null, mileage_row_count: 25 });

    const shown = Object.fromEntries(figures());
    expect(shown["Recorded ownership periods"]).toBe("Too few recorded histories for a median (20 cars)");
    expect(shown["Marked as originally leasing or rental"]).toBe("Too few mileage records to say (25 cars)");
    expect(shown["Open recall records on the load date"]).toBe("0 of 239 cars; 0 open campaigns, service campaigns included");
  });

  it("AC4, I-4.a: in Hebrew the title, figures and dates are Hebrew around left-to-right numbers", () => {
    renderPanel(MAZDA_MODEL_STATS, "he");

    expect(screen.getByRole("heading", { name: "על Mazda 3 מודל 2019 בישראל" })).toBeInTheDocument();
    expect(screen.getByText(/על הדגם בלבד/)).toBeInTheDocument();
    for (const text of ["4,821", "87,250", "4,402", "1,702", "1.12.2026", "30.11.2026", /-2$/]) {
      const [value] = screen.getAllByText(text);
      expect(value).toHaveAttribute("dir", "ltr");
      expect(value).toHaveClass("number");
    }
    expect(screen.getByText(/^לבן:/)).toBeInTheDocument();
    expect(screen.getByText("תקופות בעלות רשומות")).toBeInTheDocument();
  });

  it("AC4: in Hebrew a young cohort shows the coverage reason", () => {
    renderPanel(YOUNG_MAZDA_MODEL_STATS, "he");
    expect(screen.getByText(/מעט מדי קריאות לחציון/)).toHaveTextContent("8 מתוך 239");
  });

  it("RI-5: carries no badge colour", () => {
    renderPanel(MAZDA_MODEL_STATS);
    expect(screen.getByTestId("model-stats").querySelector("[data-colour]")).toBeNull();
  });

  it("RI-5: no panel when the model has no figures, the API sends none, or the car is a personal import", () => {
    const toyota = endingSoonListing(NOW);
    renderInApp(<ModelStatsPanel car={toyota.car} stats={toyota.model_stats} />);
    renderInApp(<ModelStatsPanel car={toyota.car} stats={undefined} />);
    renderInApp(<ModelStatsPanel car={{ plate: "2345678", status: "personal_import" }} stats={MAZDA_MODEL_STATS} />);
    expect(screen.queryByTestId("model-stats")).not.toBeInTheDocument();
  });
});
