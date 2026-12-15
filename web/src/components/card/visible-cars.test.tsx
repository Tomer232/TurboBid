import { act } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { asCard, liveListing } from "../../../test/fixtures.mjs";
import { renderInApp } from "../../../test/render";
import { ListingCard } from "./ListingCard";
import { captureVisibleCars, MOST_VISIBLE_CARS, registerVisibleCar, type Bounds, type CarFacts, type CarSection } from "./visible-cars";

const NOW = Date.parse("2026-12-04T10:00:00Z");
const VIEWPORT: Bounds = { top: 0, left: 0, width: 1200, height: 800 };

interface Placed {
  element: HTMLElement;
  bounds: Bounds;
}

/** A page laid out by hand: each card's box, its photo in the top three quarters and its name
 * line below, and any element covering part of the view, topmost first. */
const layers: Placed[] = [];
const removals: (() => void)[] = [];

function box(element: HTMLElement, bounds: Bounds): void {
  element.getBoundingClientRect = () =>
    ({ ...bounds, right: bounds.left + bounds.width, bottom: bounds.top + bounds.height, x: bounds.left, y: bounds.top }) as DOMRect;
}

function addCard(listingId: string, bounds: Bounds, section: CarSection = "row", facts: Partial<CarFacts> = {}): HTMLElement {
  const card = document.createElement("article");
  const photo = document.createElement("div");
  photo.setAttribute("data-car-photo", "");
  const name = document.createElement("h3");
  name.setAttribute("data-car-identity", "");
  card.append(photo, name);
  document.body.append(card);
  box(card, bounds);
  box(photo, { ...bounds, height: bounds.height * 0.75 });
  box(name, { ...bounds, top: bounds.top + bounds.height * 0.75, height: bounds.height * 0.25 });
  layers.push({ element: card, bounds });
  removals.push(
    registerVisibleCar(`${listingId}@${layers.length}`, {
      root: { current: card },
      section,
      facts: { listingId, name: listingId, year: 2020, colour: null, price: 100_000, ...facts },
      slide: null,
    }),
  );
  return card;
}

/** Something above the cards, like the sticky composer. */
function cover(bounds: Bounds): void {
  const element = document.createElement("div");
  document.body.append(element);
  layers.unshift({ element, bounds });
}

function hitTest(x: number, y: number): Element | null {
  const hit = layers.find(({ bounds }) => x >= bounds.left && x < bounds.left + bounds.width && y >= bounds.top && y < bounds.top + bounds.height);
  return hit?.element ?? document.body;
}

function capture(direction: "rtl" | "ltr" = "rtl", viewport = VIEWPORT) {
  return captureVisibleCars({ viewGeneration: 1, direction, viewport, hitTest });
}

function at(left: number, top: number): Bounds {
  return { top, left, width: 300, height: 200 };
}

afterEach(() => {
  removals.splice(0).forEach((remove) => remove());
  layers.splice(0);
  document.body.replaceChildren();
});

