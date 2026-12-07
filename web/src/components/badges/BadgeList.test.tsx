import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import type { BadgeOut, ListingDetailOut } from "@/lib/api/types";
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

describe("badges on the listing page (C-9.a, C-12.a, D-12.a)", () => {
  it("shows identity, history and condition in that order, whatever the API's order", () => {
    renderBadges("en");
    const names = [...document.querySelectorAll<HTMLElement>("[data-badge]")].map((row) => row.dataset.badge);
    expect(names).toEqual(["identity", "history", "condition"]);
  });

  it("shows the name, the colour and the first reason in the closed row", () => {
    renderBadges("en");
    const summary = within(badgeRow("history")).getByRole("button");
    expect(summary).toHaveAttribute("aria-expanded", "false");
    expect(summary).toHaveTextContent("History");
    expect(summary).toHaveTextContent("Yellow");
    expect(summary).toHaveTextContent("First used as leasing, rental, driving school or fleet car");
  });

  it("AC-6: opens to both reasons in English, with a document source's quote and page", async () => {
    renderBadges("en");
    const history = badgeRow("history");
    await userEvent.click(within(history).getByText("History"));
    expect(within(history).getByRole("button")).toHaveAttribute("aria-expanded", "true");
    const reasons = within(history).getAllByRole("listitem").filter((item) => item.querySelector("p"));
    expect(reasons.map((item) => item.querySelector("p")?.textContent)).toEqual([
      "First used as leasing, rental, driving school or fleet car",
      "Partial damage claims",
    ]);
    expect(within(history).getByText("Ministry of Transport registry, data as of", { exact: false })).toBeInTheDocument();
    expect(within(history).getByText("נזק חלקי לפגוש אחורי")).toBeInTheDocument();
    const damageSource = within(history).getByText("נזק חלקי לפגוש אחורי").closest("li")!;
    expect(damageSource).toHaveTextContent("Insurance claims report, page 2");
    expect(within(history).getByText("Based on 2 of 2 documents")).toBeInTheDocument();
  });

  it("AC-6: renders the same reasons from the Hebrew catalogue", async () => {
    renderBadges("he");
    const history = badgeRow("history");
    await userEvent.click(within(history).getByText("היסטוריה"));
    expect(history).toHaveTextContent("שימוש ראשון בליסינג, השכרה, לימוד נהיגה או צי רכב");
    expect(history).toHaveTextContent("תביעות על נזק חלקי");
    expect(within(history).getByText("נזק חלקי לפגוש אחורי").closest("li")).toHaveTextContent(
      "דוח תביעות ביטוח, עמוד 2",
    );
  });

  it("C-12.a: names each fact's own source: registry with its date, seller, document", async () => {
    const reason = {
      rule_id: "history.partial_claims",
      params: { claims: 1 },
      fact_ids: [FACTS.registryOriginalUse, FACTS.sellerMileage, FACTS.claimDamage],
    };
    const badge: BadgeOut = { badge: "history", colour: "yellow", reasons: [reason], coverage: { present: 2, possible: 2, missing: [] } };
    const expected = {
      en: ["Ministry of Transport registry, data as of 01/12/2026", "Stated by the seller", "Insurance claims report, page 2"],
      he: ["מאגר משרד התחבורה, נתונים מתאריך", "לפי המוכר", "דוח תביעות ביטוח, עמוד 2"],
    } as const;
    for (const locale of ["en", "he"] as const) {
      const { unmount } = renderBadges(locale, [badge]);
      const sources = [...badgeRow("history").querySelectorAll("ul ul > li")].map((line) => line.textContent);
      expect(sources).toHaveLength(3);
      expected[locale].forEach((text, index) => expect(sources[index]).toContain(text));
      unmount();
    }
  });

  it("C-12: coverage names the document types that are missing", () => {
    const clean = { rule_id: "history.clean", params: {}, fact_ids: [] };
    renderBadges("en", [{ badge: "history", colour: "green", reasons: [clean], coverage: { present: 1, possible: 2, missing: ["claims_report"] } }]);
    expect(badgeRow("history")).toHaveTextContent("Based on 1 of 2 documents Missing: Insurance claims report");
  });

  it("C-12.a: a fact the listing does not list shows no source line", () => {
    const unknown = { rule_id: "history.clean", params: {}, fact_ids: ["f0000000-0000-4000-8000-0000000000ff"] };
    renderBadges("en", [{ badge: "history", colour: "green", reasons: [unknown], coverage: { present: 1, possible: 2, missing: [] } }]);
    const row = badgeRow("history");
    expect(row.querySelectorAll("ul ul")).toHaveLength(0);
    expect(row).not.toHaveTextContent("Ministry of Transport registry");
    expect(row).not.toHaveTextContent("Stated by the seller");
  });

  it("I-4.a: a quote keeps its own direction; a page number reads left to right", async () => {
    renderBadges("en");
    const quote = screen.getAllByText("רפידות בלם קדמיות שחוקות")[0];
    expect(quote).toHaveAttribute("dir", "auto");
    const page = within(quote.closest("li")!).getByText("3");
    expect(page).toHaveAttribute("dir", "ltr");
  });

  it("a reason with no facts still shows its sentence", () => {
    const [noFacts] = renderBadges("en", [
      { badge: "condition", colour: "grey", reasons: [{ rule_id: "condition.no_evidence", params: {}, fact_ids: [] }], coverage: { present: 0, possible: 2, missing: [] } },
    ]).container.querySelectorAll("[data-badge]");
    expect(noFacts).toHaveTextContent("No inspection or garage invoices");
  });

  it("spec 022 AC-12: a mileage nobody verified is named with the typed mileage, in both languages", () => {
    const unverified = { rule_id: "history.mileage_unverified", params: { mileage: 31000 }, fact_ids: [FACTS.sellerMileage] };
    const badge: BadgeOut = { badge: "history", colour: "yellow", reasons: [unverified], coverage: { present: 1, possible: 2, missing: [] } };
    const expected = {
      en: "The 31000 km mileage is the seller's word only: neither the registry nor a document confirms it",
      he: "הקילומטראז׳ שהוזן, 31000 ק״מ, הוא לפי דברי המוכר בלבד",
    } as const;
    for (const locale of ["en", "he"] as const) {
      const { unmount } = renderBadges(locale, [badge]);
      expect(badgeRow("history")).toHaveTextContent(expected[locale]);
      unmount();
    }
  });

  it("never shows a badge without a reason, and logs it", () => {
    const logged = vi.spyOn(console, "error").mockImplementation(() => undefined);
    renderBadges("en", [{ ...listing.badges[0], reasons: [] }]);
    expect(document.querySelectorAll("[data-badge]")).toHaveLength(0);
    expect(logged).toHaveBeenCalledOnce();
  });
});
