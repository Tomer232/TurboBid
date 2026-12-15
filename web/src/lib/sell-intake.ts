import { MAXIMUM_STARTING_PRICE, MINIMUM_STARTING_PRICE } from "./price-limits";
import { normalizePlate } from "./plate";

/** 065B: what a seller's words say without a model call. A bare amount answers the question
 * the conversation asked; anything longer goes to the sell parser. */

export type AmountUnit = "km" | "ils";

export interface Amount {
  value: number;
  /** The unit the seller wrote, or null for a number alone. */
  unit: AmountUnit | null;
}

/** The largest odometer reading a draft accepts (PD-3). */
export const MAXIMUM_MILEAGE = 999_999;

// A plate is 7 or 8 digits, written whole or in groups split by dashes or spaces.
const PLATE_IN_WORDS = /(?<![\d.,])\d{2,3}[-\s]?\d{2,3}[-\s]?\d{2,3}(?![\d.,])/gu;
const GROUPED_PLATE = /[-\s]/u;

// "42,000", "42.000" and "42 000" are thousands; "42.5" is a fraction. A multiplier word may follow.
const NUMBER = /(\d{1,3}(?:[,.   ]\d{3})+(?!\d)|\d+(?:\.\d+)?)(?:\s*(k|K|אלף|אלפים|thousand|מיליון|million))?(?![\p{L}\d])/gu;
const THOUSANDS = new Set(["k", "K", "אלף", "אלפים", "thousand"]);
const MILLIONS = new Set(["מיליון", "million"]);

const KM_UNIT = /ק["״׳']?מ|קילומטר|\bkm\b|kilomet/iu;
const ILS_UNIT = /₪|ש["״׳']?ח|שקל|\bnis\b|\bils\b|shekel/iu;

// Words that may stand around a bare amount: units, "about", Hebrew prefixes and punctuation.
const AMOUNT_FILLER = /ק["״׳']?מ|קילומטר(?:ים)?|\bkm\b|kilomet(?:er|re)s?|₪|ש["״׳']?ח|שקל(?:ים)?|\bnis\b|\bils\b|shekels?|בערך|\babout\b|\baround\b|(?<!\p{L})[בכל](?=[-\s\d])|[\s\-–.,!?:;"'״׳]/giu;

/** The plate in the words, digits only, or null when there is none or more than one. With
 * `preferAmount`, digits written in one block count as an amount rather than a plate. */
export function plateIn(words: string, preferAmount = false): string | null {
  const plates = new Set<string>();
  for (const match of words.matchAll(PLATE_IN_WORDS)) {
    const plate = normalizePlate(match[0]);
    if (plate && (!preferAmount || GROUPED_PLATE.test(match[0]))) plates.add(plate);
  }
  return plates.size === 1 ? [...plates][0] : null;
}

/** The words with every written form of `plate` taken out. */
export function withoutPlate(words: string, plate: string): string {
  return words.replace(PLATE_IN_WORDS, (match) => (normalizePlate(match) === plate ? " " : match));
}

function numberValue(digits: string, multiplier: string | undefined): number | null {
  const grouped = /^\d{1,3}(?:[,.   ]\d{3})+$/u.test(digits);
  const value = Number(grouped ? digits.replace(/[^\d]/gu, "") : digits);
  const scaled = multiplier && THOUSANDS.has(multiplier) ? value * 1_000 : multiplier && MILLIONS.has(multiplier) ? value * 1_000_000 : value;
  const whole = Math.round(scaled);
  // Whole shekels and kilometres only: a fraction is fine only when a multiplier makes it whole.
  return Number.isFinite(scaled) && Math.abs(scaled - whole) < 1e-6 ? whole : null;
}

/** The one amount in the words with its unit, or null when there is none, more than one, or
 * it is not a whole number. */
export function amountIn(words: string): Amount | null {
  const values = [...words.matchAll(NUMBER)].map((match) => numberValue(match[1], match[2]));
  if (values.length !== 1 || values[0] === null) return null;
  const unit = KM_UNIT.test(words) ? "km" : ILS_UNIT.test(words) ? "ils" : null;
  return { value: values[0], unit };
}

/** True when the words are only an amount, with at most a unit and a filler word. */
export function isBareAmount(words: string): boolean {
  if (amountIn(words) === null) return false;
  return words.replace(NUMBER, " ").replace(AMOUNT_FILLER, "").trim() === "";
}

/** The problem code of an opening price outside listing-service's limits (L-20). */
export function startingPriceProblem(price: number): string | null {
  if (price < MINIMUM_STARTING_PRICE) return "starting_price_too_low";
  if (price > MAXIMUM_STARTING_PRICE) return "starting_price_too_high";
  return null;
}

/** The problem code of a reading below the registry's last test (L-16) or past the limit. The
 * registry is a lower bound only: it never fills the reading. */
export function mileageProblem(km: number, registryKm: number | null | undefined): string | null {
  if (km > MAXIMUM_MILEAGE) return "mileage_too_high";
  if (registryKm != null && km < registryKm) return "mileage_below_registry";
  return null;
}
