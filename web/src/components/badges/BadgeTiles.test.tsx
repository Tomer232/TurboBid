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
    commercial: "First used as leasing, rental, driving school or fleet car",
    recall: "Open service campaign",
    claims: "Insurance claims found",
    clean: "No claims from",
    checked: "The Car badge covers the current owner's period, up to three years.",
    gaps: "Uncovered periods",
  },
  he: {
    seller: "כל האסמכתאות הוצגו",
    car: "יש ממצאים שכדאי לבדוק",
    grey: "אין מספיק מידע להערכה",
    notice: "הערות לתג הרכב",
    commercial: "שימוש ראשון בליסינג, השכרה, לימוד נהיגה או צי רכב",
    recall: "קריאת שירות פתוחה",
    claims: "נמצאו תביעות ביטוח",
    clean: "אין תביעות מ־",
    checked: "תג הרכב מתייחס לתקופת הבעלות הנוכחית בלבד, עד שלוש שנים",
    gaps: "תקופות ללא כיסוי",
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
    renderTiles(locale, badges.map((badge) => ({ ...badge, reasons: badge.reasons.map((reason) => ({ ...reason, params: {} })) })));
    expect(tile("car")).not.toHaveTextContent(formats.date(OWNERSHIP_WINDOW.from));
    expect(tile("car")).toHaveTextContent(locale === "en" ? "No adverse findings in the evidence provided." : "לא נמצאו ממצאים חריגים במידע שהוצג.");
  });

  it("TB-4, C-12: lists each uncovered claims period in the expanded reason", async () => {
    const gaps = [{ from: "2024-05-06", to: "2024-08-01" }, { from: "2026-05-20", to: "2026-11-09" }];
    renderTiles(locale, [{
      badge: "seller",
      colour: "yellow",
      reasons: [{ rule_id: "seller.claims_not_covered", level: "colour", params: { ...OWNERSHIP_WINDOW, gaps }, fact_ids: [] }],
      coverage: { present: 3, possible: 4, missing: ["claims_report"] },
    }]);
    await userEvent.click(tile("seller"));
    const rows = within(panel("seller")).getByText(labels.gaps).parentElement!.querySelectorAll("li");
    expect(rows).toHaveLength(2);
    for (const [index, gap] of gaps.entries()) {
      expect(rows[index]).toHaveTextContent(createFormats(locale).date(gap.from));
      expect(rows[index]).toHaveTextContent(createFormats(locale).date(gap.to));
      expect(rows[index].querySelectorAll('[dir="ltr"]')).toHaveLength(2);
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
