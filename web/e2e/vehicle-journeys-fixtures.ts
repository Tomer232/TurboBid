import { findAnswer, LISTING_IDS, USERS } from "../test/fixtures.mjs";
import type { FindOut, QuestionOut } from "../src/lib/api/types";

// Spec 063D: bounded, synthetic replies for the 063 web journeys. The cars are the mock API's
// own fixture cars, never demo listings. The shapes follow 063C's wire contract (criteria keys
// `catalog:`, `prefer.catalog:` and `prefer.signal.`, labels in the request's language) and
// 063B's catalog answers (a `fact:<uuid>` citation about the model, quoting the registry
// template). Dictionary revision 063A.1. Wording is not compared except in citations.

export type Locale = "en" | "he";

/** The D table's words, each pair with the same setup. */
export const V = {
  V01: { en: "My wife wants a big family car that's fun.", he: "אשתי רוצה רכב משפחתי גדול שכיף לנהוג בו" },
  V02: { en: "Also a sunroof, up to 600k.", he: "וגם גג שמש, עד 600 אלף" },
  V03: { en: "Now make the roof optional.", he: "עכשיו הגג רק בגדר העדפה" },
  V04: { en: "Does this Polo GTI have a sunroof?", he: "לפולו GTI הזאת יש סאנרוף?" },
  V07: { en: "Dad drives at night, hates parking and tows a trailer.", he: "אבא נוהג בלילה, שונא לחנות וגורר נגרר" },
  V08: { en: "900 kg loaded, with brakes.", he: "900 קילו כולל המטען, עם בלמים" },
} as const;

const ROOF_GROUP = "catalog.halon_bagg_ind.eq.true";
/** 063C C5: a required group's key, and the same group as a preference. */
export const ROOF_REQUIRED = `catalog:${ROOF_GROUP}`;
export const ROOF_PREFERRED = `prefer.catalog:${ROOF_GROUP}`;
export const BRAKED_TOWING = "catalog:catalog.kosher_grira_im_blamim.min.900";
export const UNBRAKED_TOWING = "catalog:catalog.kosher_grira_bli_blamim.min.900";
export const FAMILY_SIGNALS = ["family_access", "larger_body", "performance"] as const;
export const signalKey = (signal: string) => `prefer.signal.${signal}`;

const SIGNAL_LABEL: Record<string, Record<Locale, string>> = {
  family_access: { en: "easy family access", he: "גישה נוחה למשפחה" },
  larger_body: { en: "larger body style", he: "מרכב גדול" },
  performance: { en: "fun to drive", he: "כיף לנהוג" },
  parking: { en: "easier parking", he: "חניה קלה יותר" },
  night: { en: "night driving", he: "נהיגת לילה" },
};
const PREFERABLY = { en: (words: string) => `preferably ${words}`, he: (words: string) => `עדיף ${words}` };
export const ROOF_LABEL = { en: "sunroof (roof window)", he: "חלון בגג" };

function signalCriteria(locale: Locale, signals: readonly string[]) {
  return signals.map((signal) => ({ key: signalKey(signal), label: PREFERABLY[locale](SIGNAL_LABEL[signal][locale]) }));
}

// 065P/Q: family is an applied condition. Its soft signals still carry evidence caveats.
export const FAMILY_LABEL = { en: "family car", he: "רכב משפחתי" };
const SIGNAL_NOTICES = {
  en: [
    "“Family” also ranks cars with four or more doors higher. The door count does not show child-seat fit.",
    "“Big” ranks SUV, MPV and station wagon bodies higher. Boot space and interior room are not listed.",
    "“Fun to drive” ranks reviewed performance versions higher, then higher horsepower. Horsepower is only a proxy; how a car drives is not checked.",
  ],
  he: [
    "״משפחתי״ מדרג גבוה יותר גם רכבים עם ארבע דלתות או יותר. מספר הדלתות לא מראה התאמה למושבי בטיחות.",
    "״גדול״ מדרג גבוה יותר מרכבי פנאי-שטח, רב-תכליתי וסטיישן. נפח תא המטען והמרחב הפנימי לא מופיעים.",
    "״כיף לנהוג״ מדרג גבוה יותר גרסאות ביצועים שנבדקו, ואחריהן כוח סוס גבוה יותר. כוח סוס הוא רק קירוב; חוויית הנהיגה לא נבדקה.",
  ],
};
const AUCTION_PRICE_NOTICE = {
  en: "Prices are current auction prices; the final price may be higher.",
  he: "המחירים הם המחירים הנוכחיים במכרז; מחיר הסיום עשוי להיות גבוה יותר.",
};
const CATALOG_NOTICE = {
  en: "Equipment and specifications come from the Ministry of Transport catalog for the model and year: standard equipment, not a check of the individual car.",
  he: "האבזור והמפרט לקוחים מקטלוג משרד התחבורה לדגם ולשנה: אבזור סטנדרטי, לא בדיקה של הרכב הספציפי.",
};

/** 063C §3.3: only values the search retrieved, never "fun" or "safe" as a fact. */
const WHY = {
  en: ["Five seats, five doors and 207 hp. Boot space isn't listed.", "Five seats and five doors. Power isn't listed."],
  he: ["חמישה מושבים, חמש דלתות ו־207 כ״ס. נפח תא המטען לא מופיע.", "חמישה מושבים וחמש דלתות. ההספק לא מופיע."],
};
const WHY_ROOF = { en: "Sunroof (roof window), five seats and 207 hp.", he: "חלון בגג, חמישה מושבים ו־207 כ״ס." };

