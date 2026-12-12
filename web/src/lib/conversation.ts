import type { FindFilters, ListingDetailOut, Problem, QuestionOut } from "./api/types";
import { isPersonalImport } from "./car";
import { FIND_LIMITS } from "./question-text";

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

export interface SearchTurn {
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

function codePoints(text: string): number {
  return [...text].length;
}

/** §7: the words for "find me a car" when refining: the search so far, one line per message,
 * then the new one, so a later line can replace or remove an earlier requirement. The oldest
 * lines go first when the whole is over the route's limit. */
export function refinedSearchText(searchSoFar: string, words: string): string {
  const lines = [...searchSoFar.split("\n").filter(Boolean), words.trim()];
  while (lines.length > 1 && codePoints(lines.join("\n")) > FIND_LIMITS.max) lines.shift();
  return lines.join("\n");
}

// Hebrew "compare" starts השוו, להשוו or תשוו; שווה alone means "worth", not "compare".
const COMPARISON_WORDS = /\bcompare\b|\bcomparison\b|\bversus\b|\bvs\.?(?=\s|$)|(?:^|\s)(?:ל?השוו|תשוו)/iu;

/** §7: an explicit request to compare cars, answered from public facts in the browser only. */
export function asksForComparison(words: string): boolean {
  return COMPARISON_WORDS.test(words);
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
