import { nameSpellings } from "./vehicle-names";

/** 065H: what a buyer's words say about which car they mean, read without a model. */

export type Colour =
  | "white" | "black" | "grey" | "silver" | "red" | "blue" | "light_blue" | "green" | "yellow"
  | "orange" | "brown" | "beige" | "gold" | "purple" | "pink" | "turquoise";

export interface Ordinal {
  /** "first" counts from the start of the view, "last" from its end. */
  from: "start" | "end";
  /** 0-based place of the first car meant. */
  index: number;
  /** How many cars from there: 2 for "the first two". */
  count: number;
}

export interface CarReference {
  colours: Colour[];
  /** Known make and model names, as keys of `vehicle-names`: "toyota", "corolla". */
  names: string[];
  /** Words that name a car only when a car on screen carries them: a model the tables do not
   * know ("i20") or a name that is also an everyday word ("seat", "smart", "קונה"). */
  softNames: string[];
  year: number | null;
  price: "cheapest" | "dearest" | null;
  side: "right" | "left" | null;
  ordinal: Ordinal | null;
  /** "it", "עליו": the car already being talked about. */
  pronoun: boolean;
  /** "them", "both", "the first two": more than one car is meant. */
  plural: boolean;
}

const HEBREW_PREFIX = "[ובלמשכ]{0,2}ה?";
const NOT_HEBREW_AFTER = "(?![א-ת])";
const NOT_HEBREW_BEFORE = "(?<![א-ת])";

/** Each colour's spellings, in Hebrew with its gender and number endings. `strict` leaves out
 * forms that are everyday words in a question ("כסף" is money, "חום" heat); a registry colour
 * is read with them. */
const COLOUR_WORDS: { colour: Colour; english: string; hebrew: string; registryOnly?: string }[] = [
  { colour: "light_blue", english: "light blue|light-blue|sky blue", hebrew: "תכלת" },
  { colour: "white", english: "white", hebrew: "לב(?:ן|נה|נים|נות)" },
  { colour: "black", english: "black", hebrew: "שחור(?:ה|ים|ות)?" },
  { colour: "grey", english: "gr[ae]y", hebrew: "אפור(?:ה|ים|ות)?" },
  { colour: "silver", english: "silver", hebrew: "כסו(?:ף|פה|פים|פות)", registryOnly: "כסף" },
  { colour: "red", english: "red", hebrew: "אדו(?:ם|מה|מים|מות)|בורדו" },
  { colour: "blue", english: "blue|navy", hebrew: "כחול(?:ה|ים|ות)?" },
  { colour: "green", english: "green", hebrew: "ירוק(?:ה|ים|ות)?" },
  { colour: "yellow", english: "yellow", hebrew: "צהוב(?:ה|ים|ות)?" },
  { colour: "orange", english: "orange", hebrew: "כתו(?:ם|מה|מים|מות)" },
  { colour: "brown", english: "brown", hebrew: "חומה|חומים|חומות", registryOnly: "חום" },
  { colour: "beige", english: "beige", hebrew: "בז[׳']" },
  { colour: "gold", english: "gold(?:en)?", hebrew: "זהב|זהו(?:ב|בה|בים|בות)" },
  { colour: "purple", english: "purple", hebrew: "סגול(?:ה|ים|ות)?" },
  { colour: "pink", english: "pink", hebrew: "ורוד(?:ה|ים|ות)?" },
  { colour: "turquoise", english: "turquoise", hebrew: "טורקיז" },
];

/** The colours a text names. "light blue" is not also blue. */
export function coloursIn(text: string, { strict }: { strict: boolean }): Colour[] {
  let rest = text.normalize("NFKC").toLowerCase();
  const found: Colour[] = [];
  for (const { colour, english, hebrew, registryOnly } of COLOUR_WORDS) {
    const spellings = strict || !registryOnly ? hebrew : `${hebrew}|${registryOnly}`;
    const pattern = new RegExp(
      `\\b(?:${english})\\b|${NOT_HEBREW_BEFORE}${HEBREW_PREFIX}(?:${spellings})${NOT_HEBREW_AFTER}`,
      "gu",
    );
    if (pattern.test(rest)) {
      found.push(colour);
      rest = rest.replace(pattern, " ");
    }
  }
  return found;
}

