import type { AbstractIntlMessages } from "next-intl";
import sharedEnglish from "../../messages/en.json";
import sharedHebrew from "../../messages/he.json";
import uiEnglish from "../../messages/ui/en.json";
import uiHebrew from "../../messages/ui/he.json";
import type { Locale } from "./routing";

/** I-1.a: each locale's catalogue. `messages/<locale>.json` holds the badge labels that
 * listing-service also reads; `messages/ui/<locale>.json` holds every other string. */
export const MESSAGES: Record<Locale, AbstractIntlMessages> = {
  he: { ...sharedHebrew, ...uiHebrew },
  en: { ...sharedEnglish, ...uiEnglish },
};

/** Q-4.a: the few texts a question shows in its own language, whatever the page's, from
 * both catalogues: what "not provided" means and the names of document types. */
export const QUESTION_LANGUAGE_MESSAGES: Record<Locale, AbstractIntlMessages> = {
  he: { question_language: uiHebrew.question_language, document_types: uiHebrew.document_types },
  en: { question_language: uiEnglish.question_language, document_types: uiEnglish.document_types },
};
