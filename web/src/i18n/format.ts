import { createFormatter, useLocale } from "next-intl";
import type { Locale } from "./routing";

export const TIME_ZONE = "Asia/Jerusalem";

const INTL_LOCALES: Record<Locale, string> = { he: "he-IL", en: "en-IL" };

// Numeric fields only: a Hebrew month name or RTL punctuation would scramble inside
// the dir="ltr" wrapper every date sits in (I-4.a).
const NUMERIC_DATE = { day: "numeric", month: "numeric", year: "numeric" } as const;
const NUMERIC_MONTH = { month: "numeric", year: "numeric" } as const;
const NUMERIC_DATE_TIME = { ...NUMERIC_DATE, hour: "2-digit", minute: "2-digit", hourCycle: "h23" } as const;

/** I-5.a: every price, number and date on screen goes through these. */
export function createFormats(locale: Locale) {
  // next-intl types `locale` as a routing locale; Intl itself takes the regional tag.
  const intlLocale = INTL_LOCALES[locale] as Locale;
  const format = createFormatter({ locale: intlLocale, timeZone: TIME_ZONE });
  return {
    price: (shekels: number) =>
      format.number(shekels, { style: "currency", currency: "ILS", maximumFractionDigits: 0 }),
    number: (value: number) => format.number(value),
    /** A share from 0 to 1, as a whole percentage. */
    percent: (share: number) => format.number(share, { style: "percent", maximumFractionDigits: 0 }),
    /** A change, with its sign: "+2", "-3" (spec 060). */
    signed: (value: number) => format.number(value, { signDisplay: "exceptZero" }),
    twoDigits: (value: number) => format.number(value, { minimumIntegerDigits: 2 }),
    date: (iso: string) => format.dateTime(new Date(iso), NUMERIC_DATE),
    /** A date known only to its month, such as an ownership month (051 C-3). */
    month: (iso: string) => format.dateTime(new Date(iso), NUMERIC_MONTH),
    dateTime: (iso: string) => format.dateTime(new Date(iso), NUMERIC_DATE_TIME),
    timestamp: (iso: string) => format.dateTime(new Date(iso), { ...NUMERIC_DATE_TIME, second: "2-digit" }),
    list: (items: string[]) => format.list(items, { type: "conjunction" }),
    /** "petrol or diesel": a list of which any one will do. */
    alternatives: (items: string[]) => format.list(items, { type: "disjunction" }),
  };
}

export type Formats = ReturnType<typeof createFormats>;

export function useFormats(): Formats {
  return createFormats(useLocale());
}
