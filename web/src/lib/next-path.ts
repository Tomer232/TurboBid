import { navigationQuery } from "./browse-query";

const LOCALE_PREFIX = /^\/(he|en)(?=\/|\?|$)/;
// Any origin will do: a path is local exactly when resolving it keeps this one.
const LOCAL_ORIGIN = "http://local.invalid";

/** Browsers drop tabs and line breaks from a URL, which can turn a path into another site. */
function hasControlCharacter(text: string): boolean {
  return [...text].some((character) => character < " " || character === "\u007f");
}

/** W-5: where to go after signing in. Only a path on this site is accepted, so `?next=`
 * cannot send anyone elsewhere; the locale prefix is dropped because the account's language
 * decides it, and the path is checked again after that. Only the query a page may carry in
 * a way back is kept (Demo L F7, 056 Demo B). */
export function safeNextPath(raw: string | string[] | undefined): string {
  if (typeof raw !== "string" || !raw.startsWith("/") || hasControlCharacter(raw)) return "/";
  const unprefixed = raw.replace(LOCALE_PREFIX, "");
  const local = unprefixed.startsWith("?") || unprefixed === "" ? `/${unprefixed}` : unprefixed;
  let url: URL;
  try {
    url = new URL(local, LOCAL_ORIGIN);
  } catch {
    return "/";
  }
  if (url.origin !== LOCAL_ORIGIN || !local.startsWith("/") || local.startsWith("//") || local.includes("\\")) {
    return "/";
  }
  const query = navigationQuery(url.searchParams).toString();
  return query ? `${url.pathname}?${query}` : url.pathname;
}
