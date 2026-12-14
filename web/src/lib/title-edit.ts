import type { LocalizedText, Problem, TitleOverridesIn } from "./api/types";
import { LANGUAGES, type Language } from "./listing-fields";

/** The limits `TitleOverridesIn` states, after spaces are collapsed (059E AT-4). */
const TITLE = { min: 5, max: 120 };

/** The title as listing-service stores it: runs of spaces collapsed, ends trimmed. */
export function normalizedTitle(typed: string): string {
  return typed.trim().replace(/\s+/g, " ");
}

/** The `field_errors` key of a typed title's problem, or null when it can be saved. */
export function titleProblem(typed: string): string | null {
  const title = normalizedTitle(typed);
  if (title === "") return "missing";
  if (title.length < TITLE.min) return "string_too_short";
  if (title.length > TITLE.max) return "string_too_long";
  return null;
}

/** Only the languages the seller changed: a language left out keeps its title and source. */
export function changedOverrides(typed: LocalizedText, current: LocalizedText): TitleOverridesIn {
  return Object.fromEntries(
    LANGUAGES.filter((language) => normalizedTitle(typed[language]) !== current[language]).map((language) => [
      language,
      normalizedTitle(typed[language]),
    ]),
  );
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
