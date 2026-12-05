import type { Duration, ListingCreateIn } from "./api/types";

/** Spec 001's limits on a new listing, as `ListingCreateIn` in the contract states them. The
 * client checks them before sending (NF-28); the server checks them again and wins. */
const MILEAGE = { min: 0, max: 999_999 };
const PRICE = { min: 1, max: 1_000_000_000 };
const TITLE = { min: 5, max: 120 };
const DESCRIPTION_MAX = 5000;

export const DURATIONS: Duration[] = ["10m", "1h", "24h", "7d"];

/** The form's fields as typed. */
export interface ListingFields {
  mileage: string;
  starting_price: string;
  reserve_price: string;
  duration: Duration;
  title: string;
  description: string;
}

/** Per field, the `field_errors` catalogue key of its problem. */
export type FieldProblems = Partial<Record<keyof ListingFields, string>>;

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

/** Every field's problem; an empty object means the listing can be sent. */
export function listingFieldProblems(fields: ListingFields): FieldProblems {
  const problems: FieldProblems = {};
  const mileage = wholeNumberProblem(fields.mileage, MILEAGE);
  if (mileage) problems.mileage = mileage;
  const start = wholeNumberProblem(fields.starting_price, PRICE);
  if (start) problems.starting_price = start;
  if (fields.reserve_price.trim() !== "") {
    const reserve = wholeNumberProblem(fields.reserve_price, PRICE);
    if (reserve) problems.reserve_price = reserve;
    else if (!start && Number(fields.reserve_price) < Number(fields.starting_price)) {
      problems.reserve_price = "reserve_below_start";
    }
  }
  const title = lengthProblem(fields.title, TITLE);
  if (title) problems.title = title;
  const description = lengthProblem(fields.description, { min: 0, max: DESCRIPTION_MAX });
  if (description) problems.description = description;
  return problems;
}

/** The body of `POST /listings` for fields that passed `listingFieldProblems`. */
export function createRequest(plate: string, fields: ListingFields): ListingCreateIn {
  return {
    plate,
    mileage: Number(fields.mileage),
    starting_price: Number(fields.starting_price),
    reserve_price: fields.reserve_price.trim() === "" ? null : Number(fields.reserve_price),
    duration: fields.duration,
    title: fields.title,
    description: fields.description,
  };
}
