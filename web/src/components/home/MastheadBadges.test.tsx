import { act, fireEvent, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MESSAGES } from "@/i18n/messages";
import type { BadgeColourOut, BadgeOut, ListingOut } from "@/lib/api/types";
import { asCard, carFinding, endingSoonListing, liveListing, sellerDisclosure } from "../../../test/fixtures.mjs";
import { renderInApp } from "../../../test/render";
import { Masthead } from "./Masthead";

// Spec 059B RC-4: each badge mark is its own button whose tip lists, in one to three words per
// item, only that badge's evidence: the groups the seller earned or a conflict, or the car's finding.

const NOW = Date.parse("2026-12-06T10:00:00Z");
const MAZDA = asCard(liveListing(NOW)) as ListingOut;
const TOYOTA = asCard(endingSoonListing(NOW)) as ListingOut;

type Group = "basics" | "service" | "claims";
type Name = "seller" | "car";

function withBadges(badges: BadgeOut[]): ListingOut {
  return asCard({ ...liveListing(NOW), badges }) as ListingOut;
}

function seller(groups: Group[], conflict = false) {
  return sellerDisclosure({ groups, conflict });
}

function car(headline: string, colour: "green" | "yellow" | "red" | "grey" = "yellow") {
  return carFinding({ colour, headline, reasons: [{ rule_id: "car.x", level: "colour", params: {}, fact_ids: [] }] });
}

function mark(name: Name): HTMLElement {
  return document.querySelector<HTMLElement>(`[data-badge-mark="${name}"]`)!;
}

function badgeButton(name: Name): HTMLElement {
  return mark(name).closest("button")!;
}

/** A badge's tip, found through its button's description as a screen reader would. */
function tipOf(name: Name): HTMLElement {
  return document.getElementById(badgeButton(name).getAttribute("aria-describedby")!)!;
}

function tipItems(name: Name): string[] {
  return [...tipOf(name).children].map((item) => item.textContent ?? "");
}

function openTips(): Name[] {
  return (["seller", "car"] as const).filter((name) => !tipOf(name).hidden);
}

