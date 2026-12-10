import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { createFormats } from "@/i18n/format";
import type { Locale } from "@/i18n/routing";
import type { BadgeOut } from "@/lib/api/types";
import { endingSoonListing, greenBadges, liveListing, OWNERSHIP_WINDOW } from "../../../test/fixtures.mjs";
import { renderInApp } from "../../../test/render";
import { BadgeTiles } from "./BadgeTiles";

const NOW = Date.parse("2026-12-06T10:00:00Z");
const listing = liveListing(NOW);
const copy = {
  en: {
    seller: "Disclosure complete",
    car: "Findings to review",
    grey: "Too little evidence to judge",
    notice: "Notices for Car",
    commercial: "The car originally had commercial or fleet use",
    recall: "Open service campaign",
    claims: "Insurance claims were reported",
    clean: "No claims were found for",
    checked: "The Car badge covers the current owner's period, up to three years.",
    gaps: "Claims history not shown for 01/05/2024 – 01/08/2024 and 20/05/2026 – 09/11/2026.",
    licence: "Vehicle licence: validity date and year not confirmed.",
    model: "Vehicle licence: model not confirmed.",
  },
  he: {
    seller: "כל האסמכתאות הוצגו",
    car: "יש ממצאים שכדאי לבדוק",
    grey: "אין מספיק מידע להערכה",
    notice: "הערות לתג הרכב",
    commercial: "הרכב שימש במקור לצרכים מסחריים או כחלק מצי רכב",
    recall: "קריאת שירות שטרם בוצעה",
    claims: "דווח על תביעות ביטוח",
    clean: "לא נמצאו תביעות בתקופה מ־",
    checked: "תג הרכב מתייחס לתקופת הבעלות הנוכחית בלבד, עד שלוש שנים",
    gaps: "היסטוריית התביעות לא הוצגה מ־1.5.2024 עד 1.8.2024 ומ־20.5.2026 עד 9.11.2026.",
    licence: "רישיון הרכב: לא ניתן לאמת את תאריך התוקף ושנת הייצור.",
    model: "רישיון הרכב: לא ניתן לאמת את הדגם.",
  },
};

function renderTiles(locale: Locale, badges: BadgeOut[] = listing.badges) {
  return renderInApp(<BadgeTiles badges={badges} documents={listing.documents} facts={listing.facts} />, { locale });
}

function tile(badge: string): HTMLElement {
  return document.querySelector<HTMLElement>(`#checks-heading + ul [data-badge="${badge}"]`)!;
}

function panel(badge: string): HTMLElement {
  return document.getElementById(`badge-panel-${badge}`)!;
}

