import type { AbstractIntlMessages } from "next-intl";
import sharedEnglish from "../../messages/en.json";
import sharedHebrew from "../../messages/he.json";
import uiEnglish from "../../messages/ui/en.json";
import uiHebrew from "../../messages/ui/he.json";
import type { Locale } from "./routing";

/** TB-4, I-4.a: isolate dates and numbers on the web while the services use plain rule labels. */
function badgeRuleMessages(
  rules: Record<string, Record<string, string>>,
): Record<string, Record<string, string>> {
  const numericParams = /\{(?:from|to|date|mileage)\}/g;
  return Object.fromEntries(Object.entries(rules).map(([badge, labels]) => [
    badge,
    Object.fromEntries(Object.entries(labels).map(([rule, label]) => [rule, label.replace(numericParams, "<ltr>$&</ltr>")])),
  ]));
}

/** I-1.a: each locale's catalogue. `messages/<locale>.json` holds the badge labels that
 * listing-service also reads; `messages/ui/<locale>.json` holds every other string. */
export const MESSAGES: Record<Locale, AbstractIntlMessages> = {
  he: { ...sharedHebrew, ...uiHebrew, badge_rules: badgeRuleMessages(sharedHebrew.badge_rules) },
  en: { ...sharedEnglish, ...uiEnglish, badge_rules: badgeRuleMessages(sharedEnglish.badge_rules) },
};

/** Q-4.a: the few texts a question shows in its own language, whatever the page's, from
 * both catalogues: auction snapshots, seller notices and document types. */
export const QUESTION_LANGUAGE_MESSAGES: Record<Locale, AbstractIntlMessages> = {
  he: { question_language: uiHebrew.question_language, document_types: uiHebrew.document_types, auctionAnswer: uiHebrew.auctionAnswer },
  en: { question_language: uiEnglish.question_language, document_types: uiEnglish.document_types, auctionAnswer: uiEnglish.auctionAnswer },
};