function tap(element: Element) {
  fireEvent.pointerDown(element, { pointerType: "touch" });
  fireEvent.click(element);
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
  vi.stubGlobal("matchMedia", () => ({ matches: false }));
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("059B RC-4: short badge tips", () => {
  it("B3: two level-2 sellers name their own groups, never the missing one or a count", () => {
    renderInApp(<Masthead listings={[withBadges([seller(["basics", "service"]), car("partial_history", "grey")])]} />);
    expect(tipItems("seller")).toEqual(["Licence & mileage", "Service records"]);
    expect(tipItems("car")).toEqual(["Partial history"]);
    expect(badgeButton("seller")).not.toBe(badgeButton("car"));
    expect(badgeButton("seller")).toHaveAccessibleName("Seller disclosure 2 of 3");
    expect(badgeButton("car")).toHaveAccessibleName("Car: Partial vehicle history");
    for (const name of ["seller", "car"] as const) expect(badgeButton(name)).not.toHaveAttribute("aria-label");
  });

  it("B3: the other level-2 seller", () => {
    renderInApp(<Masthead listings={[withBadges([seller(["basics", "claims"]), car("clear_period", "green")])]} />);
    expect(tipItems("seller")).toEqual(["Licence & mileage", "Claims history"]);
    expect(document.body).not.toHaveTextContent(/of 3\b.*Service records|2\/3|Upload|Add /);
  });

  it.each([
    ["en", ["Licence & mileage", "Service records", "Claims history"], "Evidence conflict", "Unverified"],
    ["he", ["רישיון וקילומטראז׳", "תיעוד טיפולים", "היסטוריית תביעות"], "סתירה בנתונים", "טרם אומת"],
  ] as const)("B3: %s words for every group, a conflict beside earned groups, and no group", (locale, groups, conflict, none) => {
    const { unmount } = renderInApp(<Masthead listings={[withBadges([seller(["basics", "service", "claims"]), car("clear_period")])]} />, { locale });
    expect(tipItems("seller")).toEqual(groups);
    unmount();
    const second = renderInApp(<Masthead listings={[withBadges([seller(["basics"], true), car("clear_period")])]} />, { locale });
    expect(tipItems("seller")).toEqual([groups[0], conflict]);
    second.unmount();
    renderInApp(<Masthead listings={[withBadges([seller([]), car("clear_period")])]} />, { locale });
    expect(tipItems("seller")).toEqual([none]);
  });

  it.each([
    ["no_history", "Insufficient evidence", "אין מספיק מידע"],
    ["partial_history", "Partial history", "היסטוריה חלקית"],
    ["collision_documented", "Collision documented", "תאונה מתועדת"],
    ["clear_period", "Checked period clear", "התקופה שנבדקה תקינה"],
    ["claim_extent_unknown", "Claim recorded", "נרשמה תביעה"],
    ["missed_service", "Missed service", "טיפול לא בוצע"],
    ["safety_repair", "Safety damage repaired", "נזק בטיחותי תוקן"],
    ["mileage_reversal", "Mileage reversal", "ירידה בקילומטראז׳"],
    ["serious_damage", "Serious damage", "נזק חמור"],
    ["car.total_loss_or_theft", "Loss or theft", "אובדן או גניבה"],
    ["car.registry_modification", "Registry modification", "שינוי במרשם"],
  ])("B3: the car finding %s in English and Hebrew", (code, english, hebrew) => {
    const listing = withBadges([seller(["basics"]), car(code)]);
    const { unmount } = renderInApp(<Masthead listings={[listing]} />);
    expect(tipItems("car")).toEqual([english]);
    unmount();
    renderInApp(<Masthead listings={[listing]} />, { locale: "he" });
    expect(tipItems("car")).toEqual([hebrew]);
  });

  it("B3: notices are named beside the finding", () => {
    const listing = withBadges([seller(["basics"]), car("clear_period")]);
    renderInApp(<Masthead listings={[{ ...listing, badges: listing.badges.map((b) => ({ ...b, has_notice: b.badge === "car" })) }]} />);
    expect(tipItems("car")).toEqual(["Checked period clear", "Notices"]);
  });

  it("B3: pending checks are not absent ones; older summaries never invent a level", () => {
    const { unmount } = renderInApp(<Masthead listings={[{ ...MAZDA, badges: [] }]} />);
    expect([tipItems("seller"), tipItems("car")]).toEqual([["Checks pending"], ["Checks pending"]]);
    unmount();
    // An 051 summary from before completed_groups names its level only.
    const levelOnly: BadgeColourOut[] = [
      { badge: "seller", colour: "green", has_notice: false, seller_level: 2, headline_code: "level" },
      { badge: "car", colour: "grey", has_notice: false, seller_level: null, headline_code: "an_unknown_code" },
    ];
    const second = renderInApp(<Masthead listings={[{ ...MAZDA, badges: levelOnly }]} />);
    expect([tipItems("seller"), tipItems("car")]).toEqual([["Disclosure level 2"], ["Grey"]]);
    second.unmount();
    // A pre-051 summary has a colour only.
    renderInApp(<Masthead listings={[TOYOTA]} />);
    expect([tipItems("seller"), tipItems("car")]).toEqual([["Yellow"], [expect.any(String)]]);
    expect(tipItems("seller")).not.toContainEqual(expect.stringMatching(/level|\d/i));
  });

  it("B3: every tip item in both languages is one to three words", () => {
    const leaves = (node: unknown): string[] =>
      typeof node === "string" ? [node] : Object.values(node as object).flatMap(leaves);
    for (const locale of ["en", "he"] as const) {
      const badges = MESSAGES[locale].badges as Record<string, unknown>;
      for (const text of leaves(badges.tip)) {
        expect(text.replace("{level}", "2").trim().split(/\s+/).length, `${locale}: ${text}`).toBeLessThanOrEqual(3);
      }
    }
  });

  it.each([
    ["en", ["Licence & mileage", "Service records"], ["Checked period clear"]],
    ["he", ["רישיון וקילומטראז׳", "תיעוד טיפולים"], ["התקופה שנבדקה תקינה"]],
  ] as const)("B3: %s hover opens only the badge under the pointer", (locale, sellerItems, carItems) => {
    renderInApp(<Masthead listings={[withBadges([seller(["basics", "service"]), car("clear_period")])]} />, { locale });
    expect(openTips()).toEqual([]);
    for (const [name, items] of [["seller", sellerItems], ["car", carItems]] as const) {
      fireEvent.pointerEnter(badgeButton(name).parentElement!, { pointerType: "mouse" });
      expect(openTips()).toEqual([name]);
      expect(screen.getByRole("tooltip")).toHaveTextContent(items.join(""));
      fireEvent.pointerLeave(badgeButton(name).parentElement!, { pointerType: "mouse" });
      expect(openTips()).toEqual([]);
    }
  });

  it.each(["en", "he"] as const)("B3: %s keyboard focus opens one tip at a time; Escape and blur close it", (locale) => {
    renderInApp(<Masthead listings={[withBadges([seller(["basics", "service"]), car("clear_period")])]} />, { locale });
    act(() => badgeButton("seller").focus());
    expect(openTips()).toEqual(["seller"]);
    act(() => badgeButton("car").focus());
    expect(openTips()).toEqual(["car"]);
    fireEvent.keyDown(badgeButton("car"), { key: "Escape" });
    expect(openTips()).toEqual([]);
    fireEvent.click(badgeButton("car"));
    expect(openTips()).toEqual(["car"]);
    act(() => badgeButton("car").blur());
    expect(openTips()).toEqual([]);
  });

  it.each(["en", "he"] as const)("B3: %s a tap opens only that badge; the other badge, outside or a second tap closes it", (locale) => {
    renderInApp(<Masthead listings={[withBadges([seller(["basics"]), car("clear_period")]), TOYOTA]} />, { locale });
    const heading = screen.getByRole("heading", { level: 1 });
    const shown = heading.textContent;
    tap(mark("car"));
    expect(openTips()).toEqual(["car"]);
    act(() => vi.advanceTimersByTime(20000));
    expect(heading).toHaveTextContent(shown!);
    tap(mark("seller"));
    expect(openTips()).toEqual(["seller"]);
    fireEvent.pointerDown(document.body, { pointerType: "touch" });
    expect(openTips()).toEqual([]);
    tap(mark("car"));
    tap(mark("car"));
    expect(openTips()).toEqual([]);
    for (const name of ["seller", "car"] as const) expect(badgeButton(name).closest("a")).toBeNull();
  });

  it.each(["en", "he"] as const)("U3.2a: %s one tip at a time when the mouse rests on one mark and focus is on the other", (locale) => {
    renderInApp(<Masthead listings={[withBadges([seller(["basics", "service"]), car("clear_period")])]} />, { locale });
    fireEvent.pointerEnter(badgeButton("seller").parentElement!, { pointerType: "mouse" });
    expect(openTips()).toEqual(["seller"]);
    act(() => badgeButton("car").focus());
    expect(openTips()).toEqual(["car"]);
    expect(screen.getAllByRole("tooltip")).toHaveLength(1);
    fireEvent.pointerEnter(badgeButton("seller").parentElement!, { pointerType: "mouse" });
    expect(openTips()).toEqual(["seller"]);
    act(() => badgeButton("car").blur());
    expect(openTips()).toEqual(["seller"]);
  });

  it("U3.2a: the open tip takes its own line under the marks, not a place over the facts", () => {
    renderInApp(<Masthead listings={[withBadges([seller(["basics"]), car("clear_period")])]} />);
    const line = document.querySelector<HTMLElement>("[data-badge-tips]")!;
    expect(line).not.toBeVisible();
    tap(mark("seller"));
    expect(line).toBeVisible();
    expect(line).toContainElement(screen.getByRole("tooltip"));
    expect(document.querySelector("[data-badge-pair]")).not.toContainElement(line);
  });

  it("U3.2a: the pointer can move onto the open tip, and a tap on the tip neither closes it nor opens the car", () => {
    renderInApp(<Masthead listings={[withBadges([seller(["basics"]), car("clear_period")])]} />);
    const root = badgeButton("seller").parentElement!;
    fireEvent.pointerEnter(root, { pointerType: "mouse" });
    fireEvent.pointerLeave(root, { pointerType: "mouse", relatedTarget: tipOf("seller") });
    expect(openTips()).toEqual(["seller"]);
    fireEvent.pointerLeave(tipOf("seller"), { pointerType: "mouse" });
    expect(openTips()).toEqual([]);
    tap(mark("seller"));
    fireEvent.pointerDown(tipOf("seller"), { pointerType: "touch" });
    fireEvent.click(tipOf("seller"));
    expect(openTips()).toEqual(["seller"]);
    expect(tipOf("seller").closest("a")).toBeNull();
  });
});
