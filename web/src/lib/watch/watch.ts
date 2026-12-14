import type { BodyType, Fuel, FindWatch, WatchChip, WatchCriteria } from "@/lib/api/types";
import { BODY_TYPES, FUELS, MAKE_CODE, MODEL_FAMILY_CODE, type MatchFactsV1 } from "@/lib/live/events";

/** 056I: one tab's new-listing watch. The typed criteria and the chips the visitor approved,
 * in both languages so a locale change shows the same conditions; never the words typed. */
export interface TabWatch {
  criteria: WatchCriteria;
  chips: { he: WatchChip[]; en: WatchChip[] };
}

type Condition = Exclude<keyof WatchCriteria, "version">;

const CONDITIONS: readonly Condition[] = [
  "body_type",
  "exclude_body_type",
  "make_code",
  "exclude_make_code",
  "model_family_code",
  "min_year",
  "max_year",
  "fuel",
  "exclude_fuel",
  "gearbox",
  "min_seats",
  "min_price",
  "max_price",
];
const GEARBOXES = ["automatic", "manual"] as const;

/**
 * Whether a first publication meets every condition of the watch (ADR 015, Match v1), by its
 * opening price and match facts alone: no model, no request, no per-car exception.
 * - Conditions are ANDed; a list admits any of its values, an `exclude_` list none of them.
 * - A null fact satisfies no condition, an exclusion included: an unknown fuel never passes
 *   "not diesel".
 * - Fuel also matches `also_matches_fuel`, the base fuel of a hybrid the registry itself lists
 *   as petrol or diesel (13 December amendment). The API has already widened exclusions.
 */
export function watchAdmits(criteria: WatchCriteria, facts: MatchFactsV1, openingPrice: number): boolean {
  return (
    isOneOf(criteria.body_type, facts.body_type) &&
    isNoneOf(criteria.exclude_body_type, facts.body_type) &&
    isOneOf(criteria.make_code, facts.make_code) &&
    isNoneOf(criteria.exclude_make_code, facts.make_code) &&
    isModelFamily(criteria.model_family_code, facts.model_family_code) &&
    isAtLeast(criteria.min_year, facts.year) &&
    isAtMost(criteria.max_year, facts.year) &&
    isFuelOneOf(criteria.fuel, facts) &&
    isFuelNoneOf(criteria.exclude_fuel, facts) &&
    isOneOf(criteria.gearbox === undefined ? undefined : [criteria.gearbox], facts.gearbox) &&
    isAtLeast(criteria.min_seats, facts.seats) &&
    isAtLeast(criteria.min_price, openingPrice) &&
    isAtMost(criteria.max_price, openingPrice)
  );
}

function isOneOf<T>(allowed: readonly T[] | undefined, fact: T | null): boolean {
  return allowed === undefined || (fact !== null && allowed.includes(fact));
}

function isNoneOf<T>(excluded: readonly T[] | undefined, fact: T | null): boolean {
  return excluded === undefined || (fact !== null && !excluded.includes(fact));
}

function isAtLeast(bound: number | undefined, fact: number | null): boolean {
  return bound === undefined || (fact !== null && fact >= bound);
}

function isAtMost(bound: number | undefined, fact: number | null): boolean {
  return bound === undefined || (fact !== null && fact <= bound);
}

/** "MX5" matches MX5 and MX5RF; "3" matches 3 but not 30. */
function isModelFamily(families: readonly string[] | undefined, fact: string | null): boolean {
  if (families === undefined) return true;
  return fact !== null && families.some((family) => fact.startsWith(family) && !/[0-9]/.test(fact.charAt(family.length)));
}

function fuelsOf(facts: MatchFactsV1): Fuel[] {
  return facts.also_matches_fuel === null ? [facts.fuel as Fuel] : [facts.fuel as Fuel, facts.also_matches_fuel];
}

function isFuelOneOf(allowed: readonly Fuel[] | undefined, facts: MatchFactsV1): boolean {
  if (allowed === undefined) return true;
  return facts.fuel !== null && fuelsOf(facts).some((fuel) => allowed.includes(fuel));
}

function isFuelNoneOf(excluded: readonly Fuel[] | undefined, facts: MatchFactsV1): boolean {
  if (excluded === undefined) return true;
  return facts.fuel !== null && !fuelsOf(facts).some((fuel) => excluded.includes(fuel));
}

