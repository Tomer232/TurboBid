import type { LocalizedText } from "./api/types";

/** L-17, WS-7: a listing's title or description in the reader's language. */
export function inLocale(text: LocalizedText, locale: string): string {
  return locale === "en" ? text.en : text.he;
}

// 064: a presentation listing's stored titles end with its simulated stage, which gates the
// Seller disclosure server side. Only this exact ending is a marker; any other text is the
// seller's own and stays.
const SIMULATED_STAGE_MARKER = / · (?:Demo|הדמיה) S[0-3]\/3$/u;

/** 065L: a listing title as readers see it, without the simulated stage marker. */
export function displayTitle(title: string): string {
  return title.replace(SIMULATED_STAGE_MARKER, "");
}

/** A listing's title in the reader's language, as readers see it. */
export function titleInLocale(title: LocalizedText, locale: string): string {
  return displayTitle(inLocale(title, locale));
}
