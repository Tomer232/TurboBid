import type { CarCard, LocalizedText } from "@/lib/api/types";
import { amountIn } from "@/lib/sell-intake";
import type { IntakeTerms } from "@/components/sell-intake/draft-writes";
import { specSheetOf, type HighlightTopic } from "./highlights";

export type ClaimName = "roof_window" | "four_wheel_drive" | "first_owner" | "accident_free" | "condition";

/** A claim the card cannot show, and why: no evidence holds it, the evidence says otherwise, or
 * no record could ever prove it. */
export interface UnsupportedClaim {
  claim: ClaimName;
  reason: "no_evidence" | "contradicts_evidence" | "not_checkable";
}

/** 065E: what a seller's words ask of the card, read without a model call. */
export interface CardEdit {
  /** Terms to save through the draft's typed writes. */
  terms: IntakeTerms;
  /** Topics to put first on the card and to stress in the description. */
  emphasis: HighlightTopic[];
  unsupported: UnsupportedClaim[];
  /** The words the description writer receives, without any claim the evidence lacks. Null
   * when the words only changed terms or only made unsupported claims. */
  copyInstruction: string | null;
  /** The seller's own title, in the language they wrote it in. */
  title: Partial<LocalizedText> | null;
}

/** The longest title listing-service keeps (TITLE_MAX_LENGTH). */
export const MOST_TITLE_CHARACTERS = 120;

// "title: …", "change the title to …", "כותרת: …", "תשנה את הכותרת ל…".
const TITLE_WORDS = /^(?:(?:change|set|call)\s+(?:the\s+)?title\s+to|title\s*[:：]|(?:ת?שנה\s+)?(?:את\s+)?ה?כותרת\s*(?:[:：]|ל[־-]?))\s*(.+)$/iu;

function titleIn(words: string): Partial<LocalizedText> | null {
  const text = TITLE_WORDS.exec(words.trim())?.[1]?.replace(/\s+/gu, " ").trim();
  if (!text) return null;
  const language = /\p{Script=Hebrew}/u.test(text) ? "he" : "en";
  return { [language]: text.slice(0, MOST_TITLE_CHARACTERS) };
}

/** The longest instruction the description writer accepts. */
export const MOST_INSTRUCTION_CHARACTERS = 300;

