import { apiRequest, jsonBody } from "./request";
import type {
  AwaitingReplyList,
  BidPage,
  BidPlacedOut,
  DocumentOut,
  FindOut,
  ListingCreateIn,
  ListingDetailOut,
  ListingPage,
  ListingTextIn,
  ListingTextOut,
  MyBidPage,
  PhotoOut,
  PlateLookupOut,
  QuestionOut,
  SellerListingDetailOut,
  SellerListingOut,
  SellerListingPage,
  UserOut,
} from "./types";
import { uploadFile } from "./upload";

/** Browser-side calls (UI-4): same-origin paths that the rewrite or the reverse proxy sends
 * to listing-service. The session cookie travels with them on its own. */
const BASE = "/api/listing";

function listingPath(listingId: string): string {
  return `${BASE}/listings/${encodeURIComponent(listingId)}`;
}

export function getListings(query: URLSearchParams): Promise<ListingPage> {
  return apiRequest(`${BASE}/listings?${query}`, { cache: "no-store" });
}

export function getListing(listingId: string): Promise<ListingDetailOut> {
  return apiRequest(listingPath(listingId), { cache: "no-store" });
}

export function getBids(listingId: string): Promise<BidPage> {
  return apiRequest(`${listingPath(listingId)}/bids`, { cache: "no-store" });
}

export function placeBid(listingId: string, amount: number): Promise<BidPlacedOut> {
  return apiRequest(`${listingPath(listingId)}/bids`, { method: "POST", ...jsonBody({ amount }) });
}

export function getMe(): Promise<UserOut> {
  return apiRequest(`${BASE}/users/me`, { cache: "no-store" });
}

export function saveLanguage(locale: UserOut["locale"]): Promise<UserOut> {
  return apiRequest(`${BASE}/users/me`, { method: "PATCH", keepalive: true, ...jsonBody({ locale }) });
}

export interface SignUpFields {
  email: string;
  display_name: string;
  password: string;
  locale: UserOut["locale"];
}

export function signUp(fields: SignUpFields): Promise<UserOut> {
  return apiRequest(`${BASE}/users`, { method: "POST", ...jsonBody(fields) });
}

export function signIn(fields: { email: string; password: string }): Promise<UserOut> {
  return apiRequest(`${BASE}/sessions`, { method: "POST", ...jsonBody(fields) });
}

export function signOut(): Promise<void> {
  return apiRequest(`${BASE}/sessions/current`, { method: "DELETE" });
}

// ---------- selling (W-3, W-4, W-6) ----------

export function lookUpPlate(plate: string): Promise<PlateLookupOut> {
  return apiRequest(`${BASE}/registry/plates/${encodeURIComponent(plate)}`, { cache: "no-store" });
}

export function createListing(fields: ListingCreateIn): Promise<SellerListingOut> {
  return apiRequest(`${BASE}/listings`, { method: "POST", ...jsonBody(fields) });
}

/** L-15: the model's title and description for a car, in both languages. Nothing is saved. */
export function writeListingText(request: ListingTextIn): Promise<ListingTextOut> {
  return apiRequest(`${BASE}/listings/text`, { method: "POST", ...jsonBody(request) });
}

/** The seller's own view when the session is the seller's; the public view otherwise. */
export function getSellerListing(listingId: string): Promise<SellerListingDetailOut | ListingDetailOut> {
  return apiRequest(listingPath(listingId), { cache: "no-store" });
}

export function submitListing(listingId: string): Promise<SellerListingOut> {
  return apiRequest(`${listingPath(listingId)}/submit`, { method: "POST" });
}

export function uploadPhoto(listingId: string, file: File, onProgress: (fraction: number) => void): Promise<PhotoOut> {
  return uploadFile(`${listingPath(listingId)}/photos`, file, onProgress);
}

export function deletePhoto(listingId: string, photoId: string): Promise<void> {
  return apiRequest(`${listingPath(listingId)}/photos/${encodeURIComponent(photoId)}`, { method: "DELETE" });
}

export function uploadDocument(
  listingId: string,
  file: File,
  onProgress: (fraction: number) => void,
): Promise<DocumentOut> {
  return uploadFile(`${listingPath(listingId)}/documents`, file, onProgress);
}

export function deleteDocument(listingId: string, documentId: string): Promise<void> {
  return apiRequest(`${listingPath(listingId)}/documents/${encodeURIComponent(documentId)}`, {
    method: "DELETE",
  });
}

/** One page is enough for a person's own listings and bids: the API's largest. */
const LARGEST_PAGE = "page_size=100";

export function getMyListings(): Promise<SellerListingPage> {
  return apiRequest(`${BASE}/users/me/listings?${LARGEST_PAGE}`, { cache: "no-store" });
}

export function getMyBids(): Promise<MyBidPage> {
  return apiRequest(`${BASE}/users/me/bids?${LARGEST_PAGE}`, { cache: "no-store" });
}

// ---------- questions (Q-1, Q-4) ----------

export function askQuestion(listingId: string, text: string): Promise<QuestionOut> {
  return apiRequest(`${listingPath(listingId)}/questions`, { method: "POST", ...jsonBody({ text }) });
}

export function replyToQuestion(questionId: string, text: string): Promise<QuestionOut> {
  return apiRequest(`${BASE}/questions/${encodeURIComponent(questionId)}/reply`, {
    method: "POST",
    ...jsonBody({ text }),
  });
}

export function getAwaitingReplies(): Promise<AwaitingReplyList> {
  return apiRequest(`${BASE}/users/me/questions/awaiting-reply`, { cache: "no-store" });
}

// ---------- find me a car (FC-1) ----------

export function findCars(text: string): Promise<FindOut> {
  return apiRequest(`${BASE}/listings/find`, { method: "POST", ...jsonBody({ text }) });
}

/** Photo URLs in API answers are listing-service paths; the browser reaches them here. */
export function photoSource(apiPath: string): string {
  return apiPath.replace(/^\/api\/v1\//, `${BASE}/`);
}
