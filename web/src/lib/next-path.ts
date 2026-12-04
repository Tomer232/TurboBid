const LOCALE_PREFIX = /^\/(he|en)(?=\/|\?|$)/;

/** W-5: where to go after signing in. Only a path on this site is accepted, so `?next=`
 * cannot send anyone elsewhere; the locale prefix is dropped because the account's language
 * decides it. */
export function safeNextPath(raw: string | string[] | undefined): string {
  if (typeof raw !== "string" || !raw.startsWith("/") || raw.startsWith("//") || raw.includes("\\")) {
    return "/";
  }
  return raw.replace(LOCALE_PREFIX, "") || "/";
}
