import { ApiError, apiRequest } from "@/lib/api/request";
import { parseRecentPublications, type RecentPublications } from "./events";

export interface RecentPublicationsQuery {
  /** A cursor from the feed or an earlier answer: only newer publications. */
  since?: string;
  /** A `next_page_token`: older publications, without moving `cursor`. */
  pageToken?: string;
  limit?: number;
}

/** NEW-3: first publications of the last 30 minutes whose listing is still live, newest
 * first. Rejects with an ApiError: the API's problem, or `invalid_response` for a body that
 * breaks the contract. */
export async function getRecentPublications(
  query: RecentPublicationsQuery = {},
): Promise<RecentPublications> {
  const params = new URLSearchParams();
  if (query.since !== undefined) params.set("since", query.since);
  if (query.pageToken !== undefined) params.set("page_token", query.pageToken);
  if (query.limit !== undefined) params.set("limit", String(query.limit));
  const suffix = params.size > 0 ? `?${params}` : "";
  const body = await apiRequest<unknown>(`/api/listing/live/publications${suffix}`, {
    cache: "no-store",
  });
  const publications = parseRecentPublications(body);
  if (publications === null) {
    throw new ApiError({ status: 200, code: "invalid_response", request_id: null });
  }
  return publications;
}