/**
 * The API's `watch` as a tab watch, or null when it is refused or not exactly what this
 * client can enforce: an unknown field, value or version, a bound above its pair, or chips
 * that do not show every condition once in each language. Nothing is dropped or guessed, so
 * a watch is never wider than what the visitor previewed.
 */
export function readyWatch(watch: FindWatch | null | undefined): TabWatch | null {
  if (watch?.status !== "ready") return null;
  const criteria = parseWatchCriteria(watch.criteria);
  if (criteria === null || !isPlainObject(watch.chips)) return null;
  const he = parseChips(watch.chips.he, criteria);
  const en = parseChips(watch.chips.en, criteria);
  return he && en ? { criteria, chips: { he, en } } : null;
}

export function parseWatchCriteria(received: unknown): WatchCriteria | null {
  if (!isPlainObject(received) || received.version !== 1) return null;
  // An unset field may also arrive as null.
  const value = Object.fromEntries(Object.entries(received).filter(([, field]) => field !== null));
  const keys = Object.keys(value).filter((key) => key !== "version");
  if (keys.length === 0 || !keys.every((key) => (CONDITIONS as readonly string[]).includes(key))) return null;
  const valid =
    isListOf(value.body_type, isBodyType) &&
    isListOf(value.exclude_body_type, isBodyType) &&
    isListOf(value.make_code, isMatching(MAKE_CODE)) &&
    isListOf(value.exclude_make_code, isMatching(MAKE_CODE)) &&
    isListOf(value.model_family_code, isMatching(MODEL_FAMILY_CODE)) &&
    isWholeIn(value.min_year, 1900, 2100) &&
    isWholeIn(value.max_year, 1900, 2100) &&
    isListOf(value.fuel, isFuel) &&
    isListOf(value.exclude_fuel, isFuel) &&
    (value.gearbox === undefined || (GEARBOXES as readonly unknown[]).includes(value.gearbox)) &&
    isWholeIn(value.min_seats, 2, 9) &&
    isWholeIn(value.min_price, 1, Number.MAX_SAFE_INTEGER) &&
    isWholeIn(value.max_price, 1, Number.MAX_SAFE_INTEGER) &&
    isOrdered(value.min_year, value.max_year) &&
    isOrdered(value.min_price, value.max_price);
  if (!valid) return null;
  return Object.fromEntries([["version", 1], ...keys.map((key) => [key, copied(value[key])])]) as WatchCriteria;
}

function parseChips(value: unknown, criteria: WatchCriteria): WatchChip[] | null {
  if (!Array.isArray(value)) return null;
  const chips = value.filter(
    (chip): chip is WatchChip =>
      isPlainObject(chip) && typeof chip.key === "string" && typeof chip.label === "string" && chip.label.trim() !== "",
  );
  const shown = chips.map((chip) => chip.key);
  const conditions = Object.keys(criteria).filter((key) => key !== "version");
  const exact =
    chips.length === value.length &&
    new Set(shown).size === shown.length &&
    shown.length === conditions.length &&
    conditions.every((key) => shown.includes(key));
  return exact ? chips.map(({ key, label }) => ({ key, label })) : null;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isListOf(value: unknown, isItem: (item: unknown) => boolean): boolean {
  if (value === undefined) return true;
  return Array.isArray(value) && value.length > 0 && value.every(isItem) && new Set(value).size === value.length;
}

function isBodyType(value: unknown): value is BodyType {
  return (BODY_TYPES as readonly unknown[]).includes(value);
}

function isFuel(value: unknown): value is Fuel {
  return (FUELS as readonly unknown[]).includes(value);
}

function isMatching(pattern: RegExp): (value: unknown) => boolean {
  return (value) => typeof value === "string" && pattern.test(value);
}

function isWholeIn(value: unknown, low: number, high: number): boolean {
  return value === undefined || (Number.isSafeInteger(value) && (value as number) >= low && (value as number) <= high);
}

function isOrdered(low: unknown, high: unknown): boolean {
  return low === undefined || high === undefined || (low as number) <= (high as number);
}

function copied(value: unknown): unknown {
  return Array.isArray(value) ? [...value] : value;
}
