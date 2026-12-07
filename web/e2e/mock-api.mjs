// A stand-in for listing-service's public routes, so the browser tests need no backend
// (NF-34). It answers from test/fixtures.mjs and keeps sign-ups, sessions, bids, questions
// and the seller's listings in memory. Listings are kept in their seller's shape: the seller gets
// that view, anyone else the public one. POST /__reset restores the fixtures, with `extraLive`
// more live cars when asked; GET /__calls lists the PATCH /users/me calls.
import { createServer } from "node:http";
import {
  asCard,
  asPublicView,
  asSellerView,
  checkFailedListing,
  checkingListing,
  draftListing,
  endingSoonListing,
  findAnswer,
  GENERATED_TEXT,
  liveListingBids,
  LISTING_IDS,
  liveListingQuestions,
  mileageNudges,
  mockAnswer,
  myBid,
  plateLookup,
  question,
  sellerLiveListing,
  soldListing,
  USERS,
} from "../test/fixtures.mjs";

const PORT = Number(process.env.MOCK_API_PORT ?? 4010);
const PREFIX = "/api/v1";
const MINIMUM_INCREMENT = 500;
const PUBLIC_STATUSES = new Set(["live", "closed"]);
const LISTABLE_OUTCOMES = new Set(["ok", "ok_personal_import"]);
const MAX_PHOTOS = 8;
// A submitted listing answers `checking` to this many reads by its seller, then goes live.
const CHECKING_READS = 1;
const DAY_MS = 24 * 60 * 60 * 1000;
// A 1x1 grey PNG for every photo.
const PHOTO = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAAAAAA6fptVAAAACklEQVR4nGNoAAAAggCBd81ytgAAAABJRU5ErkJggg==",
  "base64",
);

let state;

/** `count` photos of a listing, the first one its cover. */
function photosOf(listingId, count) {
  return Array.from({ length: count }, (_, index) => {
    const id = `a0000000-0000-4000-8000-${String(index + 1).padStart(12, "0")}`;
    return { id, url: `${PREFIX}/listings/${listingId}/photos/${id}` };
  });
}

/** More live cars after the fixtures, each with one photo, ending later and later: enough
 * for the list to need more than one page (spec 020 HM-7). */
function extraLiveListings(now, count) {
  return Array.from({ length: count }, (_, index) => {
    const id = `0b5e7a10-0000-4000-8000-1${String(index).padStart(11, "0")}`;
    return {
      ...asSellerView(endingSoonListing(now)),
      id,
      title: { he: `רכב נוסף ${index + 1}`, en: `Extra car ${index + 1}` },
      ends_at: new Date(now + (index + 1) * DAY_MS).toISOString(),
      photos: photosOf(id, 1),
    };
  });
}

/** Restores the fixtures. `extraLive` adds that many live cars after them, `noLive` leaves the
 * live ones out, and `failRank` makes the rank list answer 500 (spec 020 HM-19). */
function reset({ extraLive = 0, noLive = false, failRank = false } = {}) {
  const now = Date.now();
  const live = { ...sellerLiveListing(now), photos: photosOf(LISTING_IDS.live, 5) };
  const sold = asSellerView(soldListing(now));
  const liveListings = noLive ? [] : [live, asSellerView(endingSoonListing(now)), ...extraLiveListings(now, extraLive)];
  state = {
    listings: [...liveListings, sold, draftListing(now), checkFailedListing(now), checkingListing(now)],
    failRank,
    bids: {
      [live.id]: liveListingBids(now),
      [sold.id]: [{ id: "b-sold", amount: 74000, created_at: new Date(now - 3 * 60 * 60 * 1000).toISOString(), bidder: { display_name: "Avi Buyer" } }],
    },
    // Every question of every listing, newest first, whatever its status.
    questions: liveListingQuestions(now),
    users: USERS.map((user) => ({ ...user })),
    languageCalls: [],
    checkingReads: {},
    idsGiven: 0,
  };
}

/** A fresh UUID-shaped id for something the tests create, with a recognisable prefix. */
function newId(prefix) {
  state.idsGiven += 1;
  return `${prefix}-0000-4000-8000-${String(state.idsGiven).padStart(12, "0")}`;
}

