import type { Duration, ListingCreateIn, LocalizedText, LocalizedTextIn } from "./api/types";
import { MAXIMUM_RESERVE_PRICE, MAXIMUM_STARTING_PRICE, MINIMUM_STARTING_PRICE } from "./price-limits";

/** Spec 001's limits on a new listing, as `ListingCreateIn` in the contract states them. The
 * client checks them before sending (NF-28); the server checks them again and wins. */
const MILEAGE = { min: 0, max: 999_999 };
const PRICE = { min: 1, max: 1_000_000_000 };
const TITLE = { min: 5, max: 120 };
const DESCRIPTION_MAX = 5000;

const MINUTE_MS = 60 * 1000;
const DAY_MS = 24 * 60 * MINUTE_MS;
/** L-4: a custom end time is 10 minutes to 30 days ahead. */
const CUSTOM_END = { minAheadMs: 10 * MINUTE_MS, maxAheadMs: 30 * DAY_MS };

export const DURATIONS: Duration[] = ["10m", "1h", "24h", "7d", "30d", "custom"];

export const LANGUAGES = ["he", "en"] as const;
export type Language = (typeof LANGUAGES)[number];

/** The form's fields as typed. */
export interface ListingFields {
  mileage: string;
  starting_price: string;
  reserve_price: string;
  duration: Duration;
  /** A `datetime-local` value, in the seller's own time zone; used when `duration` is `custom`. */
  custom_ends_at: string;
  title: LocalizedText;
  description: LocalizedText;
}

/** A field the form can show a problem on. `title` alone means no title in either language. */
export type FieldName =
  | "mileage"
  | "starting_price"
  | "reserve_price"
  | "custom_ends_at"
  | "title"
  | `title.${Language}`
  | `description.${Language}`;

/** Per field, the `field_errors` catalogue key of its problem. */
export type FieldProblems = Partial<Record<FieldName, string>>;

const NO_TEXT: LocalizedText = { he: "", en: "" };

/** WS-1: a new form for a car; the mileage starts at the registry's last reading when there is one. */
export function emptyFields(registryKm: number | null): ListingFields {
  return {
    mileage: registryKm === null ? "" : String(registryKm),
    starting_price: "",
    reserve_price: "",
    duration: "7d",
    custom_ends_at: "",
    title: NO_TEXT,
    description: NO_TEXT,
  };
}

function wholeNumberProblem(typed: string, { min, max }: { min: number; max: number }): string | null {
  if (typed.trim() === "") return "missing";
  const value = Number(typed);
  if (!Number.isInteger(value)) return "int_parsing";
  if (value < min) return "greater_than_equal";
  if (value > max) return "less_than_equal";
  return null;
}

function lengthProblem(text: string, { min, max }: { min: number; max: number }): string | null {
  if (text.length < min) return text.length === 0 ? "missing" : "string_too_short";
  if (text.length > max) return "string_too_long";
  return null;
}

/** L-16: a mileage below the registry's last reading is refused, as listing-service refuses it. */
export function mileageProblem(typed: string, registryKm: number | null): string | null {
  const problem = wholeNumberProblem(typed, MILEAGE);
  if (problem) return problem;
  return registryKm !== null && Number(typed) < registryKm ? "mileage_below_registry" : null;
}

/** L-20 (spec 044 SP-5): a whole number from 500 to 5,000,000. */
function startingPriceProblem(typed: string): string | null {
  const problem = wholeNumberProblem(typed, PRICE);
  if (problem) return problem;
  if (Number(typed) < MINIMUM_STARTING_PRICE) return "starting_price_too_low";
  if (Number(typed) > MAXIMUM_STARTING_PRICE) return "starting_price_too_high";
  return null;
}

/** L-20 (spec 044 SP-5): at most 5,000,000, and at least a valid starting price. */
function reservePriceProblem(typed: string, startingPrice: number | null): string | null {
  const problem = wholeNumberProblem(typed, PRICE);
  if (problem) return problem;
  if (Number(typed) > MAXIMUM_RESERVE_PRICE) return "reserve_price_too_high";
  return startingPrice !== null && Number(typed) < startingPrice ? "reserve_below_start" : null;
}

/** L-4: the custom end time, from 10 minutes to 30 days after `nowMs`. */
function customEndProblem(local: string, nowMs: number): string | null {
  if (local === "") return "missing";
  const endMs = new Date(local).getTime();
  if (Number.isNaN(endMs)) return "invalid";
  const ahead = endMs - nowMs;
  return ahead < CUSTOM_END.minAheadMs || ahead > CUSTOM_END.maxAheadMs ? "custom_end_out_of_range" : null;
}

/** LS-6: a title in at least one language; each language that has one within the limits. */
function textProblems(title: LocalizedText, description: LocalizedText): FieldProblems {
  const problems: FieldProblems = {};
  if (title.he.trim() === "" && title.en.trim() === "") problems.title = "missing";
  for (const language of LANGUAGES) {
    const titleProblem = title[language] === "" ? null : lengthProblem(title[language], TITLE);
    if (titleProblem) problems[`title.${language}`] = titleProblem;
    const descriptionProblem = lengthProblem(description[language], { min: 0, max: DESCRIPTION_MAX });
    if (descriptionProblem) problems[`description.${language}`] = descriptionProblem;
  }
  return problems;
}

/** Every field's problem; an empty object means the listing can be sent. */
export function listingFieldProblems(fields: ListingFields, registryKm: number | null, nowMs: number): FieldProblems {
  const problems: FieldProblems = {};
  const mileage = mileageProblem(fields.mileage, registryKm);
  if (mileage) problems.mileage = mileage;
  const start = startingPriceProblem(fields.starting_price);
  if (start) problems.starting_price = start;
  if (fields.reserve_price.trim() !== "") {
    const reserve = reservePriceProblem(fields.reserve_price, start ? null : Number(fields.starting_price));
    if (reserve) problems.reserve_price = reserve;
  }
  if (fields.duration === "custom") {
    const customEnd = customEndProblem(fields.custom_ends_at, nowMs);
    if (customEnd) problems.custom_ends_at = customEnd;
  }
  return { ...problems, ...textProblems(fields.title, fields.description) };
}

/** The `datetime-local` value of a moment, in the browser's time zone. */
export function localInputValue(moment: Date): string {
  const local = new Date(moment.getTime() - moment.getTimezoneOffset() * MINUTE_MS);
  return local.toISOString().slice(0, 16);
}

/** The earliest and latest custom end times a `datetime-local` input offers. */
export function customEndLimits(nowMs: number): { min: string; max: string } {
  return {
    min: localInputValue(new Date(nowMs + CUSTOM_END.minAheadMs)),
    max: localInputValue(new Date(nowMs + CUSTOM_END.maxAheadMs)),
  };
}

/** LS-6: only the languages that have text; listing-service copies one into the other. */
function filledLanguages(text: LocalizedText): LocalizedTextIn {
  return Object.fromEntries(LANGUAGES.filter((language) => text[language].trim() !== "").map((language) => [language, text[language]]));
}

/** The body of `POST /listings` for fields that passed `listingFieldProblems`. */
export function createRequest(plate: string, fields: ListingFields): ListingCreateIn {
  return {
    plate,
    mileage: Number(fields.mileage),
    starting_price: Number(fields.starting_price),
    reserve_price: fields.reserve_price.trim() === "" ? null : Number(fields.reserve_price),
    duration: fields.duration,
    custom_ends_at: fields.duration === "custom" ? new Date(fields.custom_ends_at).toISOString() : null,
    title: filledLanguages(fields.title),
    description: filledLanguages(fields.description),
  };
}
