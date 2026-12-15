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

/** 063C C1: the disclosed family rule and one notice per signal, in the request's language. */
const FAMILY_NOTICES = {
  en: [
    "Family car: five seats or more.",
    "Easy family access: four or more doors. The count does not establish child seat fit.",
    "Larger body style: an SUV, MPV or station wagon body. It reports the body type and never promises room.",
    "Fun to drive: known horsepower orders equal matches. Horsepower is a proxy only.",
  ],
  he: [
    "רכב משפחתי: חמישה מושבים או יותר.",
    "גישה נוחה למשפחה: ארבע דלתות או יותר. המספר אינו מעיד על התאמה למושבי בטיחות.",
    "מרכב גדול: מרכב פנאי-שטח, רב-תכליתי או סטיישן. מדווח על סוג המרכב ואינו מבטיח מרחב.",
    "כיף לנהוג: כוח סוס ידוע מסדר התאמות שוות. כוח סוס הוא אינדיקציה בלבד.",
  ],
};

/** 063C §3.3: only values the search retrieved, never "fun" or "safe" as a fact. */
const WHY = {
  en: ["Five seats, five doors and 207 hp. Boot space isn't listed.", "Five seats and five doors. Power isn't listed."],
  he: ["חמישה מושבים, חמש דלתות ו־207 כ״ס. נפח תא המטען לא מופיע.", "חמישה מושבים וחמש דלתות. ההספק לא מופיע."],
};
const WHY_ROOF = { en: "Sunroof (roof window), five seats and 207 hp.", he: "חלון בגג, חמישה מושבים ו־207 כ״ס." };

/** The mock's two fixture cars with 063 why lines, best first. */
function familyAnswer(locale: Locale): FindOut {
  const answer = findAnswer(Date.now(), locale) as FindOut;
  const results = answer.results.map((result, index) => ({ ...result, why: WHY[locale][index] }));
  return { ...answer, results };
}

/** V01: five seats (a native filter) and three soft signals; nothing hard from the signals. */
export function v01Reply(locale: Locale): FindOut {
  return {
    ...familyAnswer(locale),
    filters: { min_seats: 5 },
    criteria: signalCriteria(locale, FAMILY_SIGNALS),
    notices: FAMILY_NOTICES[locale],
  };
}

/** V02: V01's criteria kept, the roof required and the budget inclusive; one car qualifies. */
export function v02Reply(locale: Locale): FindOut {
  const base = familyAnswer(locale);
  return {
    ...base,
    filters: { min_seats: 5, max_price: 600000 },
    criteria: [{ key: ROOF_REQUIRED, label: ROOF_LABEL[locale] }, ...signalCriteria(locale, FAMILY_SIGNALS)],
    notices: FAMILY_NOTICES[locale],
    results: [{ ...base.results[0], why: WHY_ROOF[locale] }],
  };
}

/** V03: only the roof changes strength; both cars are eligible again. */
export function v03Reply(locale: Locale): FindOut {
  return {
    ...familyAnswer(locale),
    filters: { min_seats: 5, max_price: 600000 },
    criteria: [
      ...signalCriteria(locale, FAMILY_SIGNALS),
      { key: ROOF_PREFERRED, label: PREFERABLY[locale](ROOF_LABEL[locale]) },
    ],
    notices: FAMILY_NOTICES[locale],
  };
}

/** V03 after the roof preference chip is removed: everything else stays. */
export function v03WithoutRoofReply(locale: Locale): FindOut {
  return { ...v03Reply(locale), criteria: signalCriteria(locale, FAMILY_SIGNALS) };
}

const TOWING_QUESTION = {
  en: "How much does the trailer weigh when loaded, and does it have its own brakes?",
  he: "כמה שוקל הנגרר כשהוא טעון, והאם יש לו בלמים משלו?",
};

/** V07: 063C asks weight and brakes together, with no choices, and searches nothing yet. */
export function v07Reply(locale: Locale): FindOut {
  return {
    ...familyAnswer(locale),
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
    ...familyAnswer(locale),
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