/** The fixtures' times move with the clock, so countdowns stay where the tests expect. */
function withServerTime(listing) {
  return { ...listing, server_time: new Date().toISOString() };
}

function send(response, status, body, headers = {}) {
  const isProblem = status >= 400;
  response.writeHead(status, {
    "Content-Type": isProblem ? "application/problem+json" : "application/json",
    ...headers,
  });
  response.end(body === undefined ? undefined : JSON.stringify(body));
}

function problem(response, status, code, extra = {}, headers = {}) {
  send(response, status, { type: "about:blank", title: code, status, detail: code, code, request_id: "mock-request", ...extra }, headers);
}

function sessionUser(request) {
  const match = /(?:^|;\s*)tb_session=([^;]+)/.exec(request.headers.cookie ?? "");
  return match ? state.users.find((user) => user.id === match[1]) : undefined;
}

function publicUser({ id, display_name, locale }) {
  return { id, display_name, locale, created_at: "2026-12-01T00:00:00Z" };
}

function signedIn(response, status, user) {
  send(response, status, publicUser(user), {
    "Set-Cookie": `tb_session=${user.id}; Path=/; HttpOnly; SameSite=Lax`,
  });
}

async function readBody(request) {
  const chunks = [];
  for await (const chunk of request) chunks.push(chunk);
  return Buffer.concat(chunks);
}

async function readJson(request) {
  const raw = (await readBody(request)).toString("utf-8");
  return raw ? JSON.parse(raw) : {};
}

/** The name and type of the one file in a multipart upload. */
async function readUpload(request) {
  const head = (await readBody(request)).toString("latin1");
  return {
    name: /filename="([^"]*)"/.exec(head)?.[1] ?? "file",
    type: /filename="[^"]*"\r\nContent-Type: ([^\r\n]+)/.exec(head)?.[1] ?? "application/octet-stream",
  };
}

/** The filters of `GET /listings` the fixtures can answer: make, price, gearbox and "no red". */
function matchesFilters(listing, params) {
  const make = params.get("make")?.toLowerCase();
  const maxPrice = params.get("max_price");
  const gearbox = params.get("gearbox");
  if (make && ![listing.car.make_en, listing.car.make_he].some((name) => name?.toLowerCase() === make)) return false;
  if (maxPrice && (listing.current_price ?? listing.starting_price) > Number(maxPrice)) return false;
  if (gearbox && listing.car.specs?.gearbox !== gearbox) return false;
  if (params.get("no_red") === "true" && listing.badges.some((badge) => badge.colour === "red")) return false;
  return true;
}

/** `GET /listings`: rank is the fixtures' order, `ending` the soonest end first. A list
 * carries each listing's cover only. */
function browse(url, response) {
  const params = url.searchParams;
  if (state.failRank && params.get("sort") === "rank") return problem(response, 500, "internal_error");
  const status = params.get("status") ?? "live";
  const page = Number(params.get("page") ?? 1);
  const pageSize = Number(params.get("page_size") ?? 20);
  const found = state.listings.filter((listing) => listing.status === status && matchesFilters(listing, params));
  if (params.get("sort") === "ending") found.sort((a, b) => Date.parse(a.ends_at) - Date.parse(b.ends_at));
  const items = found
    .slice((page - 1) * pageSize, page * pageSize)
    .map((listing) => asCard(asPublicView(withServerTime({ ...listing, photos: listing.photos.slice(0, 1) }))));
  send(response, 200, { items, page, page_size: pageSize, total: found.length });
}

async function placeBid(request, response, listing) {
  const user = sessionUser(request);
  if (!user) return problem(response, 401, "not_authenticated");
  if (user.id === listing.seller.id) return problem(response, 403, "own_listing");
  const { amount } = await readJson(request);
  if (amount < listing.minimum_bid) return problem(response, 409, "bid_too_low", { minimum_bid: listing.minimum_bid });
  const bid = { id: `bid-${Date.now()}`, amount, created_at: new Date().toISOString(), bidder: { display_name: user.display_name } };
  state.bids[listing.id] = [bid, ...(state.bids[listing.id] ?? [])];
  Object.assign(listing, {
    current_price: amount,
    minimum_bid: amount + MINIMUM_INCREMENT,
    bid_count: listing.bid_count + 1,
    reserve_met: listing.has_reserve ? true : undefined,
  });
  send(response, 201, { id: bid.id, listing_id: listing.id, amount, created_at: bid.created_at, current_price: amount, minimum_bid: listing.minimum_bid, bid_count: listing.bid_count });
}

