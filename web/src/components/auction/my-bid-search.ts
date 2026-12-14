import { getMyBids } from "@/lib/api/listing-browser";
import type { MyBidPage } from "@/lib/api/types";
import type { MyBidLookup } from "./bid-standing";

/** The page size getMyBids asks for. Every page but the last of a stable read holds exactly
 * this many listings, which is how a page that skipped or repeated rows is told apart. */
export const MY_BID_PAGE_SIZE = 100;

/** A search the caller no longer needs: the page closed, or the account, listing or auction
 * moved on between two pages. */
export type MyBidSearch = MyBidLookup | { kind: "superseded" };

const INCOMPLETE: MyBidSearch = { kind: "incomplete" };

/**
 * Finds one listing in the viewer's bids (`GET /users/me/bids`), reading the pages after the
 * first only while it has not turned up. The first page's `total` fixes how many pages there
 * are, so a search reads each page at most once and never more pages than that. `absent`
 * needs every page read, all agreeing on `total`, each the expected length and none repeating
 * a listing: a bid placed meanwhile reorders the pages and can hide a listing between two of
 * them. Anything short of that is `incomplete`. A failed request rejects. `stillWanted` is
 * asked before each further page.
 */
export async function findMyBid(listingId: string, stillWanted: () => boolean): Promise<MyBidSearch> {
  const first = await getMyBids();
  const found = lookIn(first, listingId);
  if (found !== null) return found;
  const { total } = first;
  if (!Number.isSafeInteger(total) || total < 0) return INCOMPLETE;

  const pageCount = Math.max(1, Math.ceil(total / MY_BID_PAGE_SIZE));
  const seen = new Set<string>();
  for (let page = 1; page <= pageCount; page += 1) {
    if (page > 1 && !stillWanted()) return { kind: "superseded" };
    const current = page === 1 ? first : await getMyBids(page);
    const foundLater = lookIn(current, listingId);
    if (foundLater !== null) return foundLater;
    if (current.total !== total || current.items.length !== expectedLength(page, total)) return INCOMPLETE;
    if (!addAllNew(seen, current)) return INCOMPLETE;
  }
  return { kind: "absent" };
}

/** How many listings page `page` holds when `total` listings are split into full pages. */
function expectedLength(page: number, total: number): number {
  return Math.min(MY_BID_PAGE_SIZE, total - (page - 1) * MY_BID_PAGE_SIZE);
}

/** Adds the page's listing ids to `seen`; false when one was already there. */
function addAllNew(seen: Set<string>, page: MyBidPage): boolean {
  for (const item of page.items) {
    if (seen.has(item.listing.id)) return false;
    seen.add(item.listing.id);
  }
  return true;
}

function lookIn(page: MyBidPage, listingId: string): MyBidLookup | null {
  const item = page.items.find((candidate) => candidate.listing.id === listingId);
  return item === undefined ? null : { kind: "found", item };
}
