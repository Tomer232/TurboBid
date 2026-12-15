import type { VisibleCars, VisibleOccurrence } from "@/components/card/visible-cars";
import { coloursIn, namesOfCar, type CarReference, type Colour } from "./car-words";

/** 065H: which shown cars a buyer's reference picks, from the frozen view of the turn. */

/** The public facts of a car beyond its card, as the listing service states them: the
 * spellings of its make and model in both languages, the colour its photos show, and whether
 * it is still live. */
export interface PublicCarFacts {
  listingId: string;
  aliases: readonly string[];
  photoColour: string | null;
  /** False once the listing service reports it closed or removed; unknown otherwise. */
  live?: boolean;
}

/** A car a reference can pick, once per listing. */
export interface Candidate {
  listingId: string;
  names: ReadonlySet<string>;
  /** The registry colour, and the colour its photos show when known. */
  colours: readonly Colour[];
  photoColours: readonly Colour[];
  year: number | null;
  price: number;
}

export type ClarifyReason = "no_match" | "several_match" | "no_target" | "overflow" | "colour_conflict" | "unavailable";

export type Resolution =
  | { kind: "found"; listingIds: string[] }
  /** The buyer must choose: `listingIds` are the choices, none when nothing matched. */
  | { kind: "unclear"; reason: ClarifyReason; listingIds: string[] }
  /** The words point at no car of their own. */
  | { kind: "unreferenced" };

/** The most cars one clarification offers. */
export const MOST_CHOICES = 4;

const LISTING_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu;

export function isListingId(value: string): boolean {
  return LISTING_ID.test(value);
}

/** The shown cars, once each in the order they first show, without a car the listing service
 * reports gone or an identifier that is not a listing's. */
export function candidatesOf(visible: VisibleCars, facts: ReadonlyMap<string, PublicCarFacts> = new Map()): Candidate[] {
  const candidates: Candidate[] = [];
  for (const listingId of visible.listingIds) {
    const occurrence = visible.occurrences.find((shown) => shown.listingId === listingId);
    const known = facts.get(listingId);
    if (!occurrence || !isListingId(listingId) || known?.live === false) continue;
    candidates.push({
      listingId,
      names: namesOfCar([occurrence.name, ...(known?.aliases ?? [])]),
      colours: occurrence.colour ? coloursIn(occurrence.colour, { strict: false }) : [],
      photoColours: known?.photoColour ? coloursIn(known.photoColour, { strict: false }) : [],
      year: occurrence.year,
      price: occurrence.price,
    });
  }
  return candidates;
}

interface Pool {
  /** Shown cars first, in view order, then cars resolved earlier that no longer show. */
  candidates: readonly Candidate[];
  occurrences: readonly VisibleOccurrence[];
  overflow: boolean;
  /** A comparison or "both": several matching cars are all meant. */
  wantsSeveral: boolean;
}

/** Picks the cars `reference` describes. Names, colours and year combine: one car must have
 * every one of them, while a comparison or "both" may name each car by its own. A position,
 * side or price then picks among the cars they leave. */
export function resolveReference(reference: CarReference, pool: Pool): Resolution {
  const features = featuresOf(reference, pool.candidates);
  const selects = reference.price !== null || reference.side !== null || reference.ordinal !== null;
  if (features.length === 0 && !selects) return { kind: "unreferenced" };

  const several = pool.wantsSeveral || reference.plural;
  let matches = features.length > 0 ? bestMatches(pool.candidates, features) : [...pool.candidates];
  // "The green Toyota" is not the blue one on screen: a car matching only some words is not it.
  if (!several) matches = matches.filter((car) => features.every((feature) => feature(car)));
  if (pool.overflow && !(features.length === 0 && reference.ordinal?.from === "start" && !reference.side && !reference.price)) {
    // Cars past the cap went unrecorded, so a match among the recorded ones may not be the only one.
    return unclear("overflow", matches);
  }
  if (reference.ordinal) matches = byOrdinal(matches, pool.occurrences, reference.ordinal);
  if (reference.side) matches = bySide(matches, pool.occurrences, reference.side);
  if (reference.price) matches = byPrice(matches, reference.price);

  if (matches.length === 0) return { kind: "unclear", reason: "no_match", listingIds: [] };
  const conflicted = matches.filter((car) => colourConflicts(car, reference.colours));
  if (conflicted.length > 0) return unclear("colour_conflict", matches);
  if (matches.length === 1 || several) {
    return { kind: "found", listingIds: matches.map((car) => car.listingId) };
  }
  return unclear("several_match", matches);
}

