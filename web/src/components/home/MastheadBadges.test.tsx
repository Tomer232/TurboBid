import { act, fireEvent, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MESSAGES } from "@/i18n/messages";
import type { BadgeColourOut, BadgeOut, ListingOut } from "@/lib/api/types";
import { asCard, carFinding, endingSoonListing, liveListing, sellerDisclosure } from "../../../test/fixtures.mjs";
import { renderInApp } from "../../../test/render";
import { Masthead } from "./Masthead";

// Spec 059B RC-4: the masthead's two badge marks are one button whose tip lists, in one to three
// words per item, only the groups the seller earned, an actual conflict or the car's finding.

const NOW = Date.parse("2026-12-06T10:00:00Z");
const MAZDA = asCard(liveListing(NOW)) as ListingOut;
const TOYOTA = asCard(endingSoonListing(NOW)) as ListingOut;

type Group = "basics" | "service" | "claims";

function withBadges(badges: BadgeOut[]): ListingOut {
  return asCard({ ...liveListing(NOW), badges }) as ListingOut;
}

function seller(groups: Group[], conflict = false) {
  return sellerDisclosure({ groups, conflict });
}

function car(headline: string, colour: "green" | "yellow" | "red" | "grey" = "yellow") {
  return carFinding({ colour, headline, reasons: [{ rule_id: "car.x", level: "colour", params: {}, fact_ids: [] }] });
}

function mark(name: "seller" | "car"): HTMLElement {
  return document.querySelector<HTMLElement>(`[data-badge-mark="${name}"]`)!;
}

function badgeButton(): HTMLElement {
  return mark("seller").closest("button")!;
}

/** The tip, found through the button's description as a screen reader would. */
function tipOf(): HTMLElement {
  return document.getElementById(badgeButton().getAttribute("aria-describedby")!)!;
}

/** One badge's items in the tip, after its caption. */
function tipItems(name: "seller" | "car"): string[] {
  const section = tipOf().querySelector(`[data-badge-tip="${name}"]`)!;
  return [...section.children].slice(1).map((item) => item.textContent ?? "");
}

function tipOpen(): boolean {
  return !tipOf().hidden;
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
    expect(mark("seller")).toHaveAccessibleName("Seller disclosure 2 of 3");
    expect(badgeButton()).toHaveAccessibleName(/^Seller disclosure 2 of 3 ?Car: Partial vehicle history$/);
    expect(badgeButton()).not.toHaveAttribute("aria-label");
    expect(tipOf().querySelector('[data-badge-tip="seller"]')!.firstChild).toHaveTextContent("Seller");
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

  it("B3: hover and keyboard focus open the tip; Escape and blur close it", () => {
    renderInApp(<Masthead listings={[withBadges([seller(["basics", "service"]), car("clear_period")])]} />);
    const button = badgeButton();
    expect(tipOpen()).toBe(false);
    fireEvent.pointerEnter(button.parentElement!, { pointerType: "mouse" });
    expect(tipOpen()).toBe(true);
    expect(screen.getByRole("tooltip")).toHaveTextContent("SellerLicence & mileageService recordsVehicleChecked period clear");
    fireEvent.pointerLeave(button.parentElement!, { pointerType: "mouse" });
    expect(tipOpen()).toBe(false);
    act(() => button.focus());
    expect(tipOpen()).toBe(true);
    fireEvent.keyDown(button, { key: "Escape" });
    expect(tipOpen()).toBe(false);
    fireEvent.click(button);
    expect(tipOpen()).toBe(true);
    act(() => button.blur());
    expect(tipOpen()).toBe(false);
  });

  it("B3: a tap opens it, a tap outside or a second tap closes it, and the car never changes", () => {
    renderInApp(<Masthead listings={[withBadges([seller(["basics"]), car("clear_period")]), TOYOTA]} />);
    const heading = screen.getByRole("heading", { level: 1 });
    tap(mark("car"));
    expect(tipOpen()).toBe(true);
    act(() => vi.advanceTimersByTime(20000));
    expect(heading).toHaveTextContent("Mazda 3 Sport 2019");
    fireEvent.pointerDown(document.body, { pointerType: "touch" });
    expect(tipOpen()).toBe(false);
    tap(mark("car"));
    tap(mark("car"));
    expect(tipOpen()).toBe(false);
    expect(badgeButton().closest("a")).toBeNull();
  });
});
