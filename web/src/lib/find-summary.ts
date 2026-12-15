import type { FindOut, FindSort, Fuel } from "./api/types";

// 065Q applies this minimum with family unless the buyer supplies a seat limit.
export const FAMILY_CAR_SEATS = 5;

/** 065S S2, S3: what a search's reply says about its matches, kept with its turn so a restored
 * turn says the same. `exact` is false when an older answer gave no total, so the count is only
 * what came back. */
export interface FindSummary {
  total: number;
  exact: boolean;
  /** The cards shown before Show more. */
  visible: number;
  sort: FindSort;
  orderAnnounced: boolean;
  family: boolean;
  /** The first card's current price, under a price order only. */
  leadPrice: number | null;
}

const PRICE_ORDERS: FindSort[] = ["price_asc", "price_desc"];

export function summaryOf(answer: FindOut): FindSummary {
  const returned = answer.results.length + answer.more.length;
  const sort = answer.sort ?? "relevance";
  const lead = answer.results[0]?.listing;
  const order = answer.criteria?.find(({ key }) => key === "sort")?.label;
  return {
    total: answer.total_matches ?? returned,
    exact: answer.total_matches != null,
    visible: answer.results.length,
    sort,
    orderAnnounced: Boolean(order && answer.notices?.some((notice) => notice.toLowerCase().startsWith(order.toLowerCase()))),
    family: answer.family === true,
    leadPrice: lead && PRICE_ORDERS.includes(sort) ? (lead.current_price ?? lead.starting_price) : null,
  };
}

const HYBRIDS: Fuel[] = ["hybrid_petrol", "hybrid_diesel"];

/** 065S S1: both hybrid fuels read as one "hybrid", in the place of the first; one hybrid alone
 * keeps its precise name, and every other fuel stays. Matching is unchanged. */
export function fuelNames(fuel: Fuel[]): (Fuel | "hybrid")[] {
  if (!HYBRIDS.every((kind) => fuel.includes(kind))) return fuel;
  const first = fuel.findIndex((kind) => HYBRIDS.includes(kind));
  const others = fuel.filter((kind) => !HYBRIDS.includes(kind));
  return [...others.slice(0, first), "hybrid", ...others.slice(first)];
}
