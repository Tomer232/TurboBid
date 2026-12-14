import { getMyBids } from "@/lib/api/listing-browser";
import type { MyBidPage } from "@/lib/api/types";
import type { MyBidLookup } from "./bid-standing";

/** The most pages of the viewer's bids one search reads: 1,000 listings at the API's largest
 * page. A viewer with more is never taken for someone with no bid; their standing stays unknown. */
export const MAX_MY_BID_PAGES = 10;

/** A search the caller no longer needs: the page closed, or the account, listing or auction
 * moved on between two pages. */
export type MyBidSearch = MyBidLookup | { kind: "superseded" };

/**
 * Finds one listing in the viewer's bids (`GET /users/me/bids`), reading the pages after the
 * first only while it has not turned up. `absent` needs every page, all agreeing on `total` and
 * together holding that many distinct listings: a bid placed meanwhile reorders the pages and
 * can hide a listing between two of them. Anything short of that is `incomplete`. A failed
 * request rejects. `stillWanted` is asked before each further page.
 */
export async function findMyBid(listingId: string, stillWanted: () => boolean): Promise<MyBidSearch> {
  const first = await getMyBids();
  const found = lookIn(first, listingId);
  if (found !== null) return found;
  const { total } = first;
  if (first.items.length === total) return { kind: "absent" };
  if (first.items.length === 0 || first.items.length > total) return { kind: "incomplete" };
  if (Math.ceil(total / first.items.length) > MAX_MY_BID_PAGES) return { kind: "incomplete" };

  const seen = new Set(first.items.map((item) => item.listing.id));
  for (let page = 2; seen.size < total; page += 1) {
    if (page > MAX_MY_BID_PAGES) return { kind: "incomplete" };
    if (!stillWanted()) return { kind: "superseded" };
    const next = await getMyBids(page);
    const foundLater = lookIn(next, listingId);
    if (foundLater !== null) return foundLater;
    if (next.total !== total || next.items.length === 0) return { kind: "incomplete" };
    for (const item of next.items) seen.add(item.listing.id);
  }
  return seen.size === total ? { kind: "absent" } : { kind: "incomplete" };
}

function lookIn(page: MyBidPage, listingId: string): MyBidLookup | null {
  const item = page.items.find((candidate) => candidate.listing.id === listingId);
  return item === undefined ? null : { kind: "found", item };
}
