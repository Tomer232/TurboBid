/** The filters `GET /listings` supports (W-1). */
export const BROWSE_FILTERS = [
  "status",
  "sort",
  "make",
  "model",
  "year_min",
  "year_max",
  "max_price",
] as const;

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
  return query;
}