function unclear(reason: ClarifyReason, cars: readonly Candidate[]): Resolution {
  return { kind: "unclear", reason, listingIds: cars.slice(0, MOST_CHOICES).map((car) => car.listingId) };
}

type Feature = (car: Candidate) => boolean;

/** Every name, colour and year the words state. A soft name counts only when a car carries it. */
function featuresOf(reference: CarReference, candidates: readonly Candidate[]): Feature[] {
  const soft = reference.softNames.filter((name) => candidates.some((car) => car.names.has(name)));
  return [
    ...[...reference.names, ...soft].map((name) => (car: Candidate) => car.names.has(name)),
    ...reference.colours.map((colour) => (car: Candidate) => car.colours.includes(colour) || car.photoColours.includes(colour)),
    ...(reference.year === null ? [] : [(car: Candidate) => car.year === reference.year]),
  ];
}

/** The cars that match some feature and that no other car outmatches: with "the blue Toyota",
 * a blue Toyota beats a red Toyota and a blue Kia; with "the Toyota and the Mitsubishi" both
 * stay, as neither has what the other has. */
function bestMatches(candidates: readonly Candidate[], features: Feature[]): Candidate[] {
  const matched = candidates
    .map((car) => ({ car, has: features.map((feature) => feature(car)) }))
    .filter(({ has }) => has.some(Boolean));
  const outmatches = (a: boolean[], b: boolean[]) => a.every((has, index) => has || !b[index]) && a.some((has, index) => has && !b[index]);
  return matched.filter(({ has }) => !matched.some((other) => outmatches(other.has, has))).map(({ car }) => car);
}

/** Counts among the shown cars, each once, in view order. */
function byOrdinal(cars: Candidate[], occurrences: readonly VisibleOccurrence[], ordinal: NonNullable<CarReference["ordinal"]>): Candidate[] {
  const shown = new Set(occurrences.map((occurrence) => occurrence.listingId));
  const ordered = cars.filter((car) => shown.has(car.listingId));
  if (ordinal.index + ordinal.count > ordered.length) return [];
  const start = ordinal.from === "start" ? ordinal.index : ordered.length - ordinal.index - ordinal.count;
  return ordered.slice(start, start + ordinal.count);
}

/** The car at the right or left end of the topmost line of matching cards. */
function bySide(cars: Candidate[], occurrences: readonly VisibleOccurrence[], side: "right" | "left"): Candidate[] {
  const ids = new Set(cars.map((car) => car.listingId));
  const shown = occurrences.filter((occurrence) => ids.has(occurrence.listingId));
  const first = shown[0];
  if (!first) return [];
  const line = shown.filter(({ bounds }) => bounds.top < first.bounds.top + first.bounds.height / 2);
  const edge = (bounds: VisibleOccurrence["bounds"]) => (side === "right" ? bounds.left + bounds.width : -bounds.left);
  const furthest = Math.max(...line.map(({ bounds }) => edge(bounds)));
  const picked = new Set(line.filter(({ bounds }) => furthest - edge(bounds) < 1).map(({ listingId }) => listingId));
  return cars.filter((car) => picked.has(car.listingId));
}

function byPrice(cars: Candidate[], price: "cheapest" | "dearest"): Candidate[] {
  if (cars.length === 0) return [];
  const prices = cars.map((car) => car.price);
  const target = price === "cheapest" ? Math.min(...prices) : Math.max(...prices);
  return cars.filter((car) => car.price === target);
}

/** The buyer named a colour that the registry and the photos disagree on for this car. */
function colourConflicts(car: Candidate, colours: readonly Colour[]): boolean {
  if (car.colours.length === 0 || car.photoColours.length === 0) return false;
  return colours.some((colour) => car.colours.includes(colour) !== car.photoColours.includes(colour));
}
