import { apiRequest, jsonBody } from "./request";
import type { BidPage, BidPlacedOut, ListingDetailOut, UserOut } from "./types";

/** Browser-side calls (UI-4): same-origin paths that the rewrite or the reverse proxy sends
 * to listing-service. The session cookie travels with them on its own. */
const BASE = "/api/listing";

function listingPath(listingId: string): string {
  return `${BASE}/listings/${encodeURIComponent(listingId)}`;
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

/** Photo URLs in API answers are listing-service paths; the browser reaches them here. */
export function photoSource(apiPath: string): string {
  return apiPath.replace(/^\/api\/v1\//, `${BASE}/`);
}
