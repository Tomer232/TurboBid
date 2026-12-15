import type { CarCard } from "@/lib/api/types";
import { amountIn } from "@/lib/sell-intake";
import type { IntakeTerms } from "@/components/sell-intake/draft-writes";
import type { HighlightTopic } from "./highlights";

/** A claim the card cannot show, and why: no evidence holds it yet, or no evidence could. */
export interface UnsupportedClaim {
  claim: "roof_window" | "four_wheel_drive" | "accident_free" | "condition" | "first_owner";
  reason: "no_evidence" | "not_checkable" | "contradicts_registry";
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
}

/** The longest instruction the description writer accepts. */
export const MOST_INSTRUCTION_CHARACTERS = 300;

const TOPIC_WORDS: [HighlightTopic, RegExp][] = [
  ["safety", /בטיחות|בטיחותי|safety/iu],
  ["parking", /חני[יה]|רוורס|parking|reverse/iu],
  ["equipment", /אבזור|אביזרים|equipment|features/iu],
];

// Claims the card's evidence cannot back. A roof window and four-wheel drive are in the model
// catalog, which the draft card does not carry; the rest no record can prove.
const CLAIM_WORDS: [UnsupportedClaim["claim"], RegExp, UnsupportedClaim["reason"]][] = [
  ["roof_window", /גג\s*(?:נפתח|שמש|פנורמי)|חלון\s*גג|sun\s*roof|moon\s*roof|panoramic/iu, "no_evidence"],
  ["four_wheel_drive", /4\s*[x×X]\s*4|הנעה\s*(?:כפולה|4)|הנעה\s*לכל\s*הגלגלים|\b[af]wd\b|all[-\s]wheel/iu, "no_evidence"],
  ["accident_free", /(?:ללא|בלי|אף)\s*תאונ|לא\s*עבר[הא]?\s*תאונ|accident[-\s]free|no\s*accidents?/iu, "not_checkable"],
  ["condition", /כמו\s*חדש|שמור(?:ה)?\s*(?:מאוד|ברמה)|מטופל(?:ת)?\s*במוסך|like\s*new|mint|garage[-\s]kept|well[-\s]maintained/iu, "not_checkable"],
];
const FIRST_OWNER = /יד\s*ראשונה|בעלים\s*(?:אחד|ראשון)|first[-\s]hand|one\s*owner|single\s*owner/iu;

const RESERVE_WORDS = /מחיר\s*(?:מינימום|שמורה?)|רזרב|reserve/iu;

function termsIn(words: string): IntakeTerms {
  const amount = amountIn(words);
  if (!amount) return {};
  if (amount.unit === "km") return { mileage: amount.value };
  if (RESERVE_WORDS.test(words)) return { reserve_price: amount.value };
  return { starting_price: amount.value };
}

function unsupportedIn(words: string, car: CarCard | null): UnsupportedClaim[] {
  const claims = CLAIM_WORDS.filter(([, pattern]) => pattern.test(words)).map(([claim, , reason]) => ({ claim, reason }));
  if (FIRST_OWNER.test(words) && car?.owner_count !== 1) {
    claims.push({ claim: "first_owner", reason: car?.owner_count == null ? "no_evidence" : "contradicts_registry" });
  }
  return claims;
}

function withoutClaims(words: string): string {
  let rest = words;
  for (const [, pattern] of CLAIM_WORDS) rest = rest.replace(new RegExp(pattern.source, "giu"), " ");
  return rest.replace(FIRST_OWNER, " ");
}

function instructionOf(words: string, terms: IntakeTerms, emphasis: HighlightTopic[]): string | null {
  // Amounts are terms, which the description writer can never change.
  const instruction = withoutClaims(words).replace(/\d[\d,.\s]*/gu, " ").replace(/\s+/gu, " ").trim();
  // Words that only set a term ("תוריד ל־42,000") leave the description as it is.
  const onlyTerms = Object.keys(terms).length > 0 && emphasis.length === 0;
  if (onlyTerms || !/\p{L}{2}/u.test(instruction)) return null;
  return instruction.slice(0, MOST_INSTRUCTION_CHARACTERS);
}

/** Reads a change the seller asked for on the card. Each term goes through the draft's typed
 * writes, so it is checked and saved like any other; nothing here writes. */
export function readCardEdit(words: string, car: CarCard | null): CardEdit {
  const terms = termsIn(withoutClaims(words));
  const emphasis = TOPIC_WORDS.filter(([, pattern]) => pattern.test(words)).map(([topic]) => topic);
  return {
    terms,
    emphasis,
    unsupported: unsupportedIn(words, car),
    copyInstruction: instructionOf(words, terms, emphasis),
  };
}
