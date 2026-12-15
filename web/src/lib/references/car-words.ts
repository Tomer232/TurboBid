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
  /** The words pick a shown car themselves, by a definite name or colour, a position, a side
   * or a price, so "it" in them does not decide which car: "does the red car have its service
   * history?". */
  selects: boolean;
  /** The words point at a car already on screen: a definite name or colour ("הכחולה", "the
   * Toyota", "למיצובישי"), a position, a side, a price or a pronoun. "רכב כחול" or "a blue car"
   * describes a car to find instead. */
  pointed: boolean;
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

const HEBREW_ARTICLE = "(?:[ובשמכ]?ה|[לב])";
const ENGLISH_ARTICLE = "\\b(?:the|this|that|these|those)\\s+(?:[a-z-]+\\s+)?";

/** The text names a colour as one on screen: "הכחולה", "the blue one". */
function pointsByColour(text: string): boolean {
  return COLOUR_WORDS.some(({ english, hebrew }) =>
    new RegExp(`${ENGLISH_ARTICLE}(?:${english})\\b|${NOT_HEBREW_BEFORE}${HEBREW_ARTICLE}(?:${hebrew})${NOT_HEBREW_AFTER}`, "u").test(text));
}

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
  /** Global, to take every occurrence out of the text. */
  pattern: RegExp;
  /** The spelling with an article: "המיצובישי", "למיצובישי", "the Toyota". */
  pointed: RegExp;
  everyday: boolean;
}

let spellingPatterns: Spelling[] | null = null;

/** Longest spellings first, so "מרצדס בנץ" is read before "בנץ". */
function spellings(): Spelling[] {
  spellingPatterns ??= [...nameSpellings()]
    .map(([spelling, key]) => ({ spelling: normalizedName(spelling), key }))
    .sort((a, b) => b.spelling.length - a.spelling.length)
    .map(({ spelling, key }) => {
      const hebrew = /[א-ת]/u.test(spelling);
      return {
        key,
        everyday: EVERYDAY_WORDS.has(spelling),
        pattern: new RegExp(`(?:^| )${hebrew ? HEBREW_PREFIX : ""}${spelling}(?= |$)`, "gu"),
        pointed: hebrew
          ? new RegExp(`(?:^| )${HEBREW_ARTICLE}${spelling}(?= |$)`, "u")
          : new RegExp(`(?:^| )(?:the|this|that)(?: [a-z0-9]+)? ${spelling}(?= |$)`, "u"),
      };
    });
  return spellingPatterns;
}

interface NamesRead {
  names: string[];
  everyday: string[];
  /** Some name came with an article. */
  pointed: boolean;
  /** The text with the names taken out. */
  rest: string;
}

function namesIn(text: string): NamesRead {
  let rest = normalizedName(text);
  const names = new Set<string>();
  const everyday = new Set<string>();
  let pointed = false;
  for (const spelling of spellings()) {
    const taken = rest.replace(spelling.pattern, " ");
    if (taken === rest) continue;
    (spelling.everyday ? everyday : names).add(spelling.key);
    pointed ||= spelling.pointed.test(rest);
    rest = taken;
  }
  return { names: [...names], everyday: [...everyday], pointed, rest };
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
const HEBREW_DEFINITE = `${NOT_HEBREW_BEFORE}${HEBREW_ARTICLE}`;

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
  const named = namesIn(text);
  const ordinal = ordinalIn(text);
  const yearMatch = YEAR.exec(text);
  const price = CHEAPEST.test(text) ? "cheapest" : DEAREST.test(text) ? "dearest" : null;
  const side = RIGHT.test(text) ? "right" : LEFT.test(text) ? "left" : null;
  const pronoun = PRONOUN.test(text);
  const plural = PLURAL.test(text) || (ordinal?.count ?? 1) > 1;
  const selects = named.pointed || pointsByColour(text) || ordinal !== null || side !== null || price !== null;
  return {
    colours: coloursIn(text, { strict: true }),
    names: named.names,
    softNames: [...named.everyday, ...wordsOf(named.rest)],
    year: yearMatch ? Number(yearMatch[1]) : null,
    price,
    side,
    ordinal,
    pronoun,
    plural,
    selects,
    pointed: selects || pronoun || plural,
  };
}

/** Everything the words of a reply say besides which car: "the second", "הכחולה", "that one
 * please". A reply with other words in it ("כמה עולה הראשון?") asks something of its own. */
const PICK_FILLERS = new Set([
  "the", "a", "one", "ones", "car", "that", "this", "it", "i", "mean", "meant", "please", "yes", "on", "for",
  "את", "זה", "זאת", "הזה", "הזאת", "הזו", "אחד", "אחת", "רכב", "הרכב", "מכונית", "המכונית", "כן", "בבקשה", "התכוונתי", "על",
]);

export function onlyPicks(words: string): boolean {
  let text = words.normalize("NFKC").toLowerCase().replace(/[?!.,]/gu, " ");
  const patterns = [
    LEADING_GROUP_EN, LEADING_GROUP_HE, ORDINAL_EN, CHEAPEST, DEAREST, RIGHT, LEFT, YEAR, PRONOUN, PLURAL,
    ...ORDINALS_HE.map(([word]) => new RegExp(`${HEBREW_DEFINITE}(?:${word.source})${NOT_HEBREW_AFTER}`, "u")),
    ...COLOUR_WORDS.map(({ english, hebrew }) => new RegExp(`\\b(?:${english})\\b|${NOT_HEBREW_BEFORE}${HEBREW_PREFIX}(?:${hebrew})${NOT_HEBREW_AFTER}`, "u")),
  ];
  for (const pattern of patterns) text = text.replace(new RegExp(pattern.source, `${pattern.flags.replace("g", "")}g`), " ");
  const rest = namesIn(text).rest;
  return rest.split(" ").every((word) => word === "" || PICK_FILLERS.has(word));
}