async function signUp(request, response) {
  const body = await readJson(request);
  if (String(body.email).endsWith("@invalid.test")) {
    return problem(response, 422, "validation_error", {
      errors: [
        { field: "email", message: "value_error" },
        { field: "display_name", message: "string_too_short" },
      ],
    });
  }
  if (state.users.some((user) => user.email === body.email)) return problem(response, 409, "email_taken");
  const user = { id: `user-${state.users.length + 1}`, ...body };
  state.users.push(user);
  signedIn(response, 201, user);
}

// ---------- selling ----------

function lookUp(rawPlate, response) {
  const plate = rawPlate.replace(/[\s-]/g, "");
  if (!/^\d{7,8}$/.test(plate)) return problem(response, 422, "invalid_plate");
  send(response, 200, plateLookup(plate));
}

async function createListing(request, response, user) {
  const body = await readJson(request);
  const plate = String(body.plate).replace(/[\s-]/g, "");
  if (!/^\d{7,8}$/.test(plate)) return problem(response, 422, "invalid_plate");
  if (body.reserve_price !== null && body.reserve_price < body.starting_price) {
    return problem(response, 422, "reserve_below_start");
  }
  const lookup = plateLookup(plate);
  if (!LISTABLE_OUTCOMES.has(lookup.outcome)) return problem(response, 422, lookup.outcome);
  if (belowRegistry(lookup.car, body.mileage)) return mileageBelowRegistry(response, lookup.car);
  const listing = {
    ...draftListing(Date.now()),
    id: newId("0b5e7a10"),
    seller: { id: user.id, display_name: user.display_name },
    plate,
    car: lookup.car,
    needs_odometer_photo: Boolean(lookup.car?.needs_odometer_photo),
    mileage: body.mileage,
    title: bothLanguages(body.title),
    description: bothLanguages(body.description),
    starting_price: body.starting_price,
    minimum_bid: body.starting_price,
    has_reserve: body.reserve_price !== null,
    reserve_price: body.reserve_price,
    duration: body.duration,
    custom_ends_at: body.custom_ends_at,
    photos: [],
  };
  state.listings.push(listing);
  send(response, 201, withServerTime({ ...listing, documents: undefined, facts: undefined }));
}

/** LS-6: a language left out or empty is a copy of the other. */
function bothLanguages(text = {}) {
  const he = text.he || text.en || "";
  const en = text.en || text.he || "";
  return { he, en };
}

/** LS-8: the registry's last reading is the lowest mileage a listing can have. */
function belowRegistry(car, mileage) {
  return typeof car?.last_test_km === "number" && mileage < car.last_test_km;
}

function mileageBelowRegistry(response, car) {
  return problem(response, 422, "mileage_below_registry", {
    last_test_km: car.last_test_km,
    last_test_date: car.last_test_date,
  });
}

/** `POST /listings/text` (spec 021 LS-1), faked: a mileage of 999,999 is over the rate limit,
 * 999,998 is the model failing; any other answers the fixed text. */
async function writeListingText(request, response) {
  const { plate, mileage } = await readJson(request);
  const lookup = plateLookup(String(plate));
  if (!LISTABLE_OUTCOMES.has(lookup.outcome)) return problem(response, 422, lookup.outcome);
  if (belowRegistry(lookup.car, mileage)) return mileageBelowRegistry(response, lookup.car);
  if (mileage === 999_999) return problem(response, 429, "rate_limited", {}, { "Retry-After": "1500" });
  if (mileage === 999_998) return problem(response, 503, "text_unavailable");
  send(response, 200, GENERATED_TEXT);
}

/** Spec 022 MU-2: the History badge of a car the registry has no mileage for, checked with
 * no document, so nothing but the seller's word backs its mileage. */
