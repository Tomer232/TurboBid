import type { Locale } from "@/i18n/routing";
import type { CarCard, ListingOut } from "./api/types";
import { inPageLanguage, isPersonalImport } from "./car";
import { displayTitle } from "./localized-text";

function cleanText(value: string | null | undefined): string {
  return value?.trim().replace(/\s+/g, " ") ?? "";
}

/** Raw registry make and model fields can contain a factory country or a model code. */
export function buyerCarFields(car: CarCard): { make: string; model: string; trim: string } {
  const trim = cleanText(car.trim);
  return {
    make: cleanText(car.make_en),
    model: cleanText(car.commercial_name),
    trim: /^s[ -]line$/i.test(trim) ? "S-Line" : trim,
  };
}

function includesWholeWords(text: string, phrase: string): boolean {
  const literal = phrase.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const word = "\\p{L}\\p{M}\\p{N}";
  return new RegExp(`(^|[^${word}])${literal}(?=$|[^${word}])`, "iu").test(text);
}

export function buyerModelName({ make, model }: ReturnType<typeof buyerCarFields>): string {
  if (!make) return model;
  if (!model || model.toLowerCase() === make.toLowerCase()) return make;
  if (model.toLowerCase().startsWith(`${make.toLowerCase()} `)) return make + model.slice(make.length);
  if (includesWholeWords(model, make)) return model;
  return `${make} ${model}`;
}

/** The fields a buyer-facing name is built from. */
export type ListingTitleFields = Pick<ListingOut, "car" | "title" | "title_source">;

/** 059E AT-3, AT-6: the one buyer-facing name for gallery, detail, search, masthead, questions
 * and share metadata. An automatic or edited title is shown as stored; a legacy one keeps
 * spec 026's name. Each language is judged on its own. */
export function buyerListingTitle(listing: ListingTitleFields, locale: Locale): string | null {
  const source = listing.title_source?.[locale] ?? "legacy";
  if (source === "legacy") return legacyListingTitle(listing, locale);
  return displayTitle(cleanText(listing.title[locale])) || legacyListingTitle(listing, locale);
}

/** Spec 026 (CD-2, HM-5, CP-1): derive the buyer title from the existing snapshot. */
function legacyListingTitle({ car, title }: ListingTitleFields, locale: Locale): string | null {
  if (isPersonalImport(car)) return inPageLanguage(locale, displayTitle(title.he), displayTitle(title.en));

  const fields = buyerCarFields(car);
  let name = buyerModelName(fields);
  if (fields.trim === "S-Line") {
    name = name.replace(/(^|[^\p{L}\p{M}\p{N}])s[ -]line(?=$|[^\p{L}\p{M}\p{N}])/giu, "$1S-Line");
  }
  const year = car.year == null ? "" : String(car.year);
  if (fields.trim && !includesWholeWords(name, fields.trim)) {
    if (year && name.endsWith(` ${year}`)) name = name.slice(0, -year.length).trimEnd();
    name = `${name} ${fields.trim}`.trim();
  }
  if (year && !includesWholeWords(name, year)) name = `${name} ${year}`.trim();
  return name || null;
}
