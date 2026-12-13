/** 059C CC-3: the car the buyer asked about from the home page's carousel, so that Back to that
 * home page features it again. It is used once: the next time the carousel shows, whether the
 * buyer came back through the browser's history or not. Only a return to the very page the Ask
 * was made on restores it; the logo forgets it at once (059A), and any other way home starts
 * again from the first car. */
interface AskedCar {
  listingId: string;
  /** The home page the Ask was made on, with its query. */
  from: string;
}

let asked: AskedCar | null = null;
let returnedTo: string | null = null;

function currentPlace(): string {
  return window.location.pathname + window.location.search;
}

if (typeof window !== "undefined") {
  // The browser has already moved to the entry it returns to when this fires.
  window.addEventListener("popstate", () => {
    returnedTo = currentPlace();
  });
}

export function rememberAskedListing(listingId: string): void {
  asked = { listingId, from: currentPlace() };
  returnedTo = null;
}

/** Where the asked car is among `listingIds` on a return to the page it was asked on, or 0 when
 * the buyer came another way or the car is no longer featured. */
export function returnIndex(listingIds: string[]): number {
  // The server has no history to return through, and never an Ask.
  if (asked === null || returnedTo === null) return 0;
  const place = currentPlace();
  if (returnedTo !== place || asked.from !== place) return 0;
  return Math.max(listingIds.indexOf(asked.listingId), 0);
}

/** The carousel has shown, or the logo reset the home page: a later visit is not a return. */
export function forgetAskedListing(): void {
  asked = null;
  returnedTo = null;
}