function unverifiedMileageHistory(listing) {
  return {
    badge: "history",
    colour: "yellow",
    reasons: [{ rule_id: "history.mileage_unverified", params: { mileage: listing.mileage }, fact_ids: [] }],
    coverage: { present: 1, possible: 2, missing: ["claims_report"] },
    nudges: ["claims_report", "odometer_photo"],
  };
}

/** The worker's part, faked: after a few reads the check passes and the listing goes live
 * with the live Mazda's badges and nudges and a mileage the seller reported. A car with no
 * registry mileage and no document goes live too, with History yellow (spec 022 MU-1).
 * Only a listing submitted here moves; the fixture that is being checked stays `checking`. */
function advanceCheck(listing) {
  if (state.checkingReads[listing.id] === undefined) return;
  const reads = state.checkingReads[listing.id] + 1;
  state.checkingReads[listing.id] = reads;
  if (reads <= CHECKING_READS) return;
  const documents = listing.documents.map((document) => ({ ...document, check_status: "done" }));
  const evaluated = sellerLiveListing(Date.now());
  const unverified = listing.car?.last_test_km == null && documents.length === 0;
  const badges = unverified
    ? evaluated.badges.map((badge) => (badge.badge === "history" ? unverifiedMileageHistory(listing) : badge))
    : evaluated.badges;
  Object.assign(listing, {
    status: "live",
    ends_at: new Date(Date.now() + 7 * DAY_MS).toISOString(),
    badges,
    facts: evaluated.facts,
    mileage_label: "seller_reported",
    mileage_nudges: mileageNudges("seller_reported"),
    registry_data_date: "2026-12-01",
    documents,
  });
}

function submit(response, listing) {
  if (!["draft", "check_failed"].includes(listing.status)) return problem(response, 409, "invalid_transition");
  if (listing.photos.length === 0) return problem(response, 409, "photo_required");
  Object.assign(listing, {
    status: "checking",
    status_reason: null,
    documents: listing.documents.map((document) => ({ ...document, check_status: "pending" })),
  });
  state.checkingReads[listing.id] = 0;
  send(response, 202, withServerTime(listing));
}

async function addPhoto(request, response, listing) {
  const file = await readUpload(request);
  if (listing.photos.length >= MAX_PHOTOS) return problem(response, 409, "too_many_photos");
  if (!["image/jpeg", "image/png"].includes(file.type)) return problem(response, 415, "unsupported_file_type");
  const id = newId("a1000000");
  const photo = { id, url: `${PREFIX}/listings/${listing.id}/photos/${id}` };
  listing.photos.push(photo);
  send(response, 201, { ...photo, content_type: file.type, size_bytes: PHOTO.length, created_at: new Date().toISOString() });
}

async function addDocument(request, response, listing) {
  const file = await readUpload(request);
  const document = {
    id: newId("d1000000"),
    original_filename: file.name,
    status: "uploaded",
    document_type: null,
    issue_date: null,
    issue_date_found: null,
    unreadable_reason: null,
    facts: [],
    check_status: "pending",
  };
  listing.documents.push(document);
  send(response, 201, { id: document.id, original_filename: file.name, content_type: file.type, size_bytes: 1, page_count: null, status: "uploaded", created_at: new Date().toISOString() });
}

/** `/listings/{id}/photos/{photo}` and `/listings/{id}/documents/{document}`, DELETE. */
function removeFile(response, listing, kind, fileId) {
  const files = kind === "photos" ? listing.photos : listing.documents;
  const index = files.findIndex((file) => file.id === fileId);
  if (index === -1) return problem(response, 404, kind === "photos" ? "photo_not_found" : "document_not_found");
  files.splice(index, 1);
  response.writeHead(204);
  response.end();
}

function myListings(response, user) {
  const items = state.listings.filter((listing) => listing.seller.id === user.id).map((listing) => asCard(withServerTime(listing)));
  send(response, 200, { items, page: 1, page_size: 100, total: items.length });
}