describe.each(["en", "he"] as const)("037c listing tiles in %s", (locale) => {
  const labels = copy[locale];

  it("AC-1, TB-1, TB-5, TB-11: displays Seller then Car with their headlines, questions and colour reasons", async () => {
    renderTiles(locale);
    const tiles = [...document.querySelectorAll("[data-badge]")];
    expect(tiles.map((item) => item.getAttribute("data-badge"))).toEqual(["seller", "car"]);
    expect(tile("seller")).toHaveTextContent(labels.seller);
    expect(tile("seller")).toHaveAttribute("data-colour", "green");
    expect(tile("car")).toHaveTextContent(labels.car);
    expect(tile("car")).toHaveTextContent(labels.claims);
    expect(tile("car")).not.toHaveTextContent(labels.commercial);
    expect(tile("car")).toHaveAttribute("data-colour", "yellow");
    expect(tile("car")).toHaveTextContent("?");
    expect(screen.getByText(labels.checked, { exact: false })).toBeVisible();

    await userEvent.click(tile("car"));
    expect(panel("car")).toBeVisible();
    expect(panel("car")).toHaveTextContent(labels.claims);
    expect(panel("car")).toHaveTextContent(labels.commercial);
    expect(panel("car")).toHaveTextContent(labels.recall);
    expect(within(panel("car")).getByText("נזק חלקי לפגוש אחורי")).toHaveAttribute("dir", "auto");
    await userEvent.click(tile("seller"));
    expect(panel("car")).not.toBeVisible();
    expect(panel("seller")).toBeVisible();
    await userEvent.click(tile("seller"));
    expect(panel("seller")).not.toBeVisible();
  });

  it("AC-2: shows both notices on hover and focus without changing the colour, and closes on Escape", async () => {
    const user = userEvent.setup();
    renderTiles(locale);
    const mark = screen.getByRole("button", { name: labels.notice });
    const popup = document.getElementById(mark.getAttribute("aria-controls")!)!;
    expect(popup).not.toBeVisible();

    await user.hover(mark);
    expect(popup).toBeVisible();
    expect(within(popup).getAllByRole("listitem").map((item) => item.textContent))
      .toEqual([labels.commercial, labels.recall]);
    expect(mark).toHaveAccessibleDescription(`${labels.commercial} ${labels.recall}`);
    await user.unhover(mark);
    expect(popup).not.toBeVisible();
    expect(mark).not.toHaveAttribute("aria-describedby");

    for (let i = 0; i < 3; i++) await user.tab();
    expect(mark).toHaveFocus();
    expect(popup).toBeVisible();
    await user.keyboard("{Enter}");
    expect(popup).not.toBeVisible();
    await user.keyboard(" ");
    expect(popup).toBeVisible();
    await user.keyboard("{Escape}");
    expect(popup).not.toBeVisible();
    expect(mark).toHaveFocus();
    await user.click(mark);
    expect(popup).toBeVisible();
    await user.click(mark);
    expect(popup).not.toBeVisible();
    await user.keyboard("{Enter}");
    expect(popup).toBeVisible();
    await user.keyboard(" ");
    expect(popup).not.toBeVisible();
    expect(tile("car")).toHaveAttribute("data-colour", "yellow");
  });

  it("AC-4: formats the green reasons' ownership dates and supports an empty window", () => {
    const badges = greenBadges();
    const { unmount } = renderTiles(locale, badges);
    const formats = createFormats(locale);
    expect(tile("car")).toHaveTextContent(labels.clean);
    for (const name of ["seller", "car"]) {
      expect(tile(name)).toHaveTextContent(formats.date(OWNERSHIP_WINDOW.from));
      expect(tile(name)).toHaveTextContent(formats.date(OWNERSHIP_WINDOW.to));
    }
    unmount();
    renderTiles(locale, greenBadges({}));
    expect(tile("car")).not.toHaveTextContent(formats.date(OWNERSHIP_WINDOW.from));
    expect(tile("car")).toHaveTextContent(locale === "en" ? "No adverse findings in the evidence provided." : "לא נמצאו ממצאים חריגים במידע שהוצג.");
  });

  it("045 GP-1, AC-11: names each uncovered claims stretch on Seller and on the grey Car", async () => {
    const params = { ...OWNERSHIP_WINDOW, gaps: [{ from: OWNERSHIP_WINDOW.from, to: "2024-08-01" }, { from: "2026-05-20", to: OWNERSHIP_WINDOW.to }] };
    renderTiles(locale, [
      {
        badge: "seller",
        colour: "yellow",
        reasons: [{ rule_id: "seller.claims_not_covered", level: "colour", params, fact_ids: [] }],
        coverage: { present: 2, possible: 3, missing: ["claims_report"] },
      },
      {
        badge: "car",
        colour: "grey",
        reasons: [{ rule_id: "car.not_enough_shown", level: "colour", params, fact_ids: [] }],
        coverage: { present: 2, possible: 3, missing: ["claims_report"] },
      },
    ]);
    expect(tile("seller")).toHaveTextContent(labels.gaps);
    expect(tile("car")).toHaveTextContent(labels.gaps);
    await userEvent.click(tile("seller"));
    expect(panel("seller")).toHaveTextContent(labels.gaps);
  });

  it("045 LI-3, AC-10: a buyer reads which licence fields failed, without their values", async () => {
    const licence = (params: Record<string, unknown>): BadgeOut[] => [{
      badge: "seller",
      colour: "yellow",
      reasons: [{ rule_id: "seller.licence_incomplete", level: "colour", params, fact_ids: [] }],
      coverage: { present: 2, possible: 3, missing: ["vehicle_licence"] },
    }];
    const { unmount } = renderTiles(locale, licence({ unconfirmed: ["validity_date", "year"], different: [] }));
    expect(tile("seller")).toHaveTextContent(labels.licence);
    unmount();
    renderTiles(locale, licence({ unconfirmed: [], different: [{ field: "model", licence: "A4", registry: "A6" }] }));
    await userEvent.click(tile("seller"));
    expect(panel("seller")).toHaveTextContent(labels.model);
    for (const value of ["A4", "A6"]) {
      expect(tile("seller")).not.toHaveTextContent(value);
      expect(panel("seller")).not.toHaveTextContent(value);
    }
  });

  it("AC-5: shows a neutral headline for a grey Car badge", () => {
    renderTiles(locale, endingSoonListing(NOW).badges);
    expect(tile("car")).toHaveAttribute("data-colour", "grey");
    expect(tile("car")).toHaveTextContent(labels.grey);
  });
});

it("TB-2: unevaluated listings reserve two positions with no controls", () => {
  renderTiles("en", []);
  expect(screen.queryByRole("button")).not.toBeInTheDocument();
  expect(screen.getAllByText("Checks pending")).toHaveLength(2);
});
