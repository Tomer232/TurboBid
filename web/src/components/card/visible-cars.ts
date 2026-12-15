import type { RefObject } from "react";
import type { ListingOut } from "@/lib/api/types";

/** 065G: where on the page a car shows. */
export type CarSection = "carousel" | "row" | "list" | "search";

/** The facts a buyer could read on a card, as it shows them. */
export interface CarFacts {
  listingId: string;
  name: string;
  year: number | null;
  /** The registry colour the listing states, when it states one. */
  colour: string | null;
  price: number;
  /** 065H: the card's public cover photo, for a choice between cars; absent before 065H. */
  coverUrl?: string | null;
}

export interface Bounds {
  top: number;
  left: number;
  width: number;
  height: number;
}

/** One place a car showed at the instant of sending. The same car can show twice. */
export interface VisibleOccurrence extends CarFacts {
  /** 1-based, top to bottom, then in reading direction. */
  position: number;
  section: CarSection;
  bounds: Bounds;
  /** The carousel's shown slide and its number of slides; null outside the carousel. */
  slide: { index: number; count: number } | null;
}

export interface VisibleCars {
  viewGeneration: number;
  direction: "rtl" | "ltr";
  occurrences: readonly VisibleOccurrence[];
  /** Each car once, in the order it first shows. */
  listingIds: readonly string[];
  /** More than MOST_VISIBLE_CARS cars showed; the rest are left out, so no selection by
   * position or identity among them can be trusted. */
  overflow: boolean;
}

interface Registration {
  /** The element holding the car's photo (`data-car-photo`) and name line (`data-car-identity`),
   * read at capture, as a parent's element may attach after its child registers. */
  root: RefObject<HTMLElement | null>;
  section: CarSection;
  facts: CarFacts;
  slide: { index: number; count: number } | null;
}

export const MOST_VISIBLE_CARS = 32;
/** A card counts as seen when this share of its photo or of its name line shows. */
const SEEN_SHARE = 0.5;
/** Sample points per side of the photo or name line when testing what covers it. */
const SAMPLES_PER_SIDE = 4;

const registry = new Map<string, Registration>();

/** Adds one shown occurrence of a car, under a key unique to that occurrence. Returns its removal. */
export function registerVisibleCar(occurrence: string, registration: Registration): () => void {
  registry.set(occurrence, registration);
  return () => {
    if (registry.get(occurrence) === registration) registry.delete(occurrence);
  };
}

export function carFacts(listing: ListingOut, name: string): CarFacts {
  const car = listing.car;
  return {
    listingId: listing.id,
    name,
    year: "year" in car ? (car.year ?? null) : null,
    colour: "colour_he" in car ? (car.colour_he ?? null) : null,
    price: listing.current_price ?? listing.starting_price,
    coverUrl: listing.photos[0]?.url ?? null,
  };
}

type HitTest = (x: number, y: number) => Element | null;

interface CaptureOptions {
  viewGeneration: number;
  direction: "rtl" | "ltr";
  viewport?: Bounds;
  /** What the buyer sees at a point; the browser's topmost element by default. */
  hitTest?: HitTest;
}

/** 065G: the cars the buyer could see right now, read from layout alone. Call it before the
 * layout changes: the result is frozen and never follows later changes. */
export function captureVisibleCars({ viewGeneration, direction, viewport, hitTest }: CaptureOptions): VisibleCars {
  const view = viewport ?? { top: 0, left: 0, width: window.innerWidth, height: window.innerHeight };
  const topmost = hitTest ?? ((x, y) => document.elementFromPoint(x, y));
  const seen: Shown[] = [];
  for (const registration of registry.values()) {
    const element = registration.root.current;
    if (element?.isConnected && isSeen(element, view, topmost)) seen.push({ ...registration, element });
  }
  return freezeVisibleCars(viewGeneration, direction, inReadingOrder(seen, direction));
}

function isSeen(root: HTMLElement, view: Bounds, topmost: HitTest): boolean {
  if (root.closest("[hidden], [inert], [aria-hidden='true']")) return false;
  const parts = [root.querySelector("[data-car-photo]"), root.querySelector("[data-car-identity]")];
  return parts.some((part) => part instanceof HTMLElement && seenShare(part, root, view, topmost) >= SEEN_SHARE);
}

/** The share of sample points on `part` that lie in the view with the card itself on top there,
 * so an offscreen, clipped or covered part counts as not seen. */
function seenShare(part: HTMLElement, root: HTMLElement, view: Bounds, topmost: HitTest): number {
  const box = part.getBoundingClientRect();
  if (box.width <= 0 || box.height <= 0) return 0;
  let shown = 0;
  for (let column = 0; column < SAMPLES_PER_SIDE; column += 1) {
    for (let row = 0; row < SAMPLES_PER_SIDE; row += 1) {
      const x = box.left + ((column + 0.5) * box.width) / SAMPLES_PER_SIDE;
      const y = box.top + ((row + 0.5) * box.height) / SAMPLES_PER_SIDE;
      if (inside(view, x, y) && root.contains(topmost(x, y))) shown += 1;
    }
  }
  return shown / SAMPLES_PER_SIDE ** 2;
}

function inside(view: Bounds, x: number, y: number): boolean {
  return x >= view.left && x < view.left + view.width && y >= view.top && y < view.top + view.height;
}

interface Shown extends Registration {
  element: HTMLElement;
}

interface Placed extends Shown {
  bounds: Bounds;
}

/** Top to bottom; cards whose tops sit within the first card's upper half share a line, read
 * right to left in Hebrew and left to right in English. */
function inReadingOrder(seen: Shown[], direction: "rtl" | "ltr"): Placed[] {
  const placed = seen
    .map((shown) => ({ ...shown, bounds: boundsOf(shown.element) }))
    .sort((a, b) => a.bounds.top - b.bounds.top);
  const lines: Placed[][] = [];
  for (const card of placed) {
    const line = lines.at(-1);
    const first = line?.[0];
    if (line && first && card.bounds.top < first.bounds.top + first.bounds.height / 2) line.push(card);
    else lines.push([card]);
  }
  const inLine = direction === "rtl"
    ? (a: Placed, b: Placed) => b.bounds.left + b.bounds.width - (a.bounds.left + a.bounds.width)
    : (a: Placed, b: Placed) => a.bounds.left - b.bounds.left;
  return lines.flatMap((line) => line.sort(inLine));
}

function boundsOf(element: HTMLElement): Bounds {
  const { top, left, width, height } = element.getBoundingClientRect();
  return { top, left, width, height };
}

function freezeVisibleCars(viewGeneration: number, direction: "rtl" | "ltr", placed: Placed[]): VisibleCars {
  const listingIds: string[] = [];
  const occurrences: VisibleOccurrence[] = [];
  let overflow = false;
  for (const { facts, section, slide, bounds } of placed) {
    if (!listingIds.includes(facts.listingId)) {
      if (listingIds.length === MOST_VISIBLE_CARS) {
        overflow = true;
        continue;
      }
      listingIds.push(facts.listingId);
    }
    occurrences.push(
      Object.freeze({
        ...facts,
        position: occurrences.length + 1,
        section,
        bounds: Object.freeze({ ...bounds }),
        slide: slide && Object.freeze({ ...slide }),
      }),
    );
  }
  return Object.freeze({
    viewGeneration,
    direction,
    occurrences: Object.freeze(occurrences),
    listingIds: Object.freeze(listingIds),
    overflow,
  });
}