function myBids(response, user) {
  const items = state.listings.flatMap((listing) => {
    const bids = state.bids[listing.id] ?? [];
    const mine = bids.filter((bid) => bid.bidder.display_name === user.display_name);
    if (mine.length === 0) return [];
    const isWinner = listing.status === "closed" ? listing.winner?.display_name === user.display_name : null;
    return [
      myBid(asPublicView(withServerTime(listing)), {
        isHighestBidder: bids[0].bidder.display_name === user.display_name,
        isWinner,
        amount: Math.max(...mine.map((bid) => bid.amount)),
      }),
    ];
  });
  send(response, 200, { items, page: 1, page_size: 100, total: items.length });
}

// ---------- questions ----------

const PUBLISHED_QUESTION_STATUSES = new Set(["answered", "not_provided", "answered_by_seller"]);

function listQuestions(response, listing) {
  const items = state.questions.filter(
    (candidate) => candidate.listing_id === listing.id && PUBLISHED_QUESTION_STATUSES.has(candidate.status),
  );
  send(response, 200, { items, page: 1, page_size: 100, total: items.length });
}

async function ask(request, response, listing, user) {
  if (!user) return problem(response, 401, "not_authenticated");
  if (user.id === listing.seller.id) return problem(response, 403, "own_listing");
  if (listing.status !== "live") return problem(response, 409, "listing_not_live");
  const text = String((await readJson(request)).text ?? "").trim();
  if (text.length < 3 || text.length > 500) {
    return problem(response, 422, "validation_error", { errors: [{ field: "text", message: "string_too_short" }] });
  }
  const answer = mockAnswer(text);
  const asked = {
    ...question({
      id: newId("9e100000"),
      text,
      language: /[֐-׿]/.test(text) ? "he" : "en",
      createdAt: new Date().toISOString(),
      status: answer.status,
      sentences: answer.sentences,
      suggested: answer.suggested,
    }),
    listing_id: listing.id,
    asker_display_name: user.display_name,
  };
  state.questions.unshift(asked);
  send(response, 201, asked);
}

async function reply(request, response, questionId, user) {
  if (!user) return problem(response, 401, "not_authenticated");
  const asked = state.questions.find((candidate) => candidate.id === questionId);
  if (!asked) return problem(response, 404, "question_not_found");
  const listing = state.listings.find((candidate) => candidate.id === asked.listing_id);
  if (listing.seller.id !== user.id) return problem(response, 403, "not_owner");
  if (asked.status !== "not_provided") return problem(response, 409, "question_not_awaiting_reply");
  const { text } = await readJson(request);
  Object.assign(asked, { status: "answered_by_seller", seller_reply: String(text).trim(), seller_replied_at: new Date().toISOString() });
  send(response, 200, asked);
}

/** The seller's `not_provided` questions on all their listings, oldest first. */
function awaitingReply(response, user) {
  const items = state.questions
    .filter((candidate) => candidate.status === "not_provided")
    .flatMap((candidate) => {
      const listing = state.listings.find((own) => own.id === candidate.listing_id && own.seller.id === user.id);
      return listing ? [{ ...candidate, listing_title: listing.title }] : [];
    })
    .reverse();
  send(response, 200, { items });
}

// ---------- find me a car ----------

const HEBREW_LETTER = /[֐-׿]/;

// The filters of "two filters": two chips to take off one at a time (spec 020 AC-15).
const TWO_FILTERS = { max_price: 100000, gearbox: "automatic" };

/** `POST /listings/find`, faked from the words: "nothing" finds no live car, "limit" is over
 * the rate limit, "down" is agent-service failing, "two filters" applies two filters only;
 * anything else finds the two live cars. */
async function find(request, response) {
  const text = String((await readJson(request)).text ?? "");
  const language = HEBREW_LETTER.test(text) ? "he" : "en";
  if (text.includes("limit")) return problem(response, 429, "rate_limited", {}, { "Retry-After": "1500" });
  if (text.includes("down")) return problem(response, 503, "find_unavailable");
  const answer = findAnswer(Date.now(), language);
  if (text.includes("nothing")) return send(response, 200, { ...answer, results: [] });
  if (text.includes("two filters")) return send(response, 200, { ...answer, filters: TWO_FILTERS });
  send(response, 200, answer);
}

