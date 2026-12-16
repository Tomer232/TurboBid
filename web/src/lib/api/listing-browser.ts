import { ApiError, apiExchange, apiRequest, jsonBody } from "./request";
import type {
  AuctionAnswer,
  AwaitingReplyList,
  BadgeActionChoiceIn,
  MileageCorrection,
  BadgeActionsOut,
  BidPage,
  BidPlacedOut,
  CurrentSessionOut,
  DocumentOut,
  FindOut,
  GalleryOrderIn,
  GalleryReview,
  GoogleChallengeOut,
  ListingCreateIn,
  ListingDetailOut,
  ListingPage,
  ListingPatchIn,
  ListingTextIn,
  ListingTextOut,
  MyBidPage,
  MyNotificationPage,
  PhotoOut,
  PlateLookupOut,
  PlatePhotoOut,
  Problem,
  QuestionLanguage,
  QuestionOut,
  QuestionPage,
  ReturnIntentCreatedOut,
  ReturnIntentIn,
  ReturnIntentOut,
  SessionCheck,
  SellerListingDetailOut,
  SellerListingOut,
  SellerListingPage,
  SellDraftDestination,
  SellDraftOut,
  SellDraftPatchIn,
  SellTurnIn,
  SellTurnOut,
  TranslationOut,
  TranslationPart,
  UnreadCountOut,
  UserOut,
  VisibleFactsOut,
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

export function getListing(listingId: string, signal?: AbortSignal): Promise<ListingDetailOut> {
  return apiRequest(listingPath(listingId), { cache: "no-store", signal });
}

export function getBids(listingId: string): Promise<BidPage> {
  return apiRequest(`${listingPath(listingId)}/bids`, { cache: "no-store" });
}

export function placeBid(listingId: string, amount: number): Promise<BidPlacedOut> {
  return apiRequest(`${listingPath(listingId)}/bids`, { method: "POST", ...jsonBody({ amount }) });
}

/** ADR 015: the page's one session check. A guest gets `{ user: null }`, never a 401. 056 Demo
 * B: its `X-Google-Sign-In` header says whether Google sign-in is configured; anything but
 * `enabled` or `disabled`, or no header at all, reads as `unknown`, and Google stays off. */
export async function getCurrentSession(): Promise<SessionCheck> {
  const { body, headers } = await apiExchange<CurrentSessionOut>(`${BASE}/sessions/current`, { cache: "no-store" });
  const google = headers.get("X-Google-Sign-In");
  return { user: body.user, googleSignIn: google === "enabled" || google === "disabled" ? google : "unknown" };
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

/** 056 Demo B: a single-use nonce for Google's button, bound to this browser and language. */
export function startGoogleSignIn(
  locale: UserOut["locale"],
  purpose: "sign_in" | "link",
): Promise<GoogleChallengeOut> {
  return apiRequest(`${BASE}/sessions/google/challenges`, { method: "POST", ...jsonBody({ locale, purpose }) });
}

export interface GoogleCredential {
  challenge_id: string;
  credential: string;
  locale: UserOut["locale"];
}

export function signInWithGoogle(body: GoogleCredential, signal?: AbortSignal): Promise<UserOut> {
  return apiRequest(`${BASE}/sessions/google`, { method: "POST", signal, ...jsonBody(body) });
}

export function linkGoogle(body: GoogleCredential, signal?: AbortSignal): Promise<UserOut> {
  return apiRequest(`${BASE}/users/me/identities/google`, { method: "POST", signal, ...jsonBody(body) });
}

/** 056 Demo B: the action a guest chose, kept on the server for ten minutes. */
export function keepReturnIntent(intent: ReturnIntentIn, signal?: AbortSignal): Promise<ReturnIntentCreatedOut> {
  return apiRequest(`${BASE}/sessions/return-intents`, { method: "POST", signal, ...jsonBody(intent) });
}

export function redeemReturnIntent(handle: string, signal?: AbortSignal): Promise<ReturnIntentOut> {
  return apiRequest(`${BASE}/sessions/return-intents/redeem`, { method: "POST", signal, ...jsonBody({ handle }) });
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
export function getSellerListing(listingId: string, signal?: AbortSignal): Promise<SellerListingDetailOut | ListingDetailOut> {
  return apiRequest(listingPath(listingId), { cache: "no-store", signal });
}

export function deleteListing(listingId: string): Promise<void> {
  return apiRequest(listingPath(listingId), { method: "DELETE" });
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

/** 056J2: runs the review of the failed gallery revision again. A second call for the same
 * outstanding review starts nothing new. */
export function retryGalleryReview(listingId: string, revision: string): Promise<GalleryReview> {
  return apiRequest(`${listingPath(listingId)}/photos/review-retry`, { method: "POST", ...jsonBody({ revision }) });
}

/** 056J2: the complete proposed order; the server refuses an obsolete revision or set. */
export function reorderGallery(listingId: string, order: GalleryOrderIn): Promise<GalleryReview> {
  return apiRequest(`${listingPath(listingId)}/photos/order`, { method: "PUT", ...jsonBody(order) });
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

export function recheckDocument(listingId: string, documentId: string): Promise<DocumentOut> {
  return apiRequest(`${listingPath(listingId)}/documents/${encodeURIComponent(documentId)}/recheck`, {
    method: "POST",
  });
}

/** 051c: the seller's answer to one private action, bound to the evaluation they saw. */
export function correctMileage(listingId: string, token: string, choice: MileageCorrection): Promise<void> {
  return apiRequest(`${listingPath(listingId)}/mileage-review`, {
    method: "PUT",
    ...jsonBody({ token, ...choice }),
  });
}

export function chooseBadgeAction(listingId: string, actionId: string, choice: BadgeActionChoiceIn): Promise<BadgeActionsOut> {
  return apiRequest(`${listingPath(listingId)}/badge-actions/${encodeURIComponent(actionId)}`, {
    method: "PUT",
    ...jsonBody(choice),
  });
}

/** The API's largest page. One is enough for a person's own listings and the My bids page;
 * the car page reads further pages of bids to find one listing (findMyBid). */
const LARGEST_PAGE = "page_size=100";

export function getMyListings(): Promise<SellerListingPage> {
  return apiRequest(`${BASE}/users/me/listings?${LARGEST_PAGE}`, { cache: "no-store" });
}

/** One page of my bids, most recently bid on first; the first page by default. */
export function getMyBids(page = 1): Promise<MyBidPage> {
  const pageParam = page === 1 ? "" : `page=${page}&`;
  return apiRequest(`${BASE}/users/me/bids?${pageParam}${LARGEST_PAGE}`, { cache: "no-store" });
}

const MY_NOTIFICATIONS = `${BASE}/users/me/notifications`;

export function getMyNotifications(page = 1, pageSize = 20): Promise<MyNotificationPage> {
  return apiRequest(`${MY_NOTIFICATIONS}?page=${page}&page_size=${pageSize}`, { cache: "no-store" });
}

export function markMyNotificationRead(id: string): Promise<UnreadCountOut> {
  return apiRequest(`${MY_NOTIFICATIONS}/${encodeURIComponent(id)}/read`, { method: "POST" });
}

export function markAllMyNotificationsRead(): Promise<UnreadCountOut> {
  return apiRequest(`${MY_NOTIFICATIONS}/read`, { method: "POST" });
}

// ---------- questions (Q-1, Q-4) ----------

/** Spec 063B: how long the bar waits for an answer. The listing gives the assistant 25 s; the
 * rest is for the round trips. Past it the outcome is unknown, never "sent". */
export const ASK_TIMEOUT_MS = 40_000;

/** The problem of a question whose reply never came back, or came back unreadable: it may have
 * been stored, so the bar checks the published list before the buyer asks again. */
export const ANSWER_UNCONFIRMED = { status: 0, code: "answer_unconfirmed", request_id: null } as const;

/** Spec 063B: how long the bar waits for the published list when it checks a reply that never
 * came. Past it the outcome stays unknown. */
export const RECONCILE_TIMEOUT_MS = 8_000;

/** Bound even a call that ignores its abort signal. Reads can report a network failure
 * instead of the default uncertain question outcome. */
export async function withDeadline<T>(
  timeoutMs: number,
  call: (signal: AbortSignal) => Promise<T>,
  timeoutProblem: Problem = ANSWER_UNCONFIRMED,
): Promise<T> {
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timedOut = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      controller.abort();
      reject(new ApiError(timeoutProblem));
    }, timeoutMs);
  });
  try {
    return await Promise.race([call(controller.signal), timedOut]);
  } finally {
    clearTimeout(timer);
  }
}

export function askQuestion(listingId: string, text: string): Promise<QuestionOut | AuctionAnswer> {
  return withDeadline(ASK_TIMEOUT_MS, (signal) =>
    apiRequest<QuestionOut | AuctionAnswer>(`${listingPath(listingId)}/questions`, {
      method: "POST",
      ...jsonBody({ text, accept_auction: true }),
      signal,
    }),
  );
}

/** The newest published questions of a listing (QA-9), with the server's clock when it answered
 * (its `Date` header, null when absent), within `RECONCILE_TIMEOUT_MS`. */
export async function listRecentQuestions(listingId: string): Promise<{ page: QuestionPage; serverNow: number | null }> {
  const { body, headers } = await withDeadline(RECONCILE_TIMEOUT_MS, (signal) =>
    apiExchange<QuestionPage>(`${listingPath(listingId)}/questions`, { cache: "no-store", signal }),
  );
  const serverNow = Date.parse(headers.get("Date") ?? "");
  return { page: body, serverNow: Number.isFinite(serverNow) ? serverNow : null };
}

export function replyToQuestion(questionId: string, text: string): Promise<QuestionOut> {
  return apiRequest(`${BASE}/questions/${encodeURIComponent(questionId)}/reply`, {
    method: "POST",
    ...jsonBody({ text }),
  });
}

/** Spec 034 PP-1: the seller publishes a partly answered question as it is, without a reply. */
export function publishAsIs(questionId: string): Promise<QuestionOut> {
  return apiRequest(`${BASE}/questions/${encodeURIComponent(questionId)}/accept`, { method: "POST" });
}

/** Spec 033 QM-6: the seller replaces the text of their published reply. */
export function editReply(questionId: string, text: string): Promise<QuestionOut> {
  return apiRequest(`${BASE}/questions/${encodeURIComponent(questionId)}/reply`, {
    method: "PATCH",
    ...jsonBody({ text }),
  });
}

/** Spec 033 QM-1: the listing's seller, or the asker, removes a question. */
export function removeQuestion(questionId: string): Promise<void> {
  return apiRequest(`${BASE}/questions/${encodeURIComponent(questionId)}`, { method: "DELETE" });
}

/** Spec 040b TR-2: the web gives up on a translation after 15 s and shows the error. */
const TRANSLATION_TIMEOUT_MS = 15_000;

/** Spec 040b TR-3: listing-service reads the text itself; only the part and target are sent. */
export function translateQuestion(questionId: string, part: TranslationPart, target: QuestionLanguage): Promise<TranslationOut> {
  return apiRequest(`${BASE}/questions/${encodeURIComponent(questionId)}/translation`, {
    method: "POST",
    ...jsonBody({ part, target }),
    signal: AbortSignal.timeout(TRANSLATION_TIMEOUT_MS),
  });
}

export function getAwaitingReplies(): Promise<AwaitingReplyList> {
  return apiRequest(`${BASE}/users/me/questions/awaiting-reply`, { cache: "no-store" });
}

// ---------- find me a car (FC-1) ----------

/** 065H: how long a colour reference waits for the shown cars' public colour evidence before it
 * is resolved from their cards alone. */
export const VISIBLE_FACTS_TIMEOUT_MS = 1_500;

/** 065H: the public facts of up to 32 shown cars, in one request. */
export function visibleFacts(listingIds: readonly string[]): Promise<VisibleFactsOut> {
  return withDeadline(VISIBLE_FACTS_TIMEOUT_MS, (signal) =>
    apiRequest<VisibleFactsOut>(`${BASE}/listings/visible-facts`, {
      method: "POST",
      ...jsonBody({ listing_ids: listingIds }),
      signal,
    }),
  );
}

export function findCars(text: string): Promise<FindOut> {
  return apiRequest(`${BASE}/listings/find`, { method: "POST", ...jsonBody({ text }) });
}

/** 056I: the words as a new-listing watch. The same parse and allowance as a search; nothing is
 * searched or sold, and the answer's `watch` says what would be watched or why it cannot be. */
export function findWatch(text: string): Promise<FindOut> {
  return apiRequest(`${BASE}/listings/find`, { method: "POST", ...jsonBody({ text, purpose: "watch" }) });
}

// ---------- sell in chat (spec 024) ----------

/** SL-4: one message of the sell chat. Nothing is written; the answer says what is still needed. */
export function sendSellTurn(turn: SellTurnIn): Promise<SellTurnOut> {
  return apiRequest(`${BASE}/sell/turns`, { method: "POST", ...jsonBody(turn) });
}

/** SL-9: the plate in a photo of the car or of its licence. The photo is not kept. */
export function readPlatePhoto(image: File): Promise<PlatePhotoOut> {
  const form = new FormData();
  form.append("image", image);
  return apiRequest(`${BASE}/sell/plate-photos`, { method: "POST", body: form });
}

/** SW-10: a draft's changed values, from the chat. */
export function updateListing(listingId: string, fields: ListingPatchIn): Promise<SellerListingOut> {
  return apiRequest(listingPath(listingId), { method: "PATCH", ...jsonBody(fields) });
}

// ---------- private seller drafts (PD-2 to PD-4, 065B) ----------

function draftPath(draftId: string): string {
  return `${BASE}/sell/drafts/${encodeURIComponent(draftId)}`;
}

/** PD-2: Sell this car. Resumes the seller's own draft or listing for the plate, or starts a
 * private draft. A retry with the same `operationId` returns what the first one found. */
export function startSellDraft(plate: string, operationId: string): Promise<SellDraftDestination> {
  return apiRequest(`${BASE}/sell/drafts`, { method: "POST", ...jsonBody({ plate, operation_id: operationId }) });
}

/** PD-4: the owner's draft, or the listing it became. */
export function getSellDraft(draftId: string): Promise<SellDraftDestination> {
  return apiRequest(draftPath(draftId), { cache: "no-store" });
}

/** PD-3: saves the fields sent as one revision; a stale `expected_revision` is refused. */
export function changeSellDraft(draftId: string, change: SellDraftPatchIn): Promise<SellDraftOut> {
  return apiRequest(draftPath(draftId), { method: "PATCH", ...jsonBody(change) });
}

/** PD-4: removes the owner's open draft for good. A retry with the same `operationId` answers
 * as the first one did; a stale `expectedRevision` is refused. */
export function deleteSellDraft(draftId: string, expectedRevision: number, operationId: string): Promise<void> {
  const query = new URLSearchParams({ expected_revision: String(expectedRevision), operation_id: operationId });
  return apiRequest(`${draftPath(draftId)}?${query}`, { method: "DELETE" });
}

/** Photo URLs in API answers are listing-service paths; the browser reaches them here. */
export function photoSource(apiPath: string): string {
  return apiPath.replace(/^\/api\/v1\//, `${BASE}/`);
}
