import type { LocalizedText } from "./api/types";

/** L-17, WS-7: a listing's title or description in the reader's language. */
export function inLocale(text: LocalizedText, locale: string): string {
  return locale === "en" ? text.en : text.he;
}
