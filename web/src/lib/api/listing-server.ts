import { apiRequest } from "./request";
import type { BidPage, ListingDetailOut, ListingPage, QuestionPage } from "./types";

/** Server-side reads (UI-6): straight to listing-service, without the visitor's cookie, so
 * a server-rendered page always shows the public view. */
function listingServiceUrl(path: string): string {
  const base = process.env.LISTING_API_URL;
  if (!base) throw new Error("LISTING_API_URL is not set");
  return `${base}/api/v1${path}`;
}

const FRESH: RequestInit = { cache: "no-store" };

export function fetchListings(query: URLSearchParams): Promise<ListingPage> {
  return apiRequest(listingServiceUrl(`/listings?${query}`), FRESH);
}

export function fetchListing(listingId: string): Promise<ListingDetailOut> {
  return apiRequest(listingServiceUrl(`/listings/${encodeURIComponent(listingId)}`), FRESH);
}

export function fetchBids(listingId: string): Promise<BidPage> {
  return apiRequest(listingServiceUrl(`/listings/${encodeURIComponent(listingId)}/bids`), FRESH);
}

/** The newest questions, one page of the API's largest size. */
export function fetchQuestions(listingId: string): Promise<QuestionPage> {
  return apiRequest(
    listingServiceUrl(`/listings/${encodeURIComponent(listingId)}/questions?page_size=100`),
    FRESH,
  );
}