async function listingRoute(request, response, apiPath) {
  const match = /^\/listings\/([^/]+)(?:\/(bids|questions|submit|photos|documents)(?:\/([^/]+))?)?$/.exec(apiPath);
  const listing = match && state.listings.find((candidate) => candidate.id === match[1]);
  const user = sessionUser(request);
  const isSeller = Boolean(listing && user?.id === listing.seller.id);
  if (!listing || (!isSeller && !PUBLIC_STATUSES.has(listing.status))) return problem(response, 404, "listing_not_found");
  const [, , part, fileId] = match;
  const method = request.method;

  if (part === "photos" && method === "GET") {
    response.writeHead(200, { "Content-Type": "image/png" });
    return response.end(PHOTO);
  }
  if (part === "bids" && method === "POST") return placeBid(request, response, listing);
  if (part === "bids") {
    const items = state.bids[listing.id] ?? [];
    return send(response, 200, { items, page: 1, page_size: 50, total: items.length });
  }
  if (part === "questions" && method === "POST") return ask(request, response, listing, user);
  if (part === "questions") return listQuestions(response, listing);
  if (part) {
    if (!user) return problem(response, 401, "not_authenticated");
    if (!isSeller) return problem(response, 403, "not_owner");
    if (part === "submit") return submit(response, listing);
    if (method === "DELETE") return removeFile(response, listing, part, fileId);
    return part === "photos" ? addPhoto(request, response, listing) : addDocument(request, response, listing);
  }
  if (isSeller && listing.status === "checking") advanceCheck(listing);
  return send(response, 200, withServerTime(isSeller ? listing : asPublicView(listing)));
}

async function route(request, response) {
  const url = new URL(request.url, `http://localhost:${PORT}`);
  const path = url.pathname;
  const method = request.method;

  if (path === "/__reset" && method === "POST") {
    reset(await readJson(request));
    return send(response, 204);
  }
  if (path === "/__calls") return send(response, 200, state.languageCalls);
  if (!path.startsWith(PREFIX)) return problem(response, 404, "not_found");
  const apiPath = path.slice(PREFIX.length);
  const user = sessionUser(request);

  if (apiPath === "/listings" && method === "GET") return browse(url, response);
  if (apiPath === "/listings/find" && method === "POST") return find(request, response);
  if (apiPath === "/listings/text" && method === "POST") {
    return user ? writeListingText(request, response) : problem(response, 401, "not_authenticated");
  }
  if (apiPath === "/listings" && method === "POST") {
    return user ? createListing(request, response, user) : problem(response, 401, "not_authenticated");
  }
  if (apiPath.startsWith("/registry/plates/")) return lookUp(decodeURIComponent(apiPath.split("/").pop()), response);
  if (apiPath === "/users" && method === "POST") return signUp(request, response);
  if (apiPath === "/sessions" && method === "POST") {
    const { email, password } = await readJson(request);
    const account = state.users.find((candidate) => candidate.email === email && candidate.password === password);
    return account ? signedIn(response, 200, account) : problem(response, 401, "invalid_credentials");
  }
  if (apiPath === "/sessions/current" && method === "DELETE") {
    response.writeHead(204, { "Set-Cookie": "tb_session=; Path=/; Max-Age=0" });
    return response.end();
  }
  const replyMatch = /^\/questions\/([^/]+)\/reply$/.exec(apiPath);
  if (replyMatch && method === "POST") return reply(request, response, replyMatch[1], user);
  if (apiPath.startsWith("/users/me")) {
    if (!user) return problem(response, 401, "not_authenticated");
    if (apiPath === "/users/me/listings") return myListings(response, user);
    if (apiPath === "/users/me/bids") return myBids(response, user);
    if (apiPath === "/users/me/questions/awaiting-reply") return awaitingReply(response, user);
    if (method === "PATCH") {
      const { locale } = await readJson(request);
      user.locale = locale;
      state.languageCalls.push({ user: user.id, locale });
    }
    return send(response, 200, { ...publicUser(user), email: user.email });
  }
  return listingRoute(request, response, apiPath);
}

reset();
createServer((request, response) => {
  route(request, response).catch((error) => {
    console.error(error);
    problem(response, 500, "internal_error");
  });
}).listen(PORT, () => console.log(`Mock listing API on http://127.0.0.1:${PORT}`));
