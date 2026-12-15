import type { AuctionAnswer, FindChoice, FindFilters, FindGuidance, FindOut, ListingDetailOut, Problem, QuestionOut } from "./api/types";
import { isPersonalImport } from "./car";
import type { FindSummary } from "./find-summary";

/** What the chat bar on the current page talks about (§5). A search refines the results on
 * screen, if any; a car takes questions unless it is closed or the buyer's own (§6), and `own`
 * tells the two apart (059C CC-5). */
export type Subject =
  | { kind: "search"; refining: boolean }
  | { kind: "listing"; listingId: string; title: string; canAsk: boolean; own?: boolean };

/** The public facts of a car the buyer opened, kept for a private comparison (§7). A null value
 * is one the listing does not state. */
export interface ComparedCar {
  listingId: string;
  title: string;
  names: string[];
  year: number | null;
  mileage: number | null;
  price: number | null;
  ownerCount: number | null;
  gearbox: string | null;
  fuel: string | null;
  /** 065H: the colour the photos show, only where the listing's colour check found it in
   * conflict with the registry, so a reference by colour asks which car is meant. */
  conflictingPhotoColour?: string | null;
}

export type SearchAction = SearchTurn | (FindChoice & { previousMatch: string | null });

export type Search =
  /** `expanded`: the buyer opened the rest of the matches, which Back to these results keeps (059A HR-2). */
  /** `pendingText` (063C): the words of the search on screen when it asked a question or matched
   * nothing; a typed reply continues them, as a choice would. `matchingText` stays the last
   * search that found cars. */
  | { kind: "found"; answer: FindOut; matchingText: string | null; pendingText?: string | null; expanded?: boolean }
  | { kind: "narrowed"; filters: FindFilters; matchingText: string };

