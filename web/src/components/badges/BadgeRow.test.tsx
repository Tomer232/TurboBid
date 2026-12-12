import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import type { Locale } from "@/i18n/routing";
import type { BadgeOut } from "@/lib/api/types";
import {
  audiDisclosureBadges,
  carFinding,
  liveListing,
  retainedCollisionBadges,
  sellerDisclosure,
} from "../../../test/fixtures.mjs";
import { renderInApp } from "../../../test/render";
import { BadgeRow } from "./BadgeRow";

const NOW = Date.parse("2026-12-12T10:00:00Z");
const listing = liveListing(NOW);

function renderRow(badges: BadgeOut[], locale: Locale = "en", view: "buyer" | "seller" = "buyer") {
  return renderInApp(<BadgeRow badges={badges} documents={listing.documents} facts={listing.facts} view={view} />, { locale });
}

function control(badge: string): HTMLElement {
  return document.getElementById(`badge-control-${badge}`)!;
}

function panel(badge: string): HTMLElement {
  return document.getElementById(`badge-panel-${badge}`)!;
}

function segment(group: string): SVGPathElement {
  return control("seller").querySelector<SVGPathElement>(`[data-segment="${group}"]`)!;
}

const copy = {
  en: {
    two: "Seller disclosure 2 of 3",
    partial: "Partial vehicle history",
    completed: "Completed: Licence and odometer photo and Routine service.",
    covered: "Covered by evidence: 08/2026 – 11/2026.",
    uncovered: "No evidence for: 07/2024 – 07/2026.",
    collision: "Collision documented in 2020",
  },
  he: {
    two: "גילוי המוכר 2 מתוך 3",
    partial: "היסטוריית רכב חלקית",
    completed: "הושלמו: רישיון רכב ותמונת מד מרחק וטיפול תקופתי.",
    covered: "מכוסה במסמכים: מ־8.2026 עד 11.2026.",
    uncovered: "אין מסמכים עבור: מ־7.2024 עד 7.2026.",
    collision: "תאונה מתועדת משנת 2020",
  },
};