describe("065G G1, G2: the cars in view at the instant of sending", () => {
  it("G2: reads lines top to bottom, right to left in Hebrew and left to right in English", () => {
    addCard("a", at(0, 300));
    addCard("b", at(320, 310));
    addCard("c", at(640, 300));
    addCard("top", { top: 0, left: 0, width: 1200, height: 280 }, "carousel");

    expect(capture("rtl").listingIds).toEqual(["top", "c", "b", "a"]);
    expect(capture("ltr").listingIds).toEqual(["top", "a", "b", "c"]);
    expect(capture("ltr").occurrences.map((car) => car.position)).toEqual([1, 2, 3, 4]);
  });

  it("G1: one Toyota shown twice keeps both places and counts once by identity", () => {
    addCard("toyota", { top: 0, left: 0, width: 1200, height: 280 }, "carousel");
    addCard("toyota", at(0, 300));
    addCard("kia", at(320, 300));

    const seen = capture("ltr");
    expect(seen.occurrences.map((car) => [car.listingId, car.section, car.position])).toEqual([
      ["toyota", "carousel", 1],
      ["toyota", "row", 2],
      ["kia", "row", 3],
    ]);
    expect(seen.listingIds).toEqual(["toyota", "kia"]);
  });

  it("G1: two different blue cars both show, with their colour and facts", () => {
    addCard("mitsubishi", at(0, 0), "search", { colour: "כחול", name: "Mitsubishi Outlander", year: 2021, price: 120_000 });
    addCard("hyundai", at(320, 0), "search", { colour: "כחול כהה", name: "Hyundai i30", year: 2019, price: 80_000 });

    const [first, second] = capture("ltr").occurrences;
    expect(first).toMatchObject({ listingId: "mitsubishi", colour: "כחול", name: "Mitsubishi Outlander", year: 2021, price: 120_000 });
    expect(second).toMatchObject({ listingId: "hyundai", colour: "כחול כהה", section: "search" });
    expect(first.bounds).toEqual(at(0, 0));
  });

  it("G1: leaves out a card scrolled off screen and keeps one whose photo is half in view", () => {
    addCard("above", at(0, -400));
    addCard("half", at(320, -75));
    addCard("below", at(640, 900));

    expect(capture().listingIds).toEqual(["half"]);
  });

  it("G1: leaves out a card under the sticky composer, and keeps one whose name line still shows", () => {
    addCard("covered", at(0, 600));
    addCard("named", at(320, 600));
    cover({ top: 600, left: 0, width: 300, height: 200 });
    cover({ top: 600, left: 320, width: 300, height: 150 });

    expect(capture().listingIds).toEqual(["named"]);
  });

  it("G1: leaves out a hidden pane's card, a lazy card not yet laid out and a removed card", () => {
    const pane = document.createElement("div");
    pane.hidden = true;
    document.body.append(pane);
    pane.append(addCard("hidden", at(0, 0)));
    const lazy = addCard("lazy", at(320, 0));
    box(lazy.querySelector("[data-car-photo]")!, { top: 0, left: 320, width: 0, height: 0 });
    box(lazy.querySelector("[data-car-identity]")!, { top: 0, left: 320, width: 0, height: 0 });
    addCard("removed", at(640, 0)).remove();
    addCard("shown", at(0, 300));

    expect(capture().listingIds).toEqual(["shown"]);
  });

  it("G1: the captured cars stay as they were while the page changes before the reply", () => {
    addCard("first", at(0, 0));
    const seen = capture();
    removals.splice(0).forEach((remove) => remove());
    addCard("later", at(0, 0));

    expect(seen.listingIds).toEqual(["first"]);
    expect(Object.isFrozen(seen)).toBe(true);
    expect(Object.isFrozen(seen.occurrences[0])).toBe(true);
    expect(Object.isFrozen(seen.occurrences[0].bounds)).toBe(true);
    expect(() => (seen.listingIds as string[]).push("x")).toThrow();
  });

  it(`keeps at most ${MOST_VISIBLE_CARS} distinct cars and marks the rest as overflow`, () => {
    for (let index = 0; index < MOST_VISIBLE_CARS + 2; index += 1) {
      addCard(`car-${index}`, { top: Math.floor(index / 6) * 100, left: (index % 6) * 100, width: 90, height: 90 });
    }
    addCard("car-0", { top: 700, left: 0, width: 90, height: 90 });

    const seen = capture("ltr");
    expect(seen.listingIds).toHaveLength(MOST_VISIBLE_CARS);
    expect(seen.overflow).toBe(true);
    expect(seen.occurrences.at(-1)?.listingId).toBe("car-0");
  });

  it("G2: a card leaves the register when it unmounts, and a mounted card joins it", () => {
    const { container, unmount } = renderInApp(<ListingCard listing={asCard(liveListing(NOW))} section="row" />);
    const card = container.querySelector("article")!;
    box(card, at(0, 0));
    box(card.querySelector("[data-car-photo]")!, { top: 0, left: 0, width: 300, height: 150 });
    box(card.querySelector("[data-car-identity]")!, { top: 160, left: 0, width: 300, height: 40 });
    const inCard = () => card;

    const seen = captureVisibleCars({ viewGeneration: 3, direction: "ltr", viewport: VIEWPORT, hitTest: inCard });
    expect(seen.occurrences).toEqual([
      expect.objectContaining({ listingId: liveListing(NOW).id, section: "row", name: "Mazda 3 Sport 2019", price: 72_500, slide: null }),
    ]);
    expect(seen.viewGeneration).toBe(3);

    act(unmount);
    expect(captureVisibleCars({ viewGeneration: 3, direction: "ltr", viewport: VIEWPORT, hitTest: inCard }).occurrences).toEqual([]);
  });
});
