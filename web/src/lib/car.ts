import type { Locale } from "@/i18n/routing";
import type { CarCard, PersonalImportCard } from "./api/types";

export function isPersonalImport(car: CarCard | PersonalImportCard): car is PersonalImportCard {
  return "status" in car && car.status === "personal_import";
}

/** The registry's commercial name often starts with the make ("MAZDA 3"); repeating the make
 * would read "Mazda MAZDA 3". */
export function englishCarName(
  rawMake: string | null | undefined,
  rawCommercialName: string | null | undefined,
): string {
  const make = (rawMake ?? "").trim();
  const commercialName = (rawCommercialName ?? "").trim();
  if (!make || !commercialName) return make || commercialName;
  const makeWords = make.toLowerCase().split(/\s+/).filter(Boolean);
  const commercialWords = commercialName.toLowerCase().split(/\s+/).filter(Boolean);
  const startsWithMake = makeWords.every((word, index) => commercialWords[index] === word);
  return startsWithMake ? commercialName : `${make} ${commercialName}`;
}

/** I-8.a: make and model in the page's language, falling back to the other one. A personal
 * import has neither, so it has no name. */
export function carName(car: CarCard | PersonalImportCard, locale: Locale): string | null {
  if (isPersonalImport(car)) return null;
  const hebrew = [car.make_he, car.model_he].filter(Boolean).join(" ");
  const english = englishCarName(car.make_en, car.commercial_name);
  const [own, other] = locale === "he" ? [hebrew, english] : [english, hebrew];
  return own || other || null;
}
