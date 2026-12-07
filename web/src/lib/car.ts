import type { Locale } from "@/i18n/routing";
import type { CarCard, PersonalImportCard } from "./api/types";

export function isPersonalImport(car: CarCard | PersonalImportCard): car is PersonalImportCard {
  return "status" in car && car.status === "personal_import";
}

/** MU-10 (spec 022): the registry holds no mileage reading for this car, whether it was never
 * tested, has no mileage row at all or is a personal import. */
export function registryHasNoMileage(car: CarCard | PersonalImportCard): boolean {
  return isPersonalImport(car) || car.last_test_km == null;
}

/** The registry's model name often starts with the make ("MAZDA 3", "מאזדה 3"); repeating the
 * make would read "Mazda MAZDA 3". */
export function joinMakeAndModel(
  rawMake: string | null | undefined,
  rawModel: string | null | undefined,
): string {
  const make = (rawMake ?? "").trim();
  const model = (rawModel ?? "").trim();
  if (!make || !model) return make || model;
  const makeWords = make.toLowerCase().split(/\s+/).filter(Boolean);
  const modelWords = model.toLowerCase().split(/\s+/).filter(Boolean);
  const startsWithMake = makeWords.every((word, index) => modelWords[index] === word);
  return startsWithMake ? model : `${make} ${model}`;
}

/** I-8.a: a registry value in the page's language, falling back to the other one. */
export function inPageLanguage(
  locale: Locale,
  hebrew: string | null | undefined,
  english: string | null | undefined,
): string | null {
  const [own, other] = locale === "he" ? [hebrew, english] : [english, hebrew];
  return own?.trim() || other?.trim() || null;
}

/** I-8.a: make and model in the page's language, falling back to the other one. A personal
 * import has neither, so it has no name. */
export function carName(car: CarCard | PersonalImportCard, locale: Locale): string | null {
  if (isPersonalImport(car)) return null;
  const hebrew = joinMakeAndModel(car.make_he, car.model_he);
  const english = joinMakeAndModel(car.make_en, car.commercial_name);
  return inPageLanguage(locale, hebrew, english);
}