/** Lower case, with geresh, quotes and dots dropped ("ב.מ.וו", "צ'רי") and other marks spaced. */
export function normalizedName(text: string): string {
  return text
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[׳'’`"״.]/gu, "")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
}

/** Spellings that are also everyday words in a buyer's question. */
const EVERYDAY_WORDS = new Set(["seat", "smart", "mini", "מיני", "focus", "swift", "superb", "קונה", "leon"]);

interface Spelling {
  key: string;
  pattern: RegExp;
  everyday: boolean;
}

let spellingPatterns: Spelling[] | null = null;

/** Longest spellings first, so "מרצדס בנץ" is read before "בנץ". */
function spellings(): Spelling[] {
  spellingPatterns ??= [...nameSpellings()]
    .map(([spelling, key]) => ({ spelling: normalizedName(spelling), key }))
    .sort((a, b) => b.spelling.length - a.spelling.length)
    .map(({ spelling, key }) => ({
      key,
      everyday: EVERYDAY_WORDS.has(spelling),
      pattern: /[א-ת]/u.test(spelling)
        ? new RegExp(`(?:^| )${HEBREW_PREFIX}${spelling}(?= |$)`, "gu")
        : new RegExp(`(?:^| )${spelling}(?= |$)`, "gu"),
    }));
  return spellingPatterns;
}

/** The known names in a text, and the text with them taken out. */
function namesIn(text: string): { names: string[]; everyday: string[]; rest: string } {
  let rest = normalizedName(text);
  const names = new Set<string>();
  const everyday = new Set<string>();
  for (const { key, pattern, everyday: isEveryday } of spellings()) {
    if (!pattern.test(rest)) continue;
    (isEveryday ? everyday : names).add(key);
    rest = rest.replace(pattern, " ");
  }
  return { names: [...names], everyday: [...everyday], rest };
}

/** A car's display name and aliases as the names it can be called by: known keys, plus its
 * other words ("i20", "lx") for a buyer who writes them as shown. */
export function namesOfCar(texts: readonly string[]): Set<string> {
  const names = new Set<string>();
  for (const text of texts) {
    const read = namesIn(text);
    for (const name of [...read.names, ...read.everyday, ...wordsOf(read.rest)]) names.add(name);
  }
  return names;
}

/** Words that could name a model, with a Hebrew prefix also taken off. */
function wordsOf(text: string): string[] {
  return text
    .split(" ")
    .filter((word) => word.length >= 2 && /\p{L}/u.test(word))
    .flatMap((word) => [word, word.replace(/^[ובלמשכ]{1,2}ה?(?=[א-ת]{2})/u, "")]);
}

const YEAR = /(?<!\d)(19[89]\d|20[0-4]\d)(?!\d)/u;

const CHEAPEST = /\b(?:cheapest|least expensive|lowest[- ]priced)\b|הכי זול|(?<![א-ת])[לבשמ]?ה?זול(?:ה)?(?:\s+ביותר)?(?![א-ת])/u;
const DEAREST = /\b(?:most expensive|priciest|highest[- ]priced)\b|הכי יקר|(?<![א-ת])[לבשמ]?היקר(?:ה)?(?:\s+ביותר)?(?![א-ת])/u;

const RIGHT = /\b(?:right ?most|on the right|the right one|right[- ]hand (?:one|car))\b|(?<![א-ת])[לבשמ]?הימני(?:ת)?(?![א-ת])|(?<![א-ת])מימין(?![א-ת])|בצד ימין|הכי ימינ/u;
const LEFT = /\b(?:left ?most|on the left|the left one|left[- ]hand (?:one|car))\b|(?<![א-ת])[לבשמ]?השמאלי(?:ת)?(?![א-ת])|(?<![א-ת])משמאל(?![א-ת])|בצד שמאל|הכי שמאל/u;

const COUNTS: Record<string, number> = {
  two: 2, three: 3, four: 4, "2": 2, "3": 3, "4": 4,
  שני: 2, שתי: 2, השניים: 2, השתיים: 2, שלושת: 3, שלוש: 3, ארבעת: 4,
};
const LEADING_GROUP_EN = /\b(?:the )?(?:first|top) (two|three|four|2|3|4)\b|\b(?:the )?(two|three|four|2|3|4) first\b/u;
const LEADING_GROUP_HE = /(?<![א-ת])(השניים|השתיים|שני|שתי|שלושת|שלוש|ארבעת) (?:ה)?(?:ראשונים|ראשונות)(?![א-ת])/u;

const ORDINALS_EN: Record<string, number> = { first: 0, second: 1, third: 2, fourth: 3, fifth: 4 };
const ORDINAL_EN = /\bthe (first|second|third|fourth|fifth|last)(?: (?:one|car|vehicle|listing))?\b(?! (?:owner|hand|registration|test))/u;
const ORDINALS_HE: [RegExp, number][] = [
  [/ראשו(?:ן|נה)/u, 0],
  [/שני(?:יה|ה)?/u, 1],
  [/שלישי(?:ת)?/u, 2],
  [/רביעי(?:ת)?/u, 3],
  [/חמישי(?:ת)?/u, 4],
  [/אחרו(?:ן|נה)/u, -1],
];
/** A Hebrew ordinal is definite ("הראשון", "לראשונה"), so "יד ראשונה" (first owner) is not one. */
const HEBREW_DEFINITE = "(?<![א-ת])(?:[ובשמכ]?ה|[לב])";

function ordinalIn(text: string): Ordinal | null {
  const group = LEADING_GROUP_EN.exec(text) ?? LEADING_GROUP_HE.exec(text);
  if (group) return { from: "start", index: 0, count: COUNTS[group[1] ?? group[2]] };
  const english = ORDINAL_EN.exec(text);
  if (english) {
    return english[1] === "last" ? { from: "end", index: 0, count: 1 } : { from: "start", index: ORDINALS_EN[english[1]], count: 1 };
  }
  for (const [word, index] of ORDINALS_HE) {
    if (new RegExp(`${HEBREW_DEFINITE}(?:${word.source})${NOT_HEBREW_AFTER}`, "u").test(text)) {
      return index < 0 ? { from: "end", index: 0, count: 1 } : { from: "start", index, count: 1 };
    }
  }
  return null;
}

const PLURAL = /\b(?:them|they|both|these two|those two|the two)\b|(?<![א-ת])(?:אותם|אותן|עליהם|עליהן|להם|להן|שניהם|שתיהן|ביניהם|ביניהן|שלהם|שלהן)(?![א-ת])/u;

const PRONOUN = /\b(?:it|its|it's|this one|that one|this car|that car)\b|(?<![א-ת])(?:עליו|עליה|לו|לה|בו|בה|שלו|שלה|אותו|אותה|ממנו|ממנה|הוא|היא|הזה|הזאת|הזו)(?![א-ת])/u;

export function readReference(words: string): CarReference {
  const text = words.normalize("NFKC").toLowerCase().replace(/\s+/g, " ").trim();
  const colours = coloursIn(text, { strict: true });
  const { names, everyday, rest } = namesIn(text);
  const ordinal = ordinalIn(text);
  const yearMatch = YEAR.exec(text);
  return {
    colours,
    names,
    softNames: [...everyday, ...wordsOf(rest)],
    year: yearMatch ? Number(yearMatch[1]) : null,
    price: CHEAPEST.test(text) ? "cheapest" : DEAREST.test(text) ? "dearest" : null,
    side: RIGHT.test(text) ? "right" : LEFT.test(text) ? "left" : null,
    ordinal,
    pronoun: PRONOUN.test(text),
    plural: PLURAL.test(text) || (ordinal?.count ?? 1) > 1,
  };
}
