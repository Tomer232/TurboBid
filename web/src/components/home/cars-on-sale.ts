import type { ListingOut } from "@/lib/api/types";

// 059 RC-1: the masthead takes turns among this many ranked cars.
export const MASTHEAD_CARS = 7;

/** RC-1: the cars the masthead may show at `now`, in the server's rank order: each listing
 * once, and none whose end has passed while its close is still waiting to be processed. */
export function carsOnSale(listings: ListingOut[], now: number): ListingOut[] {
  const seen = new Set<string>();
  const cars: ListingOut[] = [];
  for (const listing of listings) {
    const ended = listing.ends_at !== null && Date.parse(listing.ends_at) <= now;
    if (ended || seen.has(listing.id)) continue;
    seen.add(listing.id);
    cars.push(listing);
  }
  return cars.slice(0, MASTHEAD_CARS);
}

/** The next moment after `now` at which one of `listings` ends, or null when none will. */
export function nextEnd(listings: ListingOut[], now: number): number | null {
  const ends = listings
    .flatMap((listing) => (listing.ends_at === null ? [] : [Date.parse(listing.ends_at)]))
    .filter((end) => end > now);
  return ends.length === 0 ? null : Math.min(...ends);
}