describe.each(["en", "he"] as const)("051e evidence row in %s", (locale) => {
  const labels = copy[locale];

  it("AC-2, AC-11: the Audi reads Seller 2 and partial history, with the real covered and missing months", async () => {
    renderRow(audiDisclosureBadges(), locale);
    expect([...document.querySelectorAll("[data-badge]")].map((item) => item.getAttribute("data-badge"))).toEqual(["seller", "car"]);
    expect(control("seller")).toHaveAccessibleName(`${labels.two}. ${labels.completed}`);
    expect(control("seller").querySelector("svg")).toHaveAttribute("data-shield-level", "2");
    expect(control("car")).toHaveTextContent(labels.partial);
    expect(control("car").querySelector("svg")).toHaveAttribute("data-car-colour", "grey");

    await userEvent.click(control("car"));
    expect(panel("car")).toBeVisible();
    expect(panel("car")).toHaveTextContent(labels.covered);
    expect(panel("car")).toHaveTextContent(labels.uncovered);
  });

  it("C-12, I-6: renders published rule codes, safe categories and date precision", async () => {
    const badges = audiDisclosureBadges();
    const car = badges.find((badge) => badge.badge === "car")!;
    car.colour = "yellow";
    car.headline_code = "car.significant_damage";
    car.reasons = [{
      rule_id: "car.significant_damage", level: "colour", severity: "yellow",
      params: { date: "2025-04-01", precision: "month" },
      fact_ids: [], source_categories: ["verified_evidence"],
    }];
    renderRow(badges, locale);
    expect(control("car")).toHaveTextContent(locale === "en" ? "Significant damage repair" : "תועד תיקון נזק משמעותי");
    await userEvent.click(control("car"));
    expect(panel("car")).toHaveTextContent(locale === "en" ? "04/2025" : "4.2025");
    expect(panel("car")).toHaveTextContent(locale === "en" ? "Verified evidence" : "ראיה מאומתת");
    expect(panel("car")).not.toHaveTextContent("significant_damage");
  });

  it("AC-11, W-9: the three strokes keep their physical sides in both directions", () => {
    renderRow(audiDisclosureBadges(), locale);
    // Right edge (x = 40) is basics, left edge (x = 4) is routine service, the peak is claims.
    expect(segment("basics").getAttribute("d")).toMatch(/^M40 /);
    expect(segment("service").getAttribute("d")).toMatch(/^M4 /);
    expect(segment("claims").getAttribute("d")).toContain("L22 2.6");
    expect(control("seller").querySelectorAll("svg[data-shield-level] path")).toHaveLength(3);
    expect([segment("basics"), segment("service"), segment("claims")].map((path) => path.dataset.earned)).toEqual(["true", "true", "false"]);
    expect(segment("basics")).toHaveClass("text-verified");
    expect(segment("claims")).toHaveClass("text-line-strong");
  });

  it("AC-3, AC-7: an earlier collision keeps its date apart from this ownership, with no source or link", async () => {
    renderRow(retainedCollisionBadges(), locale);
    expect(control("seller").querySelector("svg")).toHaveAttribute("data-shield-level", "3");
    expect(control("car")).toHaveTextContent(labels.collision);
    await userEvent.click(control("car"));
    const earlier = panel("car").querySelector<HTMLElement>('[data-history="earlier"]')!;
    const current = panel("car").querySelector<HTMLElement>('[data-history="current"]')!;
    expect(within(earlier).getByText(locale === "en" ? /^03\/2020:/ : /^3\.2020:/)).toBeInTheDocument();
    expect(earlier.querySelectorAll("a, ul ul")).toHaveLength(0);
    expect(current.querySelector('[data-rule="car.clean"]')).not.toBeNull();
    expect(current.querySelector('[data-rule="car.body_repair"]')).toBeNull();
  });
});

describe("051e Seller levels, the dash and the red override", () => {
  it.each([
    [["basics"], "1", "Seller disclosure 1 of 3"],
    [["basics", "service"], "2", "Seller disclosure 2 of 3"],
    [["basics", "claims"], "2", "Seller disclosure 2 of 3"],
    [["basics", "service", "claims"], "3", "Seller disclosure 3 of 3"],
  ] as const)("AC-1, AC-3: groups %j make level %s", (groups, level, headline) => {
    renderRow([sellerDisclosure({ groups: [...groups] })]);
    expect(control("seller").querySelector("svg")).toHaveAttribute("data-shield-level", level);
    expect(control("seller").querySelector("text")).toHaveTextContent(level);
    expect(control("seller")).toHaveTextContent(headline);
    for (const group of ["basics", "service", "claims"]) {
      expect(segment(group).dataset.earned).toBe(String((groups as readonly string[]).includes(group)));
    }
  });

  it("AC-1: without basics the shield holds a dash, says so in words, and lists any earned group in detail", async () => {
    renderRow([sellerDisclosure({ groups: ["service"] })]);
    expect(control("seller").querySelector("svg")).toHaveAttribute("data-shield-level", "dash");
    expect(control("seller").querySelector("text")).toHaveTextContent("—");
    expect(control("seller")).toHaveAccessibleName(
      "Seller disclosure: no level, the licence and odometer photo are not both confirmed. Completed: Routine service.",
    );
    await userEvent.click(control("seller"));
    const service = panel("seller").querySelector('[data-group="service"]');
    expect(service).toHaveTextContent("Routine service: Done");
    expect(panel("seller").querySelector('[data-group="basics"]')).toHaveTextContent("Not yet");
  });

  it("AC-8: an unresolved conflict turns the earned strokes red and keeps the groups in detail", async () => {
    renderRow([sellerDisclosure({ groups: ["basics", "service"], conflict: true })], "he");
    expect(control("seller")).toHaveTextContent("גילוי המוכר: סתירה שלא נפתרה");
    expect(segment("basics")).toHaveClass("text-flag");
    expect(segment("claims")).toHaveClass("text-line-strong");
    await userEvent.click(control("seller"));
    expect(panel("seller").querySelector('[data-group="service"]')).toHaveAttribute("data-earned", "true");
  });
});

