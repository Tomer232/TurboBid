import type { Locale } from "@/i18n/routing";
import type { CarCard, PersonalImportCard } from "./api/types";

export function isPersonalImport(car: CarCard | PersonalImportCard): car is PersonalImportCard {
  return "status" in car && car.status === "personal_import";
}

/** I-8.a: make and model in the page's language, falling back to the other one. A personal
 * import has neither, so it has no name. */
export function carName(car: CarCard | PersonalImportCard, locale: Locale): string | null {
  if (isPersonalImport(car)) return null;
  const hebrew = [car.make_he, car.model_he].filter(Boolean).join(" ");
  const english = [car.make_en, car.commercial_name].filter(Boolean).join(" ");
  const [own, other] = locale === "he" ? [hebrew, english] : [english, hebrew];
  return own || other || null;
}
