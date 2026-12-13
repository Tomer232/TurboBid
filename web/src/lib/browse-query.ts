import { BADGE_ORDER, type FindFilters } from "./api/types";

/** The filters a visitor sets in the Filter panel (HM-8). */
export const PANEL_FILTERS = ["make", "model", "year_min", "year_max", "max_price"] as const;

/** What the home page's query string may hold for `GET /listings` (W-1, HM-8). */
const BROWSE_FILTERS = ["status", "sort", "no_red", "min_seller_level", ...PANEL_FILTERS] as const;

/** HM-7: cards per page of the list. */
export const LIST_PAGE_SIZE = 12;

/** The page's query string reduced to the filters the API knows. An empty form field is
 * left out, since the API rejects an empty value. */
export function browseQuery(
  searchParams: Record<string, string | string[] | undefined>,
): URLSearchParams {
  const query = new URLSearchParams();
  for (const name of BROWSE_FILTERS) {
    const value = searchParams[name];
    if (typeof value === "string" && value.trim() !== "") query.set(name, value.trim());
  }
  const green = Array.isArray(searchParams.green) ? searchParams.green : [searchParams.green];
  for (const badge of BADGE_ORDER) {
    if (green.includes(badge)) query.append("green", badge);
  }
  return query;
}

/** Demo L F7, 056 Demo B: the part of a page's query that may travel in a sign-in's way back:
 * the list's filters, its page and the badges, never typed text, a plate or a handle. */
export function navigationQuery(params: URLSearchParams): URLSearchParams {
  const query = new URLSearchParams();
  for (const name of [...BROWSE_FILTERS, "page"]) {
    const value = params.get(name);
    if (value !== null && value.trim() !== "") query.set(name, value.trim());
  }
  for (const badge of BADGE_ORDER) {
    if (params.getAll("green").includes(badge)) query.append("green", badge);
  }
  return query;
}

/** HM-8: how many panel filters the query sets. */
export function countPanelFilters(query: URLSearchParams): number {
  return PANEL_FILTERS.filter((name) => query.has(name)).length;
}

/** The query for one page of the list. */
export function pageQuery(query: URLSearchParams, page: number): URLSearchParams {
  const paged = new URLSearchParams(query);
  paged.set("page", String(page));
  paged.set("page_size", String(LIST_PAGE_SIZE));
  return paged;
}

/** HM-15: the live cars for the filters "find me a car" applied, best documented first. A list
 * filter repeats its parameter and means "any of" (spec 015 F-3). */
export function findFiltersQuery(filters: FindFilters): URLSearchParams {
  const query = new URLSearchParams({ sort: "rank" });
  for (const [name, value] of Object.entries(filters)) {
    if (value === undefined || value === null) continue;
    const values = name === "green" ? BADGE_ORDER.filter((badge) => filters.green?.includes(badge)) : value;
    for (const one of Array.isArray(values) ? values : [values]) query.append(name, String(one));
  }
  return query;
}
