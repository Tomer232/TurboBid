import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import type { BadgeOut, ListingDetailOut, ReasonOut } from "@/lib/api/types";
import { FACTS, liveListing } from "../../../test/fixtures.mjs";
import { renderInApp } from "../../../test/render";
import { BadgeList } from "./BadgeList";

const listing: ListingDetailOut = liveListing(Date.parse("2026-12-04T10:00:00Z"));

function renderBadges(locale: "en" | "he", badges: BadgeOut[] = listing.badges) {
  return renderInApp(
    <BadgeList
      badges={badges}
      documents={listing.documents}
      facts={listing.facts}
    />,
    { locale },
  );
}

function badgeRow(badge: string): HTMLElement {
  const row = document.querySelector<HTMLElement>(`[data-badge="${badge}"]`);
  if (!row) throw new Error(`no ${badge} row`);
  return row;
}

describe("badges on the seller page (C-9.a, C-12.a, D-12.a)", () => {
  it("shows Seller and Car in that order, whatever the API's order", () => {
    renderBadges("en");
    const names = [...document.querySelectorAll<HTMLElement>("[data-badge]")].map((row) => row.dataset.badge);
    expect(names).toEqual(["seller", "car"]);
  });

  it("shows the name, the colour and the first colour reason in the closed row", () => {
    renderBadges("en");
    const summary = within(badgeRow("car")).getByRole("button");
    expect(summary).toHaveAttribute("aria-expanded", "false");
    expect(summary).toHaveTextContent("Car");
    expect(summary).toHaveTextContent("Yellow");
    expect(summary).toHaveTextContent("Insurance claims found");
  });

  it("AC-6: separates notices from the colour reason in English, with a document source's quote and page", async () => {
    renderBadges("en");
    const car = badgeRow("car");
    await userEvent.click(within(car).getByText("Car"));
    expect(within(car).getByRole("button")).toHaveAttribute("aria-expanded", "true");
    const reasons = within(car).getAllByRole("listitem").filter((item) => item.querySelector("p"));
    expect(reasons.map((item) => item.querySelector("p")?.textContent)).toEqual([
      "Insurance claims found",
      "First used as leasing, rental, driving school or fleet car",
      "Open service campaign",
    ]);
    expect(within(car).getByText("Ministry of Transport registry, data as of", { exact: false })).toBeInTheDocument();
    expect(within(car).getByText("נזק חלקי לפגוש אחורי")).toBeInTheDocument();
    const damageSource = within(car).getByText("נזק חלקי לפגוש אחורי").closest("li")!;
    expect(damageSource).toHaveTextContent("Insurance claims report, page 2");
    expect(within(car).getByText("Based on 3 of 4 sources Missing: Service records")).toBeInTheDocument();
  });

  it("AC-6: renders the same reasons from the Hebrew catalogue", async () => {
    renderBadges("he");
    const car = badgeRow("car");
    await userEvent.click(within(car).getByText("הרכב"));
    expect(car).toHaveTextContent("שימוש ראשון בליסינג, השכרה, לימוד נהיגה או צי רכב");
    expect(car).toHaveTextContent("נמצאו תביעות ביטוח");
    expect(within(car).getByText("נזק חלקי לפגוש אחורי").closest("li")).toHaveTextContent(
      "דוח תביעות ביטוח, עמוד 2",
    );
  });

  it("C-12.a: names each fact's own source: registry with its date, seller, document", async () => {
    const reason: ReasonOut = {
      rule_id: "car.claims_found",
      level: "colour",
      params: {},
      fact_ids: [FACTS.registryOriginalUse, FACTS.sellerMileage, FACTS.claimDamage],
    };
    const badge: BadgeOut = { badge: "car", colour: "yellow", reasons: [reason], coverage: { present: 2, possible: 2, missing: [] } };
    const expected = {
      en: ["Ministry of Transport registry, data as of 01/12/2026", "Stated by the seller", "Insurance claims report, page 2"],
      he: ["מאגר משרד התחבורה, נתונים מתאריך", "לפי המוכר", "דוח תביעות ביטוח, עמוד 2"],
    } as const;
    for (const locale of ["en", "he"] as const) {
      const { unmount } = renderBadges(locale, [badge]);
      const sources = [...badgeRow("car").querySelectorAll("ul ul > li")].map((line) => line.textContent);
      expect(sources).toHaveLength(3);
      expected[locale].forEach((text, index) => expect(sources[index]).toContain(text));
      unmount();
    }
  });

  it("C-12: coverage names the document types that are missing", () => {
    const clean: ReasonOut = { level: "colour", rule_id: "car.clean", params: {}, fact_ids: [] };
    renderBadges("en", [{ badge: "car", colour: "green", reasons: [clean], coverage: { present: 1, possible: 2, missing: ["claims_report"] } }]);
    expect(badgeRow("car")).toHaveTextContent("Based on 1 of 2 sources Missing: Insurance claims report");
  });

  it("C-12.a: a fact the listing does not list shows no source line", () => {
    const unknown: ReasonOut = { level: "colour", rule_id: "car.clean", params: {}, fact_ids: ["f0000000-0000-4000-8000-0000000000ff"] };
    renderBadges("en", [{ badge: "car", colour: "green", reasons: [unknown], coverage: { present: 1, possible: 2, missing: [] } }]);
    const row = badgeRow("car");
    expect(row.querySelectorAll("ul ul")).toHaveLength(0);
    expect(row).not.toHaveTextContent("Ministry of Transport registry");
    expect(row).not.toHaveTextContent("Stated by the seller");
  });

  it("I-4.a: a quote keeps its own direction; a page number reads left to right", async () => {
    renderBadges("en");
    const quote = screen.getAllByText("נזק חלקי לפגוש אחורי")[0];
    expect(quote).toHaveAttribute("dir", "auto");
    const page = within(quote.closest("li")!).getByText("2");
    expect(page).toHaveAttribute("dir", "ltr");
  });

  it("a reason with no facts still shows its sentence", () => {
    const [noFacts] = renderBadges("en", [
      { badge: "car", colour: "grey", reasons: [{ rule_id: "car.not_enough_shown", level: "colour", params: {}, fact_ids: [] }], coverage: { present: 0, possible: 2, missing: [] } },
    ]).container.querySelectorAll("[data-badge]");
    expect(noFacts).toHaveTextContent("Too little evidence to judge the car.");
  });

  it("spec 022 AC-12: a mileage nobody verified is named with the typed mileage, in both languages", () => {
    const unverified: ReasonOut = { rule_id: "seller.mileage_unverified", level: "colour", params: { mileage: 31000 }, fact_ids: [FACTS.sellerMileage] };
    const badge: BadgeOut = { badge: "seller", colour: "yellow", reasons: [unverified], coverage: { present: 1, possible: 2, missing: [] } };
    const expected = {
      en: "The 31,000 km mileage is the seller's word only",
      he: "הקילומטראז׳ שהוזן, 31,000 ק״מ, הוא לפי דברי המוכר בלבד",
    } as const;
    for (const locale of ["en", "he"] as const) {
      const { unmount } = renderBadges(locale, [badge]);
      expect(badgeRow("seller")).toHaveTextContent(expected[locale]);
      expect(within(badgeRow("seller")).getAllByText("31,000")[0]).toHaveAttribute("dir", "ltr");
      unmount();
    }
  });

  it("TB-4, I-5: a model year keeps its digits without thousands separators", () => {
    renderBadges("en", [{
      badge: "seller",
      colour: "yellow",
      coverage: { present: 4, possible: 5, missing: ["vehicle_licence"] },
      reasons: [{ rule_id: "seller.licence_incomplete", level: "colour", params: { year: 2019 }, fact_ids: [] }],
    }]);
    expect(badgeRow("seller")).toHaveTextContent("The licence does not confirm model year 2019");
    expect(within(badgeRow("seller")).getAllByText("2019")[0]).toHaveAttribute("dir", "ltr");
  });

  it("never shows a badge without a reason, and logs it", () => {
    const logged = vi.spyOn(console, "error").mockImplementation(() => undefined);
    renderBadges("en", [{ ...listing.badges[0], reasons: [] }]);
    expect(document.querySelectorAll("[data-badge]")).toHaveLength(0);
    expect(logged).toHaveBeenCalledOnce();
  });
});
