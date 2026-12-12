import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import type { BadgeOut, ListingDetailOut, ReasonOut } from "@/lib/api/types";
import { endingSoonListing, FACTS, liveListing, OWNERSHIP_WINDOW } from "../../../test/fixtures.mjs";
import { renderInApp } from "../../../test/render";
import { BadgeList } from "./BadgeList";
import { indexFactSources, ReasonSources } from "./ReasonSources";

const NOW = Date.parse("2026-12-04T10:00:00Z");
const listing: ListingDetailOut = liveListing(NOW);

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
    expect(summary).toHaveTextContent("Insurance claims were reported");
  });

  it("AC-6: separates notices from the colour reason in English, with a document source's quote and page", async () => {
    renderBadges("en");
    const car = badgeRow("car");
    await userEvent.click(within(car).getByText("Car"));
    expect(within(car).getByRole("button")).toHaveAttribute("aria-expanded", "true");
    const reasons = within(car).getAllByRole("listitem").filter((item) => item.querySelector("p"));
    expect(reasons.map((item) => item.querySelector("p")?.textContent)).toEqual([
      "Insurance claims were reported",
      "The car originally had commercial or fleet use",
      "Open service campaign",
    ]);
    const originReason = within(car).getByText("The car originally had commercial or fleet use");
    expect(originReason.closest("li")).toHaveTextContent("Ministry of Transport registry, data as of 01/12/2026");
    expect(within(car).getByText("נזק חלקי לפגוש אחורי")).toBeInTheDocument();
    const damageSource = within(car).getByText("נזק חלקי לפגוש אחורי").closest("li")!;
    expect(damageSource).toHaveTextContent("Insurance claims report, page 2");
    expect(within(car).getByText("Based on 2 of 3 sources Missing: Service records")).toBeInTheDocument();
  });

  it("AC-6: renders the same reasons from the Hebrew catalogue", async () => {
    renderBadges("he");
    const car = badgeRow("car");
    await userEvent.click(within(car).getByText("הרכב"));
    expect(car).toHaveTextContent("הרכב שימש במקור לצרכים מסחריים או כחלק מצי רכב");
    expect(car).toHaveTextContent("דווח על תביעות ביטוח");
    expect(within(car).getByText("נזק חלקי לפגוש אחורי").closest("li")).toHaveTextContent(
      "דוח תביעות ביטוח, עמוד 2",
    );
  });

  it("C-12.a: names each fact's own source: registry with its date, seller, document", () => {
    const factIds = [FACTS.registryOriginalUse, FACTS.sellerMileage, FACTS.claimDamage];
    const factSources = indexFactSources(listing.documents, listing.facts);
    const expected = {
      en: ["Ministry of Transport registry, data as of 01/12/2026", "Stated by the seller", "Insurance claims report, page 2"],
      he: ["מאגר משרד התחבורה, נתונים מתאריך", "לפי המוכר", "דוח תביעות ביטוח, עמוד 2"],
    } as const;
    for (const locale of ["en", "he"] as const) {
      const { unmount } = renderInApp(<ReasonSources factIds={factIds} factSources={factSources} />, { locale });
      const sources = screen.getAllByRole("listitem").map((line) => line.textContent);
      expect(sources).toHaveLength(3);
      expected[locale].forEach((text, index) => expect(sources[index]).toContain(text));
      unmount();
    }
  });

  it("C-12, 045 CV-1: coverage names the document types that are missing, never the inspection", () => {
    renderBadges("en", endingSoonListing(NOW).badges);
    expect(badgeRow("car")).toHaveTextContent("Based on 1 of 3 sources Missing: Insurance claims report and Service records");
  });

  it("C-12.a: a fact the listing does not list shows no source line", () => {
    const unknown: ReasonOut = { level: "colour", rule_id: "car.clean", params: OWNERSHIP_WINDOW, fact_ids: ["f0000000-0000-4000-8000-0000000000ff"] };
    renderBadges("en", [{ badge: "car", colour: "green", reasons: [unknown], coverage: { present: 1, possible: 2, missing: [] } }]);
    const row = badgeRow("car");
    expect(row.querySelectorAll("ul ul")).toHaveLength(0);
    expect(row).not.toHaveTextContent("Ministry of Transport registry");
    expect(row).not.toHaveTextContent("Stated by the seller");
  });

  it("spec 047 AC-5: a reason whose claims report the buyer payload left out keeps its text and has no source line", async () => {
    const claimsFound: ReasonOut = {
      rule_id: "car.claims_found",
      level: "colour",
      params: { document_type: "claims_report", issue_date: "2026-11-30" },
      fact_ids: [],
    };
    const notEnough: ReasonOut = { rule_id: "car.not_enough_shown", level: "notice", params: OWNERSHIP_WINDOW, fact_ids: [] };
    renderInApp(
      <BadgeList
        badges={[{ badge: "car", colour: "red", reasons: [claimsFound, notEnough], coverage: { present: 1, possible: 2, missing: [] } }]}
        documents={[]}
        facts={listing.facts}
      />,
    );
    const car = badgeRow("car");
    await userEvent.click(within(car).getByText("Car"));
    expect(car).toHaveTextContent("Insurance claims were reported");
    expect(car.querySelectorAll("ul ul")).toHaveLength(0);
    expect(car).not.toHaveTextContent("Insurance claims report");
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
      { badge: "seller", colour: "yellow", reasons: [{ rule_id: "seller.no_licence", level: "colour", params: {}, fact_ids: [] }], coverage: { present: 2, possible: 3, missing: ["vehicle_licence"] } },
    ]).container.querySelectorAll("[data-badge]");
    expect(noFacts).toHaveTextContent("No readable vehicle licence");
  });

  it("spec 022 AC-12: a mileage nobody verified is named with the typed mileage, in both languages", () => {
    const unverified: ReasonOut = { rule_id: "seller.mileage_unverified", level: "colour", params: { mileage: 31000 }, fact_ids: [FACTS.sellerMileage] };
    const badge: BadgeOut = { badge: "seller", colour: "yellow", reasons: [unverified], coverage: { present: 1, possible: 2, missing: [] } };
    const expected = {
      en: "The seller's reported mileage of 31,000 km still needs verification",
      he: "קריאת הקילומטראז׳ שמסר המוכר, 31,000 ק״מ, עדיין דורשת אימות",
    } as const;
    for (const locale of ["en", "he"] as const) {
      const { unmount } = renderBadges(locale, [badge]);
      expect(badgeRow("seller")).toHaveTextContent(expected[locale]);
      expect(within(badgeRow("seller")).getAllByText("31,000")[0]).toHaveAttribute("dir", "ltr");
      unmount();
    }
  });

  it.each([
    ["en", "02/03/2026", "A body repair was recorded on 02/03/2026"],
    ["he", "2.3.2026", "נרשם תיקון מרכב בתאריך 2.3.2026"],
  ] as const)("TB-4, I-5: a body repair date uses the %s date format", (locale, date, reasonText) => {
    renderBadges(locale, [{
      badge: "car",
      colour: "yellow",
      coverage: { present: 3, possible: 3, missing: [] },
      reasons: [{ rule_id: "car.body_repair", level: "colour", params: { date: "2026-03-02", count: 3 }, fact_ids: [] }],
    }]);
    expect(badgeRow("car")).toHaveTextContent(reasonText);
    expect(within(badgeRow("car")).getAllByText(date)[0]).toHaveAttribute("dir", "ltr");
  });

  it.each([
    [
      "en",
      "The licence's validity date and year could not be confirmed. Re-check the licence or upload a clearer copy.",
      "The licence's model is A4; the registry has A6. The licence's validity date is 31/01/2027; the registry has 31/01/2026.",
    ],
    [
      "he",
      "לא ניתן היה לאמת ברישיון את תאריך התוקף ושנת הייצור. יש לבדוק את הרישיון שוב או להעלות עותק ברור יותר.",
      "הדגם ברישיון: A4. במאגר משרד התחבורה: A6. תאריך התוקף ברישיון: 31.1.2027. במאגר משרד התחבורה: 31.1.2026.",
    ],
  ] as const)("045 LI-2, AC-10: the seller reads which licence fields failed, with both values, in %s", (locale, unconfirmed, different) => {
    const licence = (params: Record<string, unknown>): BadgeOut[] => [{
      badge: "seller",
      colour: "yellow",
      reasons: [{ rule_id: "seller.licence_incomplete", level: "colour", params, fact_ids: [] }],
      coverage: { present: 2, possible: 3, missing: ["vehicle_licence"] },
    }];
    const { unmount } = renderBadges(locale, licence({ unconfirmed: ["validity_date", "year"], different: [] }));
    expect(within(badgeRow("seller")).getByRole("listitem")).toHaveTextContent(unconfirmed);
    unmount();
    renderBadges(locale, licence({
      unconfirmed: [],
      different: [
        { field: "model", licence: "A4", registry: "A6" },
        { field: "validity_date", licence: "2027-01-31", registry: "2026-01-31" },
      ],
    }));
    expect(within(badgeRow("seller")).getByRole("listitem")).toHaveTextContent(different);
  });

  it("045 LI-1: a licence reason stored before 045 keeps its general sentence", () => {
    renderBadges("en", [{
      badge: "seller",
      colour: "yellow",
      reasons: [{ rule_id: "seller.licence_incomplete", level: "colour", params: {}, fact_ids: [] }],
      coverage: { present: 2, possible: 3, missing: ["vehicle_licence"] },
    }]);
    expect(badgeRow("seller")).toHaveTextContent("The vehicle licence does not confirm all required details");
  });

  it.each([
    ["en", "Claims history not shown for 01/07/2024 – 31/07/2026."],
    ["he", "היסטוריית התביעות לא הוצגה מ־1.7.2024 עד 31.7.2026."],
  ] as const)("045 GP-1, AC-11: the seller page names the uncovered claims stretch in %s", (locale, sentence) => {
    renderBadges(locale, [{
      badge: "seller",
      colour: "yellow",
      reasons: [{
        rule_id: "seller.claims_not_covered",
        level: "colour",
        params: { ...OWNERSHIP_WINDOW, gaps: [{ from: "2024-07-01", to: "2026-07-31" }] },
        fact_ids: [],
      }],
      coverage: { present: 2, possible: 3, missing: ["claims_report"] },
    }]);
    expect(within(badgeRow("seller")).getByRole("button")).toHaveTextContent(sentence);
    expect(within(badgeRow("seller")).getByRole("listitem")).toHaveTextContent(sentence);
  });

  it("never shows a badge without a reason, and logs it", () => {
    const logged = vi.spyOn(console, "error").mockImplementation(() => undefined);
    renderBadges("en", [{ ...listing.badges[0], reasons: [] }]);
    expect(document.querySelectorAll("[data-badge]")).toHaveLength(0);
    expect(logged).toHaveBeenCalledOnce();
  });
});
