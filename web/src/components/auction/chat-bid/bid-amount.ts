/** 065J: the bid amount a buyer typed in the conversation, in whole shekels. Read in the
 * browser from the words alone: no model call. */

export type TypedAmount =
  | { kind: "amount"; value: number }
  /** No amount in the words: ask for one. */
  | { kind: "none" }
  /** Two different amounts, or a number that is not whole shekels: ask, never pick one. */
  | { kind: "unclear" };

// A number with optional thousands separators ("88,000", "88.000", "88 000", "88'000") or a
// decimal part, then an optional multiplier or currency.
const NUMBER = String.raw`(\d{1,3}(?:[,.'  ]\d{3})+(?![\d])|\d+(?:\.\d+)?)`;
const THOUSANDS = String.raw`(?:\s*(?:אלף|אלפים|אל"ף|k|K|thousand|grand)(?![א-תa-zA-Z]))`;
const CURRENCY_AFTER = String.raw`(?:\s*(?:₪|ש"ח|ש״ח|שח|שקל(?:ים)?|nis|NIS|ils|ILS|shekels?)(?![א-תa-zA-Z]))`;
const DISTANCE_AFTER = String.raw`(?:\s*(?:ק"מ|ק״מ|קמ|קילומטר(?:ים)?|km|KM|kilomet(?:er|re)s?)(?![א-תa-zA-Z]))`;
const AMOUNT = new RegExp(
  String.raw`(₪\s*)?${NUMBER}(${THOUSANDS})?(${CURRENCY_AFTER})?(${DISTANCE_AFTER})?`,
  "gu",
);

/** A reply made of one amount and nothing else: "88,000", "88 אלף", "₪88000". */
const AMOUNT_ONLY = new RegExp(String.raw`^\s*(?:₪\s*)?${NUMBER}${THOUSANDS}?${CURRENCY_AFTER}?\s*[.!]?\s*$`, "u");

// Bare numbers this short or year-shaped name a model ("208", "Mazda 3") or a year, not a bid.
const SMALLEST_BARE_AMOUNT = 1_000;
const YEAR = /^(?:19[5-9]\d|20[0-4]\d)$/u;

interface Found {
  value: number | null;
  /** Written with a currency, a multiplier or thousands separators: certainly money. */
  marked: boolean;
  bare: string;
}

const GROUPED = /^\d{1,3}(?:[,.'  ]\d{3})+$/u;

/** Whole shekels, or null for a fraction of a shekel. "88.000" is grouped like "88,000"; "88.5"
 * is a decimal, whole only with a multiplier ("88.5 אלף"). */
function valueOf(digits: string, thousands: boolean): number | null {
  const plain = GROUPED.test(digits) ? digits.replace(/[,.'  ]/gu, "") : digits;
  const value = Number(plain) * (thousands ? 1_000 : 1);
  return Number.isSafeInteger(value) ? value : null;
}

function amountsIn(words: string): Found[] {
  const found: Found[] = [];
  for (const match of words.normalize("NFKC").matchAll(AMOUNT)) {
    const [, shekelSign, digits, thousands, currency, distance] = match;
    if (distance) continue;
    const marked = Boolean(shekelSign || thousands || currency) || GROUPED.test(digits);
    found.push({ value: valueOf(digits, Boolean(thousands)), marked, bare: digits });
  }
  return found;
}

function isNameOrYear(found: Found): boolean {
  if (found.marked || found.value === null) return false;
  return YEAR.test(found.bare) || found.value < SMALLEST_BARE_AMOUNT;
}

/** The amount in a bid turn: "תציע 88000 על המיצובישי", "bid 90k on the Corolla 2018". A year
 * or a short model number ("208") is not read as the amount. */
export function amountInBidWords(words: string): TypedAmount {
  const amounts = amountsIn(words).filter((found) => !isNameOrYear(found));
  if (amounts.length === 0) return { kind: "none" };
  const values = new Set(amounts.map((found) => found.value));
  if (values.size > 1 || values.has(null)) return { kind: "unclear" };
  return { kind: "amount", value: amounts[0].value as number };
}

/** The reply to "how much?": the amount, or null when the words are something else, which the
 * conversation then routes as a new turn. Every number counts here, however small. */
export function amountReply(words: string): TypedAmount | null {
  if (!AMOUNT_ONLY.test(words.normalize("NFKC"))) return null;
  const [found] = amountsIn(words);
  if (found === undefined) return null;
  return found.value === null ? { kind: "unclear" } : { kind: "amount", value: found.value };
}
