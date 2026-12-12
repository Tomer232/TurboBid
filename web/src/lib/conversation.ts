import type { FindChoice, FindFilters, FindGuidance, FindOut, ListingDetailOut, Problem, QuestionOut } from "./api/types";
import { isPersonalImport } from "./car";

/** Spec 049 §1: the conversation replaces the single-turn layout from the second buyer turn. */
export const TURNS_BEFORE_CONVERSATION = 2;

/** What the chat bar on the current page talks about (§5). A search refines the results on
 * screen, if any; a car takes questions unless it is closed or the buyer's own (§6). */
export type Subject =
  | { kind: "search"; refining: boolean }
  | { kind: "listing"; listingId: string; title: string; canAsk: boolean };

/** The public facts of a car the buyer opened, kept for a private comparison (§7). A null value
 * is one the listing does not state. */
export interface ComparedCar {
  listingId: string;
  title: string;
  year: number | null;
  mileage: number | null;
  price: number | null;
  ownerCount: number | null;
  gearbox: string | null;
  fuel: string | null;
}

export type SearchAction = SearchTurn | FindChoice;

export type Search =
  | { kind: "found"; answer: FindOut; words: string }
  | { kind: "narrowed"; filters: FindFilters; words: string };

export interface SearchTurn extends FindGuidance {
  kind: "search";
  id: string;
  text: string;
  status: "pending" | "found" | "failed";
  /** The words sent to "find me a car": the earlier refinements of this search and this one. */
  searchText: string;
  filters: FindFilters | null;
  /** How many cars "find me a car" answered with; null when the results came from the filters. */
  count: number | null;
}

/** A question about one car. Every part of it stays bound to `listingId` (§6). */
export interface QuestionTurn {
  kind: "question";
  id: string;
  text: string;
  listingId: string;
  title: string;
  status: "pending" | "answered" | "private" | "refused";
  question: QuestionOut | null;
  privateOutcome: "declined" | "failed" | null;
  problem: Problem | null;
}

export interface ComparisonTurn {
  kind: "comparison";
  id: string;
  text: string;
  /** The two cars compared, or null when fewer than two were opened. */
  cars: [ComparedCar, ComparedCar] | null;
}

export type Turn = SearchTurn | QuestionTurn | ComparisonTurn;

/** §7: a short message after a search narrows or widens it; a longer one starts a new search. */
const MOST_REFINEMENT_WORDS = 6;

// Spec 024 SA-1: a plate number alone is about the visitor's own car, never a refinement.
const PLATE_ALONE = /^\s*\d[\d\s-]{5,9}\d\s*$/;

/** True when `words` reads as a refinement of the search on screen rather than a new one. */
export function isRefinement(words: string): boolean {
  const trimmed = words.trim();
  if (trimmed === "" || PLATE_ALONE.test(trimmed)) return false;
  return trimmed.split(/\s+/).length <= MOST_REFINEMENT_WORDS;
}

/** §7: let the server interpret later requirements in context. Validate the combined
 * length before submission instead of silently discarding earlier requirements. */
export function refinedSearchText(searchSoFar: string, words: string): string {
  return [searchSoFar, words.trim()].join("\n");
}

// §7: a reference to both cars takes precedence over evidence terms such as mileage.
const TWO_CARS_EN = /\b(?:(?:two|both|2) (?:cars|vehicles|listings)|both of them|these two|those two|(?:other|previous|first|second|last) (?:one|car|vehicle|listing))\b/iu;
const TWO_CARS_HE = /(?:שני|שתי) (?:ה?(?:רכבים|מכוניות|מודעות)|אלה|אלו)|(?:הרכב|המכונית|המודעה) (?:הקודמ|האחר|הראשו|השני)/u;
const COMPARE = /\b(?:compare|comparison|comparing)\b|(?:^|\s)(?:ל?השוו|תשוו|השוה|תשוה)/iu;
const VERSUS = /\b(?:versus|vs)\b|(?:^|\s)(?:מול|לעומת)(?:\s|$)/iu;
const UNCLEAR_EN = /\b(?:which (?:one|is|of|has|would|do|car|vehicle)|between (?:them|the two)|cheaper|more expensive|better than|difference between|both of these|they differ|the other|either of them)\b/iu;
const UNCLEAR_HE = /איזה מהם|איזו מהן|מי מהם|מי מהן|בין שניהם|בין שתיהן|ביניהם|ביניהן|מה ההבדל|יותר זול|זול יותר|עדיף|שניהם|שתיהן/u;

export function asksForComparison(words: string): boolean {
  const text = words.trim().replace(/\s+/g, " ");
  if (TWO_CARS_EN.test(text) || TWO_CARS_HE.test(text) || COMPARE.test(text)) return true;
  // A mileage check against the dashboard compares two sources on the same listing.
  const odometer = /\bodometer\b|מד (?:המרחק|הקילומטרים)/iu.test(text);
  const mileage = /\bmileage\b|קילומטראז/iu.test(text);
  return VERSUS.test(text) && !(odometer && mileage);
}

/** Unclear references never reach the public question endpoint. Ask for a narrower question. */
export function mayReferToOtherCar(words: string): boolean {
  const text = words.replace(/\s+/g, " ");
  return UNCLEAR_EN.test(text) || UNCLEAR_HE.test(text);
}

/** The two most recently opened distinct cars, newest last, or null with fewer than two. */
export function lastTwoCars(viewed: ComparedCar[]): [ComparedCar, ComparedCar] | null {
  if (viewed.length < 2) return null;
  return [viewed[viewed.length - 2], viewed[viewed.length - 1]];
}

/** Records `car` as the newest opened car, once. */
export function withViewedCar(viewed: ComparedCar[], car: ComparedCar): ComparedCar[] {
  return [...viewed.filter((seen) => seen.listingId !== car.listingId), car];
}

/** §7: the public listing facts a comparison may use. */
export function comparedCarOf(listing: ListingDetailOut, title: string): ComparedCar {
  const car = isPersonalImport(listing.car) ? null : listing.car;
  return {
    listingId: listing.id,
    title,
    year: car?.year ?? null,
    mileage: listing.mileage,
    price: listing.current_price ?? listing.starting_price,
    ownerCount: car?.owner_count ?? null,
    gearbox: car?.specs?.gearbox ?? null,
    fuel: car?.fuel ?? null,
  };
}

/** The listing a turn is about, or null for a search or a comparison. */
export function listingOfTurn(turn: Turn): string | null {
  return turn.kind === "question" ? turn.listingId : null;
}

/** §5: true where the history should show a divider before `turns[index]`: its subject differs
 * from the turn before it. */
export function subjectChangesAt(turns: Turn[], index: number): boolean {
  return index > 0 && listingOfTurn(turns[index]) !== listingOfTurn(turns[index - 1]);
}