const TOPIC_WORDS: [HighlightTopic, RegExp][] = [
  ["performance", /כוח\s*סוס|כ["״]ס|ביצועים|horse\s*power|\bhp\b|performance/iu],
  ["equipment", /אבזור|אביזרים|equipment|features/iu],
  ["safety", /בטיחות|בטיחותי|safety/iu],
  ["parking", /חני[יה]|רוורס|parking|reverse/iu],
];

// Claims the evidence can decide: the model catalog for the roof and drive, the registry for
// the owners. Each reads true, false or unknown (null).
const EVIDENCE_CLAIMS: [ClaimName, RegExp, (car: CarCard | null) => boolean | null, HighlightTopic | null][] = [
  [
    "roof_window",
    /גג\s*ה?(?:נפתח|שמש|פנורמי)|חלון\s*(?:ב)?גג|סאנרוף|sun\s*roof|moon\s*roof|panoramic/iu,
    (car) => (car ? (specSheetOf(car)?.sunroof ?? null) : null),
    "equipment",
  ],
  [
    "four_wheel_drive",
    /4\s*[x×X]\s*4|4\s*על\s*4|ארבע\s*על\s*ארבע|הנעה\s*(?:כפולה|4)|הנעה\s*לכל\s*הגלגלים|\bawd\b|all[-\s]wheel|four[-\s]wheel/iu,
    (car) => {
      const drivetrain = car ? specSheetOf(car)?.drivetrain : null;
      return drivetrain == null ? null : drivetrain === "four_wheel";
    },
    "equipment",
  ],
  [
    "first_owner",
    /יד\s*ראשונה|בעלים\s*(?:אחד|ראשון)|first[-\s]hand|first\s*owner|one\s*owner|single\s*owner/iu,
    (car) => (car?.owner_count == null ? null : car.owner_count === 1),
    null,
  ],
];

// Claims no record can prove, whatever the car.
const UNCHECKABLE_CLAIMS: [ClaimName, RegExp][] = [
  ["accident_free", /(?:ללא|בלי|אף)\s*תאונ|לא\s*עבר[הא]?\s*תאונ|accident[-\s]free|no\s*accidents?/iu],
  ["condition", /כמו\s*חדש|שמור(?:ה)?\s*(?:מאוד|ברמה)|מטופל(?:ת)?\s*במוסך|like\s*new|\bmint\b|garage[-\s]kept|well[-\s]maintained/iu],
];

// A number of four digits or more, as a price or a reading is written; "4x4" and "190" stay.
const TERM_AMOUNT = /\d{1,3}(?:[,.]\d{3})+|\d{4,}/gu;

const RESERVE_WORDS = /מחיר\s*(?:מינימום|שמורה?)|רזרב|reserve/iu;

const PRICE_WORDS = /מחיר|פתיחה|(?:ת?וריד|הורד|ת?עלה|העלה)\s+ל|\b(?:price|opening bid|lower|raise|reduce|drop)\b/iu;
const MILEAGE_WORDS = /קילומטראז|נסועה|מד מרחק|ק["״׳']?מ|קילומטר|\b(?:mileage|odometer|km|kilomet\w*)\b/iu;

// Null delegates a term request that cannot be resolved as one amount to the sell parser.
function termsIn(words: string): IntakeTerms | null {
  // Power and model features are never bids or mileage.
  const amount = amountIn(words.replace(/\d+\s*(?:כ["״]ס|כוח\s*סוס|hp\b|horsepower)/giu, " "));
  const mileage = MILEAGE_WORDS.test(words);
  const price = PRICE_WORDS.test(words) || RESERVE_WORDS.test(words) || /₪|ש["״׳']?ח|שקל|\b(?:nis|ils|shekels?)\b/iu.test(words);
  if (!amount) return (mileage || price) && /\d/u.test(words) ? null : {};
  if (mileage && price) return null;
  if (amount.unit === "km" || mileage) return { mileage: amount.value };
  if (RESERVE_WORDS.test(words)) return { reserve_price: amount.value };
  return price || amount.unit === "ils" ? { starting_price: amount.value } : {};
}

interface ClaimReading {
  unsupported: UnsupportedClaim[];
  supportedTopics: HighlightTopic[];
  /** The words without the claims the card cannot back. */
  rest: string;
}

function everywhere(pattern: RegExp): RegExp {
  return new RegExp(pattern.source, "giu");
}

function readClaims(words: string, car: CarCard | null): ClaimReading {
  const reading: ClaimReading = { unsupported: [], supportedTopics: [], rest: words };
  for (const [claim, pattern, holds, topic] of EVIDENCE_CLAIMS) {
    if (!pattern.test(words)) continue;
    const verdict = holds(car);
    if (verdict === true) {
      if (topic) reading.supportedTopics.push(topic);
      continue;
    }
    reading.unsupported.push({ claim, reason: verdict === null ? "no_evidence" : "contradicts_evidence" });
    reading.rest = reading.rest.replace(everywhere(pattern), " ");
  }
  for (const [claim, pattern] of UNCHECKABLE_CLAIMS) {
    if (!pattern.test(words)) continue;
    reading.unsupported.push({ claim, reason: "not_checkable" });
    reading.rest = reading.rest.replace(everywhere(pattern), " ");
  }
  return reading;
}

/** The words with every claim taken out, so "4x4" is never read as an amount. */
function withoutClaims(words: string): string {
  const patterns = [...EVIDENCE_CLAIMS.map(([, pattern]) => pattern), ...UNCHECKABLE_CLAIMS.map(([, pattern]) => pattern)];
  return patterns.reduce((rest, pattern) => rest.replace(everywhere(pattern), " "), words);
}

function instructionOf(claims: ClaimReading, terms: IntakeTerms, emphasis: HighlightTopic[]): string | null {
  // Prices and readings are terms, which the description writer can never change.
  const rest = Object.keys(terms).length ? claims.rest.replace(TERM_AMOUNT, " ") : claims.rest;
  const instruction = rest.replace(/\s+/gu, " ").trim();
  // Words that only set a term ("תוריד ל־42,000") or only made claims the card refused
  // ("say it has 4x4") leave the description as it is.
  const onlyTerms = Object.keys(terms).length > 0 && emphasis.length === 0;
  const onlyRefused = claims.unsupported.length > 0 && emphasis.length === 0;
  if (onlyTerms || onlyRefused || !/\p{L}{2}/u.test(instruction)) return null;
  return instruction.slice(0, MOST_INSTRUCTION_CHARACTERS);
}

/** Reads a change the seller asked for on the card. Each term goes through the draft's typed
 * writes, so it is checked and saved like any other; nothing here writes. */
export function readCardEdit(words: string, car: CarCard | null): CardEdit {
  // A title is the seller's own words: none of it is read as a term or a claim.
  const title = titleIn(words);
  if (title) return { terms: {}, emphasis: [], unsupported: [], copyInstruction: null, title };
  const claims = readClaims(words, car);
  const terms = termsIn(withoutClaims(words));
  if (!terms) return { terms: {}, emphasis: [], unsupported: [], copyInstruction: null, title: null };
  const named = TOPIC_WORDS.filter(([, pattern]) => pattern.test(words)).map(([topic]) => topic);
  const emphasis = [...new Set([...claims.supportedTopics, ...named])];
  return {
    terms,
    emphasis,
    unsupported: claims.unsupported,
    copyInstruction: instructionOf(claims, terms, emphasis),
    title: null,
  };
}
