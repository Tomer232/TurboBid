/** 059C CC-3: the car the buyer asked about from the home page's carousel, so that Back to the
 * home page features it again. Only a return through the browser's history restores it: the
 * logo or any link home starts again from the first car. */
let askedListingId: string | null = null;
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
  askedListingId = listingId;
  returnedTo = null;
}

/** Where the asked car is among `listingIds` after a return to this page, or 0 when the buyer
 * came another way or the car is no longer featured. */
export function returnIndex(listingIds: string[]): number {
  if (askedListingId === null || returnedTo !== currentPlace()) return 0;
  return Math.max(listingIds.indexOf(askedListingId), 0);
}

/** Once the carousel has used it, a later visit is not a return. */
export function forgetReturn(): void {
  returnedTo = null;
}
