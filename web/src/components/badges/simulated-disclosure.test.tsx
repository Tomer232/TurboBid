import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { CardBadges } from "@/components/card/CardBadges";
import type { Locale } from "@/i18n/routing";
import type { BadgeColourOut, BadgeOut, DisclosureGroup } from "@/lib/api/types";
import { liveListing } from "../../../test/fixtures.mjs";
import { renderInApp } from "../../../test/render";
import { useBadgeTip } from "./badge-headline";
import { BadgeRow } from "./BadgeRow";

const listing = liveListing(Date.parse("2026-12-12T10:00:00Z"));
const GROUPS: DisclosureGroup[] = ["basics", "service", "claims"];

/** Spec 064: the Seller badge listing-service publishes for a demo listing at a stage. */
function simulatedSeller(stage: 0 | 1 | 2 | 3): BadgeOut {
  return {
    badge: "seller",
    colour: stage ? "green" : "grey",
    seller_level: stage ? stage : null,
    headline_code: "simulated_disclosure",
    completed_groups: GROUPS.slice(0, stage),
    history_coverage: null,
    reasons: [{ rule_id: "seller.simulated_disclosure", severity: "disclosure", level: "colour", params: {}, fact_ids: [] }],
    coverage: { present: 0, possible: 3, missing: [] },
  };
}

function summary(badge: BadgeOut): BadgeColourOut {
  const { badge: name, colour, seller_level, headline_code, completed_groups } = badge;
  return { badge: name, colour, seller_level, headline_code, completed_groups, has_notice: false };
}

function Tip({ badge }: { badge: BadgeColourOut }) {
  return <p data-testid="tip">{useBadgeTip()(badge).join(" | ")}</p>;
}

const copy = {
  en: {
    level: (n: number) => `Simulated seller disclosure ${n} of 3 (demo listing)`,
    none: "Simulated seller disclosure — (demo listing)",
    short: (n: number) => `Seller ${n} · demo`,
    shortNone: "Seller — · demo",
    note: "this seller level is simulated for the presentation. No documents were checked.",
    state: "Simulated, not checked",
    earned: "Done",
    reason: "Simulated level for a demo listing; no documents were checked",
    groups: "Simulated for this demo, not checked:",
    tip: (n: number | string) => `Simulated level ${n}`,
  },
  he: {
    level: (n: number) => `גילוי המוכר מדומה ${n} מתוך 3 (מודעת הדמיה)`,
    none: "גילוי המוכר מדומה — (מודעת הדמיה)",
    short: (n: number) => `מוכר ${n} · הדמיה`,
    shortNone: "מוכר — · הדמיה",
    note: "רמת המוכר מדומה לצורך ההצגה. לא נבדקו מסמכים.",
    state: "מדומה, לא נבדק",
    earned: "הושלם",
    reason: "רמה מדומה למודעת הדגמה; לא נבדקו מסמכים",
    groups: "מדומה לצורך ההדגמה, לא נבדק:",
    tip: (n: number | string) => `רמה מדומה ${n}`,
  },
};

describe.each(["en", "he"] as const)("064 simulated Seller stages in %s", (locale: Locale & keyof typeof copy) => {
  const words = copy[locale];

  it.each([1, 2, 3] as const)("U-1: stage %i names its level as simulated, on the row and in detail", async (stage) => {
    renderInApp(<BadgeRow badges={[simulatedSeller(stage)]} documents={listing.documents} facts={listing.facts} view="buyer" />, { locale });
    const control = document.getElementById("badge-control-seller")!;
    expect(control).toHaveTextContent(words.level(stage));
    expect(control.querySelector("svg")).toHaveAttribute("data-shield-level", String(stage));
    expect(control).toHaveAccessibleName(new RegExp(words.groups));
    await userEvent.click(control);
    const panel = document.getElementById("badge-panel-seller")!;
    expect(panel).toHaveTextContent(words.note);
    expect(panel).toHaveTextContent(words.reason);
    for (const group of GROUPS.slice(0, stage)) {
      expect(panel.querySelector(`[data-group="${group}"]`)).toHaveTextContent(words.state);
    }
    expect(panel).not.toHaveTextContent(`: ${words.earned}`);
  });

  it("U-1: stage 0 shows the dash, labelled simulated, never the unconfirmed-licence sentence", () => {
    renderInApp(<BadgeRow badges={[simulatedSeller(0)]} documents={listing.documents} facts={listing.facts} view="buyer" />, { locale });
    const control = document.getElementById("badge-control-seller")!;
    expect(control).toHaveTextContent(words.none);
    expect(control.querySelector("svg")).toHaveAttribute("data-shield-level", "dash");
  });

  it("L-10: browse and Find cards carry the short simulated label and the same level", () => {
    renderInApp(<CardBadges badges={[summary(simulatedSeller(2))]} />, { locale });
    expect(document.querySelector('[data-badge-mark="seller"]')).toHaveTextContent(words.short(2));
    renderInApp(<CardBadges badges={[summary(simulatedSeller(0))]} />, { locale });
    expect(document.querySelectorAll('[data-badge-mark="seller"]')[1]).toHaveTextContent(words.shortNone);
  });

  it("L-10: the featured badge tip says simulated, never a completed group", () => {
    renderInApp(<Tip badge={summary(simulatedSeller(3))} />, { locale });
    expect(document.querySelector('[data-testid="tip"]')).toHaveTextContent(words.tip(3));
  });
});