describe("051e disclosure behaviour", () => {
  it("AC-11: native buttons open both sections in the page flow, by keyboard too, keeping focus", async () => {
    const user = userEvent.setup();
    renderRow(audiDisclosureBadges());
    expect(screen.getAllByRole("button")).toHaveLength(2);
    expect(panel("seller")).not.toBeVisible();
    await user.tab();
    expect(control("seller")).toHaveFocus();
    await user.keyboard("{Enter}");
    expect(control("seller")).toHaveAttribute("aria-expanded", "true");
    expect(control("seller")).toHaveFocus();
    await user.tab();
    await user.keyboard(" ");
    expect(panel("seller")).toBeVisible();
    expect(panel("car")).toBeVisible();
    expect(panel("car")).toHaveAccessibleName(/Partial vehicle history/);
    await user.keyboard(" ");
    expect(panel("car")).not.toBeVisible();
    expect(screen.getByText(/These checks do not replace an independent inspection before you buy\./)).toBeVisible();
  });

  it("AC-9: a notice has its own spoken label and never changes the finding", () => {
    renderRow(retainedCollisionBadges());
    expect(control("car")).toHaveAccessibleName(/Has a notice/);
    expect(control("car").querySelector("svg")).toHaveAttribute("data-car-colour", "yellow");
  });

  it("AC-6: an unknown ownership start shows no fabricated period", async () => {
    renderRow([carFinding({ colour: "grey", headline: "no_history", coverage: null, reasons: [{ rule_id: "car.not_enough_shown", level: "colour", params: {}, fact_ids: [] }] })]);
    expect(control("car")).toHaveTextContent("Too little evidence to judge");
    await userEvent.click(control("car"));
    expect(panel("car")).toHaveTextContent("The start of this ownership is not established");
    expect(panel("car")).not.toHaveTextContent("days covered");
  });

  it("a headline code this version does not know falls back to the colour headline", () => {
    renderRow([carFinding({ colour: "red", headline: "a_future_code", reasons: [{ rule_id: "car.mileage_rollback", level: "colour", params: {}, fact_ids: [] }] })]);
    expect(control("car")).toHaveTextContent("Serious finding");
  });

  it("051d: a listing-service without levels keeps its colour headlines and never shows a level", () => {
    renderRow(listing.badges);
    expect(control("seller").querySelector("svg")).toHaveAttribute("data-shield-level", "unknown");
    expect(control("seller").querySelector("text")).toBeNull();
    expect(control("seller")).toHaveTextContent("Disclosure complete");
    expect(control("car")).toHaveTextContent("Findings to review");
  });

  it("TB-2: an unchecked listing shows both badges as pending, with nothing to open", () => {
    renderRow([]);
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
    expect(screen.getByText("Seller disclosure not checked yet")).toBeInTheDocument();
    expect(screen.getByText("Vehicle history not checked yet")).toBeInTheDocument();
  });

  it("045 LI-3: buyers read which licence fields failed, never their values", async () => {
    const reasons = [{ rule_id: "seller.licence_incomplete", level: "colour" as const, params: { unconfirmed: [], different: [{ field: "model", licence: "A4", registry: "A6" }] }, fact_ids: [] }];
    renderRow([sellerDisclosure({ groups: ["service"], reasons })]);
    await userEvent.click(control("seller"));
    expect(panel("seller")).toHaveTextContent("Vehicle licence: model not confirmed.");
    expect(document.body).not.toHaveTextContent("A4");
  });
});
