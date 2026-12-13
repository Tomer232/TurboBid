import type { ListingLiveEvent } from "@/lib/live/events";
import { getRecentPublications } from "@/lib/live/publications";
import { MAX_REMEMBERED_LISTINGS } from "./announcement-state";

/** The largest page the service serves. */
export const PAGE_LIMIT = 50;
/** Four full pages hold as many listings as the tab remembers, so reading further could only
 * fetch what the tab would drop. This bounds one read, whatever the service answers. */
export const MAX_PAGES = MAX_REMEMBERED_LISTINGS / PAGE_LIMIT;

export interface PublicationsRead {
  /** Newest first, each listing once. */
  items: ListingLiveEvent[];
  /** The first page's high-water mark. Every page is bounded by it, so reading all of them
   * covers every publication up to it, and nothing newer. */
  cursor: string;
  /** The service refused `since`: `items` is the whole recent list, not only what is newer. */
  reset: boolean;
  /** Every page was read. False only when the page bound stopped the walk. */
  complete: boolean;
  serverTime: string;
}

/**
 * NEW-3: the recent publications newer than `since`, or all of them when `since` is null.
 * The service answers newest first, one page at a time, and its `cursor` is the stream's
 * high-water mark. Taking that cursor after the first page alone would skip the older
 * entries on the pages after it, so this follows `next_page_token` (keeping `since`) to
 * the end, at most MAX_PAGES pages.
 */
export async function readPublications(
  since: string | null,
  read: typeof getRecentPublications = getRecentPublications,
): Promise<PublicationsRead> {
  const query = since === null ? { limit: PAGE_LIMIT } : { since, limit: PAGE_LIMIT };
  const first = await read(query);
  const items = new Map(first.items.map((item) => [item.listing_id, item]));
  let reset = first.reset;
  let pageToken = first.next_page_token;
  const tokensRead = new Set<string>();
  let pages = 1;
  while (pageToken !== null && pages < MAX_PAGES && !tokensRead.has(pageToken)) {
    tokensRead.add(pageToken);
    const page = await read({ ...query, pageToken });
    for (const item of page.items) if (!items.has(item.listing_id)) items.set(item.listing_id, item);
    // Pruned mid-walk: this page ignored `since`, so the result is no longer only newer items.
    reset ||= page.reset;
    pageToken = page.next_page_token;
    pages += 1;
  }
  return {
    items: [...items.values()],
    cursor: first.cursor,
    reset,
    complete: pageToken === null,
    serverTime: first.server_time,
  };
}
