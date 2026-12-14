import type { LocalizedText, Problem, TitleOverridesIn } from "./api/types";
import { LANGUAGES, type Language } from "./listing-fields";

/** The limits `TitleOverridesIn` states, in code points after spaces are collapsed (059E AT-4). */
const TITLE = { min: 5, max: 120 };

// The characters Python's str.split() splits on, which listing-service collapses; JavaScript's
// \s differs (it lacks U+001C–U+001F and U+0085, and adds U+FEFF).
const PYTHON_WHITESPACE = /[\t\n\v\f\r\u001c-\u001f \u0085\u00a0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000]+/g;

/** The title as listing-service stores it: runs of spaces collapsed, ends trimmed. */
export function normalizedTitle(typed: string): string {
  return typed.replace(PYTHON_WHITESPACE, " ").replace(/^ | $/g, "");
}

/** The `field_errors` key of a typed title's problem, or null when it can be saved. Python
 * counts code points, so an emoji is one character here as there. */
export function titleProblem(typed: string): string | null {
  const length = [...normalizedTitle(typed)].length;
  if (length === 0) return "missing";
  if (length < TITLE.min) return "string_too_short";
  if (length > TITLE.max) return "string_too_long";
  return null;
}

/** Only the languages the seller changed, both sides normalized: a language left out keeps its
 * exact stored title and source, even a legacy one with repeated spaces. */
export function changedOverrides(typed: LocalizedText, current: LocalizedText): TitleOverridesIn {
  return Object.fromEntries(
    LANGUAGES.filter((language) => normalizedTitle(typed[language]) !== normalizedTitle(current[language])).map((language) => [
      language,
      normalizedTitle(typed[language]),
    ]),
  );
}

/** An open Edit title: what is in each field, and the stored title each field started from. */
export interface TitleEdit {
  typed: LocalizedText;
  baseline: LocalizedText;
}

/** A language the seller has not changed (normalized, as `changedOverrides` compares) takes the
 * server's newer title, so a write from elsewhere is never mistaken for this seller's edit.
 * A real edit stays exactly as typed. With no newer title, the field keeps what is being typed. */
export function adoptServerTitles(edit: TitleEdit, server: LocalizedText): TitleEdit {
  const edited = changedOverrides(edit.typed, edit.baseline);
  const adopted = { typed: { ...edit.typed }, baseline: { ...edit.baseline } };
  for (const language of LANGUAGES) {
    if (language in edited || edit.baseline[language] === server[language]) continue;
    adopted.typed[language] = server[language];
    adopted.baseline[language] = server[language];
  }
  return adopted;
}

/** Per language, the problem listing-service found with an override, from its field paths. */
export function serverTitleProblems(problem: Problem): Partial<Record<Language, string>> {
  const found: Partial<Record<Language, string>> = {};
  for (const error of problem.errors ?? []) {
    const language = LANGUAGES.find((candidate) => error.field === `title_overrides.${candidate}`);
    if (language) found[language] = error.message;
  }
  return found;
}
