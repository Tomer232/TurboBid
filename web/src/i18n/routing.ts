import { defineRouting } from "next-intl/routing";

const ONE_YEAR_IN_SECONDS = 60 * 60 * 24 * 365;

/** I-2.a: every page under /he or /en; Hebrew when nothing else is known. */
export const routing = defineRouting({
  locales: ["he", "en"],
  defaultLocale: "he",
  localePrefix: "always",
  localeCookie: { name: "NEXT_LOCALE", maxAge: ONE_YEAR_IN_SECONDS },
});

export type Locale = (typeof routing.locales)[number];

export const DIRECTIONS: Record<Locale, "rtl" | "ltr"> = { he: "rtl", en: "ltr" };
