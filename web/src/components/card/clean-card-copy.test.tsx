/** 065O/R · W-1, C-16, Q-11, Q-14, DJ-5 */
import { screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { useBadgeTip, useSpokenBadge } from "@/components/badges/badge-headline";
import { BadgeRow } from "@/components/badges/BadgeRow";
import type { Locale } from "@/i18n/routing";
import type { BadgeColourOut, BadgeOut, DisclosureGroup, ListingOut, ReasonOut } from "@/lib/api/types";
import { asCard, carFinding, liveListing, retainedCollisionBadges, sellerDisclosure } from "../../../test/fixtures.mjs";
import { renderInApp } from "../../../test/render";
import { CardBadges } from "./CardBadges";
import { ListingCard } from "./ListingCard";

const NOW = Date.parse("2026-12-15T10:00:00Z");
const GROUPS: DisclosureGroup[] = ["basics", "service", "claims"];
type Stage = 0 | 1 | 2 | 3;

// Words of a demo listing's simulated level in either language: none may reach a card.
const SIMULATION_WORDS = /Simulated|demo|מדומה|הדגמה|הדמיה/;

const CHECKED_PERIOD: ReasonOut = { rule_id: "car.history_covered", level: "colour", params: {}, fact_ids: [], severity: "green" };
const COMMERCIAL_ORIGIN: ReasonOut = { rule_id: "car.commercial_origin", level: "notice", params: {}, fact_ids: [], severity: "notice" };
const PERSONAL_IMPORT: ReasonOut = { rule_id: "car.personal_import", level: "notice", params: {}, fact_ids: [], severity: "notice" };

/** Spec 064: the Seller badge listing-service publishes for a demo listing at a stage. */
function simulatedSeller(stage: Stage): BadgeOut {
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

function clearCar(...notices: ReasonOut[]): BadgeOut {
  return carFinding({ colour: "green", headline: "clear_period", reasons: [CHECKED_PERIOD, ...notices] });
}

/** A Tucson on sale with the given badges, as browse and Find send it. */
function tucson(badges: BadgeOut[]): ListingOut {
  const listing = liveListing(NOW);
  const car = { ...listing.car, make_en: "Hyundai", make_he: "יונדאי", commercial_name: "Tucson", model_he: "טוסון", trim: "", year: 2021 };
  return asCard({ ...listing, car, badges }) as ListingOut;
}

const copy = {
  en: {
    seller: (stage: Stage) => (stage ? `Seller ${stage}` : "Seller —"),
    spoken: (stage: Stage) =>
      stage ? `Seller disclosure ${stage} of 3` : "Seller disclosure: no level, the licence and odometer photo are not both confirmed",
    tip: (stage: Stage) => (stage ? `Disclosure level ${stage}` : "Unverified"),
    title: "Hyundai Tucson 2021",
    finding: "No adverse findings in the period checked",
    why: "SUV · ₪95,000, in the lower half of these matches",
    commercial: "Notice: Originally commercial",
    both: "Notice: Originally commercial and Personal import",
    collision: "Collision documented",
    notices: "Notices",
  },
  he: {
    seller: (stage: Stage) => (stage ? `מוכר ${stage}` : "מוכר —"),
    spoken: (stage: Stage) =>
      stage ? `גילוי המוכר ${stage} מתוך 3` : "גילוי המוכר: אין דרגה, רישיון הרכב ותמונת מד המרחק לא אומתו שניהם",
    tip: (stage: Stage) => (stage ? `רמת גילוי ${stage}` : "טרם אומת"),
    title: "Hyundai Tucson 2021",
    finding: "תקין בתקופה שנבדקה",
    why: "רכב שטח · ‏95,000 ₪, בחצי הזול של ההתאמות",
    commercial: "הערה: מקור מסחרי",
    both: "הערה: מקור מסחרי ויבוא אישי",
    collision: "תאונה מתועדת",
    notices: "הערות",
  },
};

function Spoken({ badge }: { badge: BadgeColourOut }) {
  const spoken = useSpokenBadge();
  const tip = useBadgeTip();
  return (
    <>
      <p data-testid="spoken">{spoken(badge)}</p>
      <p data-testid="tip">{tip(badge).join(" | ")}</p>
    </>
  );
}

function summary(badge: BadgeOut): BadgeColourOut {
  return tucson([badge]).badges[0];
}

describe.each(["en", "he"] as const)("065O clean buyer cards in %s", (locale: Locale & keyof typeof copy) => {
  const words = copy[locale];

  it.each([0, 1, 2, 3] as const)("O1: a stage %i card shows and says the level with no demo words", (stage) => {
    renderInApp(<ListingCard listing={tucson([simulatedSeller(stage), clearCar()])} why={{ text: words.why, language: locale }} />, { locale });
    const card = screen.getByRole("article");
    expect(card.textContent).not.toMatch(SIMULATION_WORDS);
    const mark = card.querySelector('[data-badge-mark="seller"]')!;
    expect(mark.querySelector('span[aria-hidden="true"]')).toHaveTextContent(words.seller(stage));
    expect(mark.querySelector("svg")).toHaveAttribute("data-shield-level", stage ? String(stage) : "dash");
    expect(card).toHaveTextContent(words.why);
  });

  it.each([0, 1, 2, 3] as const)("O1: the hero's spoken mark and tip for stage %i name no simulation and no completed group", (stage) => {
    renderInApp(<Spoken badge={summary(simulatedSeller(stage))} />, { locale });
    const spoken = screen.getByTestId("spoken").textContent!;
    const tip = screen.getByTestId("tip").textContent!;
    expect(spoken).not.toMatch(SIMULATION_WORDS);
    expect(tip).not.toMatch(SIMULATION_WORDS);
    expect(spoken).toBe(words.spoken(stage));
    expect(tip).toBe(words.tip(stage));
  });

  it("O1: the sample Tucson card shows its name, seller level, car finding and match facts", () => {
    renderInApp(<ListingCard listing={tucson([simulatedSeller(2), clearCar(COMMERCIAL_ORIGIN)])} why={{ text: words.why, language: locale }} />, { locale });
    const card = screen.getByRole("article");
    expect(screen.getByRole("heading", { level: 3 })).toHaveTextContent(words.title);
    expect(card.querySelector('[data-badge-mark="seller"]')).toHaveTextContent(words.seller(2));
    expect(card.querySelector('[data-badge-mark="car"]')).toHaveTextContent(words.finding);
    expect(card.querySelector('[data-badge-mark="car"]')).toHaveAttribute("data-colour", "green");
    expect(card).toHaveTextContent(words.why);
    expect(card.textContent).not.toMatch(SIMULATION_WORDS);
  });

  it("O2: seller-authored words survive unchanged", () => {
    const title = { en: "Tucson demo drive", he: "טוסון לנסיעת הדגמה" };
    const listing = tucson([simulatedSeller(2)]);
    renderInApp(<ListingCard listing={{ ...listing, title, title_source: { en: "manual", he: "manual" } }} />, { locale });
    expect(screen.getByRole("heading", { level: 3 })).toHaveTextContent(title[locale]);
  });

  it("O2: a genuine level and a normal listing are unchanged", () => {
    renderInApp(<CardBadges badges={[summary(sellerDisclosure({ groups: ["basics", "service"] }))]} />, { locale });
    expect(document.querySelector('[data-badge-mark="seller"]')).toHaveTextContent(words.seller(2));
  });

  it("O1: a documented collision retains its finding and severity", () => {
    renderInApp(<ListingCard listing={tucson(retainedCollisionBadges())} />, { locale });
    const car = screen.getByRole("article").querySelector('[data-badge-mark="car"]');
    expect(car).toHaveTextContent(words.collision);
    expect(car).toHaveAttribute("data-colour", "yellow");
  });

  it("R1, R2: the card keeps the notice mark only while a badge has a notice", () => {
    renderInApp(<CardBadges badges={[summary(clearCar(COMMERCIAL_ORIGIN))]} />, { locale });
    const mark = document.querySelector('[data-badge-mark="car"]')!;
    expect(mark.textContent).toContain("!");
    expect(mark).toHaveTextContent(words.notices);
    expect(mark).not.toHaveTextContent(words.commercial);
    renderInApp(<CardBadges badges={[summary(clearCar())]} />, { locale });
    expect(document.querySelectorAll('[data-badge-mark="car"]')[1].textContent).not.toContain("!");
  });

  it("R1, R2: the car page names the commercial origin notice to hover, keyboard and touch", async () => {
    const listing = liveListing(NOW);
    renderInApp(<BadgeRow badges={[clearCar(COMMERCIAL_ORIGIN)]} documents={listing.documents} facts={listing.facts} view="buyer" />, { locale });
    const control = document.getElementById("badge-control-car")!;
    expect(control.querySelector("[data-notice]")).toHaveAttribute("title", words.commercial);
    expect(control).toHaveAccessibleName(new RegExp(words.commercial));
    expect(control.querySelector('svg[data-car-colour="green"]')).not.toBeNull();
    const user = userEvent.setup();
    control.focus();
    await user.keyboard("{Enter}");
    expect(document.getElementById("badge-panel-car")).toBeVisible();
    await user.keyboard("{Enter}");
    await user.pointer({ keys: "[TouchA]", target: control });
    expect(document.getElementById("badge-panel-car")).toBeVisible();
    expect(document.querySelector('#badge-panel-car [data-rule="car.commercial_origin"]')).not.toBeNull();
  });

  it("R2: a different reason is named too, and two are listed together", () => {
    const listing = liveListing(NOW);
    renderInApp(<BadgeRow badges={[clearCar(COMMERCIAL_ORIGIN, PERSONAL_IMPORT)]} documents={listing.documents} facts={listing.facts} view="buyer" />, { locale });
    expect(document.querySelector("#badge-control-car [data-notice]")).toHaveAttribute("title", words.both);
  });

  it("R2: missing history alone shows no notice mark and no invented warning", () => {
    const listing = liveListing(NOW);
    const noHistory = carFinding({ colour: "grey", headline: "no_history", coverage: null, reasons: [{ rule_id: "car.registry_only", level: "colour", params: {}, fact_ids: [], severity: "grey" }] });
    renderInApp(<BadgeRow badges={[noHistory]} documents={listing.documents} facts={listing.facts} view="buyer" />, { locale });
    expect(document.querySelector("#badge-control-car [data-notice]")).toBeNull();
    expect(document.getElementById("badge-control-car")).not.toHaveAccessibleName(/Notice|Has a notice/);
    renderInApp(<CardBadges badges={[summary(noHistory)]} />, { locale });
    expect(document.querySelector('[data-badge-mark="car"]')!.textContent).not.toContain("!");
  });
});