export interface SearchTurn extends FindGuidance {
  kind: "search";
  id: string;
  text: string;
  status: "pending" | "found" | "failed";
  /** The words sent to "find me a car": the earlier refinements of this search and this one. */
  searchText: string;
  /** Last match in this branch, in case replay yields no cars. */
  previousMatch: string | null;
  filters: FindFilters | null;
  /** How many cars "find me a car" answered with; null when the results came from the filters. */
  count: number | null;
  /** 065S: the total, order and family the reply states; absent from turns saved before it. */
  summary?: FindSummary;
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
  auction?: AuctionAnswer;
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

/** 065I: what became of a question about one shown car, by the same rules as the car page's bar. */
export type AskOutcome =
  | { kind: "closed" }
  | { kind: "own" }
  | { kind: "sign_in"; text: string }
  | { kind: "text"; problemKey: string }
  | { kind: "clarify_feature" }
  | { kind: "answered"; question: QuestionOut }
  | { kind: "auction"; answer: AuctionAnswer; text: string }
  | { kind: "private"; outcome: "declined" | "failed" }
  | { kind: "refused"; problem: Problem };

/** 065I: the answer to a turn about one car. `listing` is the car's public page as read for this
 * turn; null when it could not be read, and then `problem` says why. */
export type CarAnswer =
  | { listing: ListingDetailOut; outcome: AskOutcome }
  | { listing: null; problem: Problem };

/** 065I: the cars of a comparison as read for this turn, in the order named, and how many of
 * them could not be read. */
export interface CarComparison {
  listings: ListingDetailOut[];
  unreadable: number;
}

/** 065I: a question or comparison about cars on screen, sent from home without opening them.
 * Every part of it stays bound to `listingIds`, as 065H resolved them when it was sent. */
export type ShownCarTurn = { kind: "shown_car"; id: string; text: string; listingIds: string[] } & (
  | { route: "ask"; answer: CarAnswer | null }
  | { route: "compare"; comparison: CarComparison | null }
);

export type Turn = SearchTurn | QuestionTurn | ComparisonTurn | ShownCarTurn;

/** ADR 017 (065A, 065I): the first buyer turn opens the conversation, on the home page beside
 * the results and on a car page beside the car, so the page stays in view while its answer loads. */
export function opensConversation(turns: Turn[]): boolean {
  return turns.length > 0;
}

/** §7: a short message after a search narrows or widens it; a longer one starts a new search. */
const MOST_REFINEMENT_WORDS = 6;
/** 063C: a message that opens with "also", "instead", "now" or the like refines the search
 * however long it is, up to this many words; the combined text is still length-checked. */
const MOST_LED_REFINEMENT_WORDS = 30;
const REFINEMENT_LEAD_EN = /^(?:also|and|plus|instead|now|actually|but|rather|make (?:it|the|that)|change|switch)\b/iu;
const REFINEMENT_LEAD_HE = /^(?:וגם|גם|במקום|עכשיו|בעצם|אבל|תשנה|תחליף|שנה|ו(?=[א-ת]))/u;

// Spec 024 SA-1: a plate number alone is about the visitor's own car, never a refinement.
const PLATE_ALONE = /^\s*\d[\d\s-]{5,9}\d\s*$/;

/** True when `words` reads as a refinement of the search on screen rather than a new one. */
export function isRefinement(words: string): boolean {
  const trimmed = words.trim();
  if (trimmed === "" || PLATE_ALONE.test(trimmed)) return false;
  const count = trimmed.split(/\s+/).length;
  if (count <= MOST_REFINEMENT_WORDS) return true;
  return isLedRefinement(trimmed) && count <= MOST_LED_REFINEMENT_WORDS;
}

function isLedRefinement(words: string): boolean {
  const trimmed = words.trim();
  return REFINEMENT_LEAD_EN.test(trimmed) || REFINEMENT_LEAD_HE.test(trimmed);
}

/** 063C: the words a typed refinement continues. An answer to an open question continues the
 * question's search, as its choices do; "also", "instead" or "now" after an empty search
 * continues that search; anything else continues the last search that found cars. */
export function continuedText(search: Search | null, words = ""): string | null {
  if (!search) return null;
  if (search.kind === "found" && search.pendingText) {
    if (search.answer.clarification || isLedRefinement(words)) return search.pendingText;
  }
  return search.matchingText;
}

/** §7: let the server interpret later requirements in context. Validate the combined
 * length before submission instead of silently discarding earlier requirements. */
export function refinedSearchText(searchSoFar: string, words: string): string {
  return [searchSoFar, words.trim()].join("\n");
}

// §7: a reference to both cars takes precedence over evidence terms such as mileage.
const TWO_CARS_EN = /\b(?:(?:two|both|2) (?:cars|vehicles|listings)|both of them|these two|those two|(?:other|previous|first|second|last) (?:one|car|vehicle|listing))\b/iu;
const TWO_CARS_HE = /(?:שני|שתי) (?:ה?(?:רכבים|מכוניות|מודעות)|אלה|אלו)|(?:הרכב|המכונית|המודעה) (?:הקוד[םמ]|האחר|הראשו|השני)/u;
const COMPARE = /\b(?:compare|comparison|comparing)\b|(?:^|\s)(?:ל?השוו|תשוו|השוה|תשוה)/iu;
const VERSUS = /\b(?:versus|vs)\b|(?:^|\s)(?:מול|לעומת)(?:\s|$)/iu;
const UNCLEAR_EN = /\b(?:which (?:one|is|of|has|would|do|car|vehicle)|between (?:them|the two)|cheaper|more expensive|better than|difference between|both of these|they differ|the other|either of them)\b/iu;
const UNCLEAR_HE = /איזה מהם|איזו מהן|מי מהם|מי מהן|בין שניהם|בין שתיהן|ביניהם|ביניהן|מה ההבדל|יותר זול|זול יותר|עדיף|שניהם|שתיהן/u;

export function asksForComparison(words: string): boolean {
  const text = words.trim().replace(/\s+/g, " ");
  if (TWO_CARS_EN.test(text) || TWO_CARS_HE.test(text)) return true;
  return (COMPARE.test(text) || VERSUS.test(text)) && !checksOdometer(text);
}

// A mileage check against the dashboard compares two sources on the same listing.
function checksOdometer(text: string): boolean {
  const odometer = /\bodometer\b|מד (?:המרחק|הקילומטרים)/iu.test(text);
  const mileage = /\bmileage\b|קילומטראז/iu.test(text);
  return odometer && mileage;
}

// Prior visits can be referred to without saying "car" or "compare".
const EARLIER_EN = /\b(?:the (?:previous|other|earlier|first|second|last) (?:car|one|listing|vehicle)|(?:i|we) (?:just |previously |already )?(?:saw|viewed|opened|looked at)|from (?:before|earlier))\b/iu;
const EARLIER_HE = /(?:מה|לה|בה|כמו ה|לעומת ה|מול ה)(?:קוד(?:ם|מת)|ראשו[ןנ]ה?|שני(?:יה)?|אחר(?:ת)?)(?!\p{L})|(?:שראיתי|שפתחתי|שבדקתי|שראינו|שפתחנו) (?:קודם|לפני|עכשיו)|(?:הרכב|המכונית|המודעה) (?:הקוד[םמ]|האחר|הראשו|השני)/u;
const RELATIVE_EN = /\b(?:than (?![\d₪$])|as (?:much|good|cheap|fast|expensive) as |relative to |compared (?:to|with) |instead of |in comparison to )/iu;
const RELATIVE_HE = /(?:יותר|פחות)\s+(?:[א-ת]+\s+)?מ(?=[א-ת])|(?:יקר|זול|עדיף|חדש|ישן|חסכוני|מהיר|בטוח)ה? מ(?=[א-ת])|בהשוואה ל|יחסית ל|לעומת /u;

function nameWords(text: string): string[] {
  return text.normalize("NFKC").toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
}

/** Use only public names, in either language. A make shared with the current car
 * alone does not turn an ordinary question about this car into a comparison. */
function namesAnotherCar(text: string, viewed: ComparedCar[], listingId: string): boolean {
  const current = viewed.find((car) => car.listingId === listingId);
  const own = new Set(current?.names.flatMap(nameWords));
  // Hebrew attaches prepositions and the definite article to the name.
  const words = new Set(nameWords(text).flatMap((word) => [word, word.replace(/^[ובכלמש]?ה?(?=[א-ת])/u, "")]));
  return viewed.some((car) => car.listingId !== listingId && car.names.flatMap(nameWords).some(
    (name) => name.length >= 2 && /\p{L}/u.test(name) && !own.has(name) && words.has(name),
  ));
}

/** §7: resolve the audience before opening a comparison or posting a listing question.
 * Only an unambiguous pair may use the last two listings automatically. */
export function comparisonIntent(words: string, viewed: ComparedCar[], listingId?: string): "compare" | "clarify" | "ordinary" {
  const text = words.trim().replace(/\s+/g, " ");
  const explicit = asksForComparison(text);
  if (!listingId && !explicit) return "ordinary";
  const earlier = EARLIER_EN.test(text) || EARLIER_HE.test(text);
  const relative = RELATIVE_EN.test(text) || RELATIVE_HE.test(text);
  const named = listingId && namesAnotherCar(text, viewed, listingId);
  if (earlier || named) return "clarify";
  if (explicit) {
    const pair = TWO_CARS_EN.test(text) || TWO_CARS_HE.test(text) || /^(?:compare(?: them)?|השוואה בין הרכבים|תשווה ביניהם)[?.!]?$/iu.test(text);
    return viewed.length > 2 || !pair ? "clarify" : "compare";
  }
  if (checksOdometer(text)) return "ordinary";
  if (relative && viewed.length >= 2) return "clarify";
  return UNCLEAR_EN.test(text) || UNCLEAR_HE.test(text) ? "clarify" : "ordinary";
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
    names: car ? [car.make_en, car.make_he, car.commercial_name, car.model_he].filter((name): name is string => !!name) : [],
    year: car?.year ?? null,
    mileage: listing.mileage,
    price: listing.current_price ?? listing.starting_price,
    ownerCount: car?.owner_count ?? null,
    gearbox: car?.specs?.gearbox ?? null,
    fuel: car?.fuel ?? null,
    conflictingPhotoColour: photoColourInConflict(listing.colour_check),
  };
}

/** The photos' colour label, only where the check itself found it in conflict with the registry. */
function photoColourInConflict(check: ListingDetailOut["colour_check"]): string | null {
  const conflict = check?.pairs.some(({ sources, result }) => result === "conflict" && sources.includes("photos") && sources.includes("registry"));
  return conflict ? check?.photos.label ?? null : null;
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