/** The mock's two fixture cars with 063 why lines, best first. */
function fixtureCars(locale: Locale): FindOut {
  const answer = findAnswer(Date.now(), locale) as FindOut;
  const results = answer.results.map((result, index) => ({ ...result, why: WHY[locale][index] }));
  return { ...answer, results };
}

function familyCriterion(locale: Locale) {
  return { key: "family", label: FAMILY_LABEL[locale] };
}

/** V01: the family condition, its seat minimum and three soft signals. */
export function v01Reply(locale: Locale): FindOut {
  const base = fixtureCars(locale);
  return {
    ...base,
    family: true,
    sort: "relevance",
    total_matches: base.results.length,
    filters: { min_seats: 5 },
    criteria: [familyCriterion(locale), ...signalCriteria(locale, FAMILY_SIGNALS)],
    notices: [...SIGNAL_NOTICES[locale], CATALOG_NOTICE[locale]],
  };
}

/** V02: V01's criteria kept, the roof required and the budget inclusive; one car qualifies. */
export function v02Reply(locale: Locale): FindOut {
  const base = v01Reply(locale);
  return {
    ...base,
    total_matches: 1,
    filters: { min_seats: 5, max_price: 600000 },
    criteria: [familyCriterion(locale), { key: ROOF_REQUIRED, label: ROOF_LABEL[locale] }, ...signalCriteria(locale, FAMILY_SIGNALS)],
    notices: [...SIGNAL_NOTICES[locale], AUCTION_PRICE_NOTICE[locale], CATALOG_NOTICE[locale]],
    results: [{ ...base.results[0], why: WHY_ROOF[locale] }],
  };
}

/** V03: only the roof changes strength; both cars are eligible again. */
export function v03Reply(locale: Locale): FindOut {
  const base = v02Reply(locale);
  const { results } = fixtureCars(locale);
  return {
    ...base,
    results,
    total_matches: results.length,
    criteria: [
      familyCriterion(locale),
      { key: ROOF_PREFERRED, label: PREFERABLY[locale](ROOF_LABEL[locale]) },
      ...signalCriteria(locale, FAMILY_SIGNALS),
    ],
  };
}

/** After removing the roof, the family condition can be removed independently of its soft signals. */
export function v03WithoutRoofReply(locale: Locale): FindOut {
  return { ...v03Reply(locale), criteria: [familyCriterion(locale), ...signalCriteria(locale, FAMILY_SIGNALS)] };
}

export function v03WithoutFamilyReply(locale: Locale): FindOut {
  return {
    ...v03WithoutRoofReply(locale),
    family: false,
    filters: { max_price: 600000 },
    criteria: signalCriteria(locale, FAMILY_SIGNALS),
  };
}

const TOWING_QUESTION = {
  en: "How much does the trailer weigh when loaded, and does it have its own brakes?",
  he: "כמה שוקל הנגרר כשהוא טעון, והאם יש לו בלמים משלו?",
};

/** V07: 063C asks weight and brakes together, with no choices, and searches nothing yet. */
export function v07Reply(locale: Locale): FindOut {
  return {
    ...fixtureCars(locale),
    filters: {},
    criteria: signalCriteria(locale, ["night", "parking"]),
    results: [],
    clarification: { question: TOWING_QUESTION[locale], choices: [] },
  };
}

/** V08 answered in context: braked capacity at least 900 kg, both earlier signals kept. */
export function v08Reply(locale: Locale): FindOut {
  const label = { en: "braked towing capacity at least 900 kg", he: "כושר גרירה עם בלמים לפחות 900 ק״ג" };
  return {
    ...fixtureCars(locale),
    filters: {},
    criteria: [{ key: BRAKED_TOWING, label: label[locale] }, ...signalCriteria(locale, ["night", "parking"])],
  };
}

// ---------- V04: Ask on the listing ----------

/** A transient catalog fact id (063B step 3): never a listing fact, so the page has no label
 * for it and shows the stored quote, which must name the registry and the model scope itself. */
export const ROOF_FACT_ID = "f063d000-0000-4000-8000-000000000024";

export const ROOF_QUOTE = {
  positive: {
    en: "The registry lists Sunroof (roof window) for this model and year.",
    he: "לפי מרשם הרכב, בדגם ובשנת הייצור האלה יש חלון בגג.",
  },
  negative: {
    en: "The registry lists no Sunroof (roof window) for this model and year.",
    he: "לפי מרשם הרכב, בדגם ובשנת הייצור האלה אין חלון בגג.",
  },
} as const;

export type RoofVariant = "positive" | "negative" | "unknown";

/** 063B B1: what the questions route returns for V04 on each variant. Known variants are
 * answered from the template with the quote as the sentence; an unknown roof is `not_provided`,
 * sent to the seller under Q-4, with no catalog sentence. */
export function roofQuestion(variant: RoofVariant, locale: Locale, id: string): QuestionOut {
  const known = variant !== "unknown";
  const quote = known ? ROOF_QUOTE[variant][locale] : "";
  return {
    id,
    listing_id: LISTING_IDS.live,
    asker_id: USERS[1].id,
    asker_display_name: USERS[1].display_name,
    text: V.V04[locale],
    language: locale,
    created_at: new Date().toISOString(),
    status: known ? "answered" : "not_provided",
    sentences: known
      ? [{ text: quote, citations: [{ source_id: `fact:${ROOF_FACT_ID}`, kind: "fact", scope: "model", quote }] }]
      : [],
    suggested_document_type: null,
    unanswered_note: null,
    seller_reply: null,
    seller_replied_at: null,
    seller_reply_edited_at: null,
  };
}
