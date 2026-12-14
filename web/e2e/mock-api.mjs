// A stand-in for listing-service's public routes, so the browser tests need no backend
// (NF-34). It answers from test/fixtures.mjs and keeps sign-ups, sessions, bids, questions
// and the seller's listings in memory. Listings are kept in their seller's shape: the seller gets
// that view, anyone else the public one. POST /__reset restores the fixtures, with `extraLive`
// more live cars when asked; GET /__calls lists the PATCH /users/me calls; GET /__bid_calls
// lists the amount of every bid request, accepted or not; GET /__listing_reads lists each
// GET of a listing path with its query (spec 059 B3, no fan-out). POST /__evaluate stands in for a
// later 051 evaluation of a listing (spec 051e browser tests). POST /__notifications sets a
// user's notifications and arms failures of the list; GET /__notification_reads lists every
// mark-read request (spec 061 U6.4). 056 Demo B: GET /__auth lists the session checks, Google
// sign-ins and return intents seen since the last reset; POST /__expire_returns ages every kept
// return past its ten minutes; POST /__close_listing closes a live car as if its auction ended.
// A Google credential here is `mock-google:<nonce>:<email>`, as the fake Google script in
// e2e/google.ts makes it. The session check says in its `X-Google-Sign-In` header whether Google
// is on, as listing-service does; `googleHeader` on /__reset sends another value, or none, to
// test the page against it. The public live feed and its /__live/* controls are in
// mock-live-feed.mjs (056 Demo F, G and H); a reset with `liveFeed: { enabled: true }` turns it on.
// 056J2: `galleryReview` on /__reset turns on the gallery review with the pinned interface
// (owner `gallery_review`, POST photos/review-retry, PUT photos/order, gated submit). The
// review is faked from file names: "person", "receipt" and "screenshot" are not car photos,
// "bmw" another make, "q5" another model, "wrongplate" another plate, "dark" a poor image and
// "interior" a detail that needs an outside photo. Like the worker, a changed gallery waits
// until it has been still for a moment, so a multi-select settles into one review: `queued`,
// then `reviewing`, then decided on the owner's first read after it settled, as one model call
// for that revision. `galleryOutages` makes that many reviews unavailable. GET /__gallery
// counts model calls, retries and promotions per listing.
import { randomUUID } from "node:crypto";
import { createServer } from "node:http";
import {
  asCard,
  asPublicView,
  asSellerView,
  AUDI_FULL_COVERAGE,
  audiDisclosureBadges,
  carFinding,
  claimsPeriodAction,
  mileageConflictAction,
  retainedCollisionBadges,
  sellerDisclosure,
  serviceGapAction,
  checkFailedListing,
  checkingListing,
  draftListing,
  endingSoonListing,
  FACTS,
  findAnswer,
  GENERATED_TEXT,
  greenBadges,
  jobCardFacts,
  liveListingBids,
  LISTING_IDS,
  liveListingQuestions,
  mileageNudges,
  mockAnswer,
  myBid,
  plateLookup,
  PLATES,
  question,
  sellerLiveListing,
  soldListing,
  USERS,
} from "../test/fixtures.mjs";
import { MockLiveFeed } from "./mock-live-feed.mjs";

const PORT = Number(process.env.MOCK_API_PORT ?? 4010);
const PREFIX = "/api/v1";
const MINIMUM_INCREMENT = 500;
const MAXIMUM_BID = 5_000_000;
const PUBLIC_STATUSES = new Set(["live", "closed"]);
const LISTABLE_OUTCOMES = new Set(["ok", "ok_personal_import"]);
const MAX_PHOTOS = 8;
// A submitted listing answers `checking` to this many reads by its seller, then goes live.
const CHECKING_READS = 1;
const DAY_MS = 24 * 60 * 60 * 1000;
// The live car's price when a test asks for long auction figures (spec 046 RV-3).
const LONG_AUCTION_PRICE = 123456789;
// The accounts behind the fixtures' bids: the buyer placed the top live bid and won the sold
// car; the earlier live bid belongs to someone with no account in the fixtures.
const FIXTURE_BUYER_ID = USERS[1].id;
const FIXTURE_OTHER_BIDDER_ID = "fixture-bidder-without-account";
// A 1x1 grey PNG for every photo.
const PHOTO = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAAAAAA6fptVAAAACklEQVR4nGNoAAAAggCBd81ytgAAAABJRU5ErkJggg==",
  "base64",
);

let state;
const liveFeed = new MockLiveFeed({
  findListing: (id) => state.listings.find((listing) => listing.id === id),
  addLiveListing: addPublishedListing,
  highestBidder: (id) => state.bids[id]?.[0]?.bidder,
});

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

/** A new live car with one photo for `POST /__live/publish`, ending in two days. */
function addPublishedListing({ title, car, starting_price: startingPrice } = {}) {
  const now = Date.now();
  const id = randomUUID();
  const base = asSellerView(endingSoonListing(now));
  const listing = {
    ...base,
    id,
    title: title ?? { he: "רכב שעלה עכשיו", en: "Just published car" },
    car: { ...base.car, ...car },
    starting_price: startingPrice ?? base.starting_price,
    minimum_bid: startingPrice ?? base.minimum_bid,
    ends_at: new Date(now + 2 * DAY_MS).toISOString(),
    photos: photosOf(id, 1),
  };
  state.listings.push(listing);
  return listing;
}

/** Restores the fixtures. `extraLive` adds that many live cars after them, `noLive` leaves the
 * live ones out, and `failRank` makes the rank list answer 500 (spec 020 HM-19).
 * `listingLimit` is spec 024's L-18: the fixtures' seller already has 3 cars checking or live,
 * so the limit holds only when a test asks for it, and the older selling tests can still create
 * and submit. */
function reset({
  extraLive = 0, featuredPhotos = 5, featuredMazda = false, endingSoonHasUncoveredClaims = false,
  sellerComplete = false, endingSoonHasEmptyOwnershipWindow = false,
  audiListing = false, automaticAudiTitle = false, hybridListing = false, noLive = false, failRank = false, listingLimit = Infinity,
  disclosure = null, longAuctionFigures = false, google = false, sessionDown = false, googleHeader,
  galleryReview = false, galleryOutages = 0,
} = {}) {
  const now = Date.now();
  const live = { ...sellerLiveListing(now), photos: photosOf(LISTING_IDS.live, featuredPhotos) };
  const liveBids = liveListingBids(now);
  if (longAuctionFigures) {
    // One snapshot of the car for every read: its top bid, price and next minimum agree, so
    // browse, detail and search show the same figures at the same bid count.
    liveBids[0] = { ...liveBids[0], amount: LONG_AUCTION_PRICE };
    live.current_price = LONG_AUCTION_PRICE;
    live.minimum_bid = LONG_AUCTION_PRICE + MINIMUM_INCREMENT;
    live.ends_at = new Date(now + 30 * DAY_MS).toISOString();
  }
  if (featuredMazda) live.badges = greenBadges().map((badge) => ({ ...badge, nudges: [] }));
  else if (sellerComplete) live.badges = live.badges.map((badge) => badge.badge === "seller" ? { ...greenBadges()[0], nudges: [] } : badge);
  if (audiListing) {
    live.car = {
      ...live.car,
      make_en: "Audi", make_he: "אאודי גרמניה", commercial_name: "AUDI Q3",
      model_he: "F3-TEST", model_code: "FIXTURE-F3", trim: "S LINE", year: 2024,
    };
    live.title = { en: "Audi Q3, inspected in May", he: "אאודי Q3, נבדקה במאי" };
    live.description = { en: "Serviced in May.", he: "טופלה במאי." };
  }
  if (audiListing && automaticAudiTitle) {
    // 059E: the same car created after 059E, so its stored title is the automatic one.
    live.title = { en: "Audi Q3 2024", he: "Audi Q3 2024" };
    live.title_source = { he: "automatic", en: "automatic" };
  }
  if (hybridListing) {
    live.car = {
      ...live.car,
      specs: { ...live.car.specs, drive_technology: "hybrid" },
    };
    live.facts = [
      ...live.facts,
      {
        id: FACTS.registryDrive,
        source: "registry",
        name: "drive_technology",
        value: "hybrid",
        as_of: live.registry_data_date,
      },
    ];
  }
  if (disclosure) Object.assign(live, disclosureState(disclosure));
  const sold = asSellerView(soldListing(now));
  const endingSoon = endingSoonListing(now);
  if (endingSoonHasEmptyOwnershipWindow) endingSoon.badges = greenBadges({});
  else if (!endingSoonHasUncoveredClaims) endingSoon.badges = greenBadges();
  const liveListings = noLive ? [] : [live, asSellerView(endingSoon), ...extraLiveListings(now, extraLive)];
  state = {
    listings: [...liveListings, sold, draftListing(now), checkFailedListing(now), checkingListing(now)],
    failRank,
    listingLimit,
    bids: {
      [live.id]: liveBids,
      [sold.id]: [{ id: "b-sold", amount: 74000, created_at: new Date(now - 3 * 60 * 60 * 1000).toISOString(), bidder: { display_name: "Avi Buyer" } }],
    },
    // Which account placed each bid, by bid id. Public reads carry only the display name, which
    // two accounts may share, so My bids decides mine, leading and won from this alone.
    bidderIds: new Map([
      [liveBids[0].id, FIXTURE_BUYER_ID],
      [liveBids[1].id, FIXTURE_OTHER_BIDDER_ID],
      ["b-sold", FIXTURE_BUYER_ID],
    ]),
    // Every question of every listing, newest first, whatever its status.
    questions: liveListingQuestions(now),
    users: USERS.map((user) => ({ ...user })),
    languageCalls: [],
    listingReads: [],
    bidCalls: [],
    checkingReads: {},
    documentReads: new Map(),
    idsGiven: 0,
    revisions: 1,
    acceptedChoices: [],
    // Each user's notifications, newest first, as POST /__notifications sets them.
    notifications: {},
    notificationFailures: { remaining: 0, pageSize: null },
    notificationReads: [],
    google,
    // The session check's `X-Google-Sign-In` value as sent: `enabled` or `disabled` from
    // `google` unless a test asks for another value, or for none with null.
    googleHeader: googleHeader === undefined ? (google ? "enabled" : "disabled") : googleHeader,
    sessionDown,
    challenges: new Map(),
    returns: new Map(),
    auth: { sessionChecks: 0, googleSignIns: 0, returnsKept: 0, returnsRedeemed: 0 },
    galleryReview,
    galleryOutages,
    // Listing id -> its proposed gallery under review; never part of a listing payload.
    galleries: new Map(),
    galleryStats: {},
  };
}

/** Spec 051: the live car's badges and private actions under a named disclosure case. `audi`
 * is 051 AC-2 with its one request; `actions` adds a service gap and a mileage conflict;
 * `retained` is a complete seller with a collision verified under an earlier owner. */
function disclosureState(name) {
  const badges = name === "retained" ? retainedCollisionBadges() : audiDisclosureBadges();
  const actions = {
    audi: [claimsPeriodAction()],
    actions: [claimsPeriodAction(), serviceGapAction(), mileageConflictAction()],
    current: [mileageConflictAction()],
    undated: [mileageConflictAction()],
    retained: [],
  }[name];
  return {
    badges: badges.map((badge) => ({ ...badge, nudges: [] })),
    badge_actions: actions,
    ...(["current", "undated"].includes(name) && {
      mileage: 23000,
      mileage_review: {
        token: "a".repeat(64), photo_km: 24250, status: name,
        capture_date: name === "current" ? "2026-12-11" : null, can_check_original: false,
      },
    }),
    evaluation_revision: 1,
  };
}

function nextRevision(listing) {
  state.revisions += 1;
  listing.evaluation_revision = state.revisions;
}

function replaceBadge(listing, badge) {
  listing.badges = listing.badges.map((current) => (current.badge === badge.badge ? { ...badge, nudges: [] } : current));
}

/** What a seller's accepted choice does to the evaluation (051c). Recording a gap's reason
 * changes no badge; only a confirmed missed service or an acknowledged conflict is public. */
function applyChoice(listing, action, choice) {
  const original = [claimsPeriodAction(), serviceGapAction(), mileageConflictAction()].find(({ id }) => id === action.id);
  if (choice === "dismiss") Object.assign(action, { dismissed: true, allowed_choices: ["reopen"] });
  else if (choice === "reopen") Object.assign(action, { dismissed: false, allowed_choices: original.allowed_choices, response: null });
  else {
    action.response = choice;
    action.allowed_choices = ["missed_service", "acknowledge_conflict"].includes(choice)
      ? []
      : [...original.allowed_choices.filter((value) => value !== "dismiss"), "reopen"];
  }
  const seller = listing.badges.find(({ badge }) => badge === "seller");
  if (choice === "missed_service") {
    replaceBadge(listing, carFinding({
      colour: "yellow",
      headline: "missed_service",
      reasons: [{ rule_id: "car.service_overdue", level: "colour", params: { from: action.missing[0].start.date, to: action.missing[0].end.date }, fact_ids: [], source_categories: ["seller_statement"] }],
    }));
  }
  if (choice === "acknowledge_conflict") {
    replaceBadge(listing, sellerDisclosure({ groups: seller.completed_groups, conflict: true, coverage: seller.history_coverage }));
  }
}

/** `PUT /listings/{id}/badge-actions/{action}` (051c): bound to the evaluation the seller saw.
 * An identical replay of an accepted choice returns the current state; any other stale choice
 * answers 409. */
async function chooseBadgeAction(request, response, listing, actionId) {
  const { evaluation_revision: revision, choice, confirmed } = await readJson(request);
  if (!Number.isInteger(revision) || revision < 0) return problem(response, 422, "validation_error");
  const current = () => send(response, 200, { evaluation_revision: listing.evaluation_revision, badge_actions: listing.badge_actions });
  const action = listing.badge_actions?.find(({ id }) => id === actionId);
  if (!action) return problem(response, 404, "badge_action_not_found");
  if (listing.status === "closed") return problem(response, 409, "listing_closed");
  const last = state.acceptedChoices.findLast((accepted) => accepted.listingId === listing.id && accepted.actionId === actionId);
  if (last?.choice === choice && last?.revision === revision) return current();
  if (revision !== listing.evaluation_revision) return problem(response, 409, "stale_badge_action");
  const offered = [claimsPeriodAction(), serviceGapAction(), mileageConflictAction()].find(({ id }) => id === actionId);
  if (!offered.allowed_choices.includes(choice) && !(choice === "reopen" && offered.allowed_choices.includes("dismiss"))) {
    return problem(response, 422, "unsupported_choice");
  }
  if (["missed_service", "acknowledge_conflict"].includes(choice) && confirmed !== true) {
    return problem(response, 422, "confirmation_required");
  }
  if (!action.allowed_choices.includes(choice)) return problem(response, 409, "invalid_badge_action");
  applyChoice(listing, action, choice);
  state.acceptedChoices.push({ listingId: listing.id, actionId, choice, revision });
  nextRevision(listing);
  return current();
}

/** `POST /__evaluate`: a later evaluation of a listing. `claims_covered` is the Audi's missing
 * period confirmed by a recheck (Seller 2 to 3, still green; Car grey to green); `newer` only
 * advances the revision, as a check finishing in another tab would. */
function evaluateAgain({ listingId, change }) {
  const listing = state.listings.find(({ id }) => id === listingId);
  if (change === "claims_covered") {
    replaceBadge(listing, sellerDisclosure({ groups: ["basics", "service", "claims"], coverage: AUDI_FULL_COVERAGE }));
    replaceBadge(listing, carFinding({
      colour: "green",
      headline: "clear_period",
      coverage: AUDI_FULL_COVERAGE,
      reasons: [{ rule_id: "car.clean", level: "colour", params: AUDI_FULL_COVERAGE.requested, fact_ids: [] }],
    }));
    listing.badge_actions = listing.badge_actions.filter(({ kind }) => kind !== "missing_evidence");
  }
  nextRevision(listing);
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

function cookieValue(request, name) {
  return new RegExp(`(?:^|;\\s*)${name}=([^;]+)`).exec(request.headers.cookie ?? "")?.[1];
}

/** 056 Demo B: the browser a challenge or a return belongs to, issuing its cookie if needed. */
function handoffKey(request, headers) {
  const known = cookieValue(request, "tb_handoff");
  if (known) return known;
  const fresh = randomUUID();
  headers["Set-Cookie"] = `tb_handoff=${fresh}; Path=/; HttpOnly; SameSite=Lax; Max-Age=600`;
  return fresh;
}

function currentSession(request, response, user) {
  if (state.sessionDown) return problem(response, 503, "service_unavailable");
  state.auth.sessionChecks += 1;
  const headers = { "Cache-Control": "private, no-store" };
  if (state.googleHeader !== null) headers["X-Google-Sign-In"] = state.googleHeader;
  if (!user && !cookieValue(request, "tb_guest")) {
    headers["Set-Cookie"] = `tb_guest=guest-${randomUUID()}; Path=/; HttpOnly; SameSite=Lax`;
  }
  return send(response, 200, { user: user ? publicUser(user) : null }, headers);
}

async function startGoogle(request, response, user) {
  if (!state.google) return problem(response, 503, "provider_unavailable");
  const { locale, purpose = "sign_in" } = await readJson(request);
  if (purpose === "link" && !user) return problem(response, 401, "not_authenticated");
  const headers = {};
  const browser = handoffKey(request, headers);
  const challenge = { challenge_id: randomUUID(), nonce: randomUUID(), client_id: "mock-client", expires_at: new Date(Date.now() + 600_000).toISOString() };
  state.challenges.set(challenge.challenge_id, { ...challenge, browser, locale, purpose, userId: user?.id });
  return send(response, 201, challenge, headers);
}

/** The Google account behind a credential, or null when its challenge does not match. */
async function googleAccount(request, purpose, user) {
  const { challenge_id, credential, locale } = await readJson(request);
  const challenge = state.challenges.get(challenge_id);
  state.challenges.delete(challenge_id);
  const [prefix, nonce, email] = String(credential).split(":");
  const valid =
    challenge && prefix === "mock-google" && nonce === challenge.nonce && challenge.locale === locale &&
    challenge.purpose === purpose && challenge.browser === cookieValue(request, "tb_handoff") &&
    challenge.userId === user?.id;
  return valid ? { email, subject: `google-${email}`, locale } : null;
}

async function signInWithGoogle(request, response) {
  const account = await googleAccount(request, "sign_in", undefined);
  if (!account) return problem(response, 401, "google_sign_in_failed");
  state.auth.googleSignIns += 1;
  let user = state.users.find((candidate) => candidate.googleSubject === account.subject);
  if (!user) {
    if (state.users.some((candidate) => candidate.email === account.email)) return problem(response, 409, "account_link_required");
    user = { id: `user-${state.users.length + 1}`, email: account.email, display_name: "Noa Google", locale: account.locale, googleSubject: account.subject };
    state.users.push(user);
  }
  return signedIn(response, 200, user);
}

async function linkGoogle(request, response, user) {
  if (!user) return problem(response, 401, "not_authenticated");
  const account = await googleAccount(request, "link", user);
  if (!account) return problem(response, 401, "google_sign_in_failed");
  user.googleSubject = account.subject;
  return send(response, 200, publicUser(user));
}

async function keepReturn(request, response, user) {
  if (user) return problem(response, 409, "already_signed_in");
  const intent = await readJson(request);
  const headers = {};
  const browser = handoffKey(request, headers);
  for (const [handle, kept] of state.returns) if (kept.browser === browser) state.returns.delete(handle);
  const handle = randomUUID();
  const expiresAt = Date.now() + 600_000;
  state.returns.set(handle, { browser, intent, expiresAt });
  state.auth.returnsKept += 1;
  return send(response, 201, { handle, expires_at: new Date(expiresAt).toISOString() }, headers);
}

async function redeemReturn(request, response, user) {
  if (!user) return problem(response, 401, "not_authenticated");
  const { handle } = await readJson(request);
  const kept = state.returns.get(handle);
  state.returns.delete(handle);
  if (!kept || kept.browser !== cookieValue(request, "tb_handoff") || kept.expiresAt <= Date.now()) {
    return problem(response, 410, "return_expired");
  }
  state.auth.returnsRedeemed += 1;
  const { intent } = kept;
  return send(response, 200, {
    listing_id: null, amount: null, text: null, ...intent,
    destination: intent.action === "sell" ? "/" : `/listings/${intent.listing_id}`,
  });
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
    type: /filename="[^"]*"\r\nContent-Type: ([^\r\n]+)/i.exec(head)?.[1] ?? "application/octet-stream",
  };
}

/** The make, price, gearbox and badge filters of `GET /listings`. */
function matchesFilters(listing, params) {
  const make = params.get("make")?.toLowerCase();
  const maxPrice = params.get("max_price");
  const gearbox = params.get("gearbox");
  if (make && ![listing.car.make_en, listing.car.make_he].some((name) => name?.toLowerCase() === make)) return false;
  if (maxPrice && (listing.current_price ?? listing.starting_price) > Number(maxPrice)) return false;
  if (gearbox && listing.car.specs?.gearbox !== gearbox) return false;
  if (params.get("no_red") === "true" && listing.badges.some((badge) => badge.colour === "red")) return false;
  return params.getAll("green").every((name) => listing.badges.some((badge) => badge.badge === name && badge.colour === "green"));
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
  state.bidCalls.push({ listing_id: listing.id, amount });
  if (amount > MAXIMUM_BID) return problem(response, 422, "bid_too_high", { maximum_bid: MAXIMUM_BID });
  if (amount < listing.minimum_bid) return problem(response, 409, "bid_too_low", { minimum_bid: listing.minimum_bid });
  const bid = { id: randomUUID(), amount, created_at: new Date().toISOString(), bidder: { display_name: user.display_name } };
  state.bids[listing.id] = [bid, ...(state.bids[listing.id] ?? [])];
  state.bidderIds.set(bid.id, user.id);
  Object.assign(listing, {
    current_price: amount,
    minimum_bid: amount + MINIMUM_INCREMENT,
    bid_count: listing.bid_count + 1,
    reserve_met: listing.has_reserve ? true : undefined,
  });
  liveFeed.bidAccepted(listing, bid);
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
  if (atListingLimit(user)) return problem(response, 409, "listing_limit_reached");
  if (openListingsOf(user).some((own) => own.plate === plate)) return problem(response, 409, "car_already_yours");
  const legacyTitle = Object.values(body.title ?? {}).some((text) => String(text).trim() !== "");
  if (legacyTitle && body.title_overrides) return problem(response, 422, "validation_error");
  const invalid = titleOverrideErrors(body.title_overrides ?? {});
  if (invalid.length > 0) return problem(response, 422, "validation_error", { errors: invalid });
  const listing = {
    ...draftListing(Date.now()),
    id: newId("0b5e7a10"),
    seller: { id: user.id, display_name: user.display_name },
    plate,
    car: lookup.car,
    needs_odometer_photo: Boolean(lookup.car?.needs_odometer_photo),
    mileage: body.mileage,
    ...newListingTitle(lookup.car, body),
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

/** 059E AT-1, AT-2, mirrored from listing-service for the mock: make, model without a repeated
 * make or year, and year; a neutral phrase when neither make nor model is known. */
function automaticTitle(car, language) {
  const clean = (value) => String(value ?? "").trim().replace(/\s+/g, " ");
  const make = clean(car?.make_en);
  const year = Number.isInteger(car?.year) ? String(car.year) : "";
  const makeWords = make.toLowerCase().split(" ").filter(Boolean);
  const words = clean(car?.commercial_name).split(" ").filter(Boolean);
  const model = [];
  for (let index = 0; index < words.length; index += 1) {
    const run = words.slice(index, index + makeWords.length).map((word) => word.toLowerCase());
    if (makeWords.length > 0 && run.join(" ") === makeWords.join(" ")) index += makeWords.length - 1;
    else if (words[index] !== year) model.push(words[index]);
  }
  const title = [make, model.join(" "), year].filter(Boolean).join(" ");
  if ((make || model.length > 0) && title.length >= 5) return title;
  const personalImport = car?.status === "personal_import";
  if (language === "he") return personalImport ? "רכב ביבוא אישי" : "מודעת רכב";
  return personalImport ? "Imported vehicle" : "Vehicle listing";
}

const TITLE_LANGUAGES = ["he", "en"];

function normalizedTitle(text) {
  return String(text).trim().replace(/\s+/g, " ");
}

/** 059E AT-4: each override within 5 to 120 code points, as listing-service (Python) counts them. */
function titleOverrideErrors(overrides) {
  return TITLE_LANGUAGES.filter((language) => typeof overrides[language] === "string").flatMap((language) => {
    const length = [...normalizedTitle(overrides[language])].length;
    if (length >= 5 && length <= 120) return [];
    return [{ field: `title_overrides.${language}`, message: length < 5 ? "string_too_short" : "string_too_long" }];
  });
}

/** 059E AT-3: one language's title from its override, or its automatic title. */
function applyTitleOverride(listing, language, override) {
  const manual = typeof override === "string";
  listing.title[language] = manual ? normalizedTitle(override) : automaticTitle(listing.car, language);
  listing.title_source[language] = manual ? "manual" : "automatic";
}

/** 059E AT-4: an older client's own title stays legacy; otherwise automatic or overridden. */
function newListingTitle(car, body) {
  const title_automatic = { he: automaticTitle(car, "he"), en: automaticTitle(car, "en") };
  if (Object.values(body.title ?? {}).some((text) => String(text).trim() !== "")) {
    return { title: bothLanguages(body.title), title_source: { he: "legacy", en: "legacy" }, title_automatic };
  }
  const listing = { car, title: { ...title_automatic }, title_source: { he: "automatic", en: "automatic" } };
  for (const language of TITLE_LANGUAGES) applyTitleOverride(listing, language, body.title_overrides?.[language]);
  return { title: listing.title, title_source: listing.title_source, title_automatic };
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

/** Spec 022 MU-2: the Seller badge of a car the registry has no mileage for, checked with
 * no document, so nothing but the seller's word backs its mileage. */
function unverifiedMileageBadge(listing) {
  return {
    badge: "seller",
    colour: "yellow",
    reasons: [{ rule_id: "seller.mileage_unverified", level: "colour", params: { mileage: listing.mileage }, fact_ids: [] }],
    coverage: { present: 0, possible: 4, missing: ["vehicle_licence", "claims_report", "mileage", "service_records"] },
    nudges: ["claims_report", "odometer_photo"],
  };
}

/** The worker's part, faked: after a few reads the check passes and the listing goes live
 * with the live Mazda's badges and nudges and a mileage the seller reported. A car with no
 * registry mileage and no document goes live too, with Seller yellow (spec 022 MU-1).
 * Only a listing submitted here moves; the fixture that is being checked stays `checking`. */
function advanceCheck(listing) {
  if (state.checkingReads[listing.id] === undefined) return;
  const reads = state.checkingReads[listing.id] + 1;
  state.checkingReads[listing.id] = reads;
  if (reads <= CHECKING_READS) return;
  const documents = listing.documents.map((document) => document.status === "uploaded"
    ? readLiveDocument(document)
    : document);
  const evaluated = sellerLiveListing(Date.now());
  const unverified = listing.car?.last_test_km == null && documents.length === 0;
  const badges = unverified
    ? evaluated.badges.map((badge) => (badge.badge === "seller" ? unverifiedMileageBadge(listing) : badge))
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

// ---------- 056J2 gallery review ----------

// 056J2: the worker starts a review within 2 s of the last completed file.
const REVIEW_START_MS = 500;
const REVIEW_SETTLE_MS = 1500;

const REJECTED_NAMES = [
  [/person|receipt/, "non_vehicle_content"],
  [/screenshot/, "screenshot_or_document"],
  [/bmw/, "make_conflict"],
  [/q5/, "model_conflict"],
  [/wrongplate/, "plate_conflict"],
];

function galleryStatsOf(listingId) {
  state.galleryStats[listingId] ??= { model_calls: 0, retries: 0, duplicate_retries: 0, promotions: 0 };
  return state.galleryStats[listingId];
}

/** The gallery under review. A draft's existing photos start accepted; a public listing's
 * published photos start as legacy, with no proposal until the seller changes them. */
function galleryOf(listing) {
  let gallery = state.galleries.get(listing.id);
  if (!gallery) {
    const legacy = PUBLIC_STATUSES.has(listing.status);
    const proposal = legacy ? null : listing.photos.map((photo) => ({ ...photo, name: "front.png" }));
    gallery = { evidence: 1, orderRevision: 0, proposal, job: null, decisions: legacy ? {} : decide(proposal) };
    state.galleries.set(listing.id, gallery);
  }
  return gallery;
}

/** The fake J1 decision for each photo of one evidence set, from its file name. */
function decide(entries) {
  const decisions = {};
  let reference = null;
  for (const { id, name } of entries) {
    const lower = name.toLowerCase();
    const rejected = REJECTED_NAMES.find(([pattern]) => pattern.test(lower));
    if (rejected) decisions[id] = { status: "rejected", role: "none", reasons: [rejected[1]], action: "replace" };
    else if (lower.includes("dark")) decisions[id] = { status: "unclear", role: "none", reasons: ["poor_image"], action: "retake" };
    else if (!lower.includes("interior")) {
      decisions[id] = { status: "accepted", role: reference ? "exterior" : "reference", reasons: [], action: "none" };
      reference ??= id;
    }
  }
  for (const { id, name } of entries) {
    if (decisions[id] || !name.toLowerCase().includes("interior")) continue;
    decisions[id] = reference
      ? { status: "accepted", role: "detail", reasons: [], action: "none" }
      : { status: "needs_reference", role: "none", reasons: ["reference_required"], action: "add_reference" };
  }
  return decisions;
}

function galleryRevision(listing, gallery) {
  return `${listing.id.slice(-4)}:gallery-${gallery.evidence}`;
}

const UNAVAILABLE = { status: "unavailable", role: "none", reasons: [], action: "retry" };

function reviewItem(gallery, photo) {
  const { id, url } = photo;
  const job = gallery.job;
  if (job?.unavailable) return { id, url, ...UNAVAILABLE };
  if (job) {
    const status = Date.now() - job.changedAt < REVIEW_START_MS ? "queued" : "reviewing";
    return { id, url, status, role: "none", reasons: [], action: "none" };
  }
  // Like listing-service, a photo with no decision for this set is unavailable.
  return { id, url, ...(gallery.decisions[id] ?? UNAVAILABLE) };
}

function canBeCover(item) {
  return item.status === "accepted" && (item.role === "reference" || item.role === "exterior");
}

/** The owner's `gallery_review`, exactly as the pinned 056J2 interface names it. */
function galleryReview(listing) {
  const gallery = galleryOf(listing);
  const items = (gallery.proposal ?? []).map((photo) => reviewItem(gallery, photo));
  const ready = items.length > 0 && items.every((item) => item.status === "accepted") &&
    items.some((item) => item.role === "reference") && canBeCover(items[0]);
  return {
    revision: galleryRevision(listing, gallery),
    order_revision: gallery.orderRevision,
    ready,
    legacy: gallery.proposal === null,
    items,
  };
}

/** A photo was added or removed: a new evidence set, whose review starts again, and a new
 * order version. A reorder alone advances only the order version. */
function changeEvidence(listing, gallery) {
  gallery.evidence += 1;
  gallery.orderRevision += 1;
  gallery.decisions = {};
  gallery.job = gallery.proposal.length > 0 ? { changedAt: Date.now(), unavailable: false } : null;
  if (!PUBLIC_STATUSES.has(listing.status)) listing.photos = gallery.proposal.map(({ id, url }) => ({ id, url }));
}

/** A live listing publishes only a complete approved set, in the proposed order. */
function promoteIfReady(listing) {
  if (listing.status !== "live") return;
  const review = galleryReview(listing);
  const published = listing.photos.map(({ id }) => id).join();
  if (!review.ready || review.items.map(({ id }) => id).join() === published) return;
  listing.photos = review.items.map(({ id, url }) => ({ id, url }));
  galleryStatsOf(listing.id).promotions += 1;
}

/** The worker's part, faked: one model call per settled evidence revision, decided on the
 * owner's first read after the gallery has been still for REVIEW_SETTLE_MS. */
function advanceGallery(listing) {
  const gallery = state.galleries.get(listing.id);
  const job = gallery?.job;
  if (!job || job.unavailable || Date.now() - job.changedAt < REVIEW_SETTLE_MS) return;
  galleryStatsOf(listing.id).model_calls += 1;
  if (state.galleryOutages > 0) {
    state.galleryOutages -= 1;
    job.unavailable = true;
    return;
  }
  gallery.decisions = decide(gallery.proposal);
  gallery.job = null;
  promoteIfReady(listing);
}

/** A closed auction keeps its published photos and order and drops what was still under
 * review, staged previews included. Nothing is reviewed again. */
function discardProposal(listing) {
  const gallery = state.galleries.get(listing.id);
  if (!gallery?.proposal) return;
  const proposed = gallery.proposal.map(({ id }) => id).join();
  gallery.proposal = listing.photos.map((photo) => ({ ...photo, name: "published.png" }));
  gallery.job = null;
  if (proposed !== listing.photos.map(({ id }) => id).join()) {
    gallery.evidence += 1;
    gallery.decisions = {};
  }
}

/** The proposal a write changes: a live listing's first change starts from its published set. */
function editableProposal(listing) {
  const gallery = galleryOf(listing);
  gallery.proposal ??= listing.photos.map((photo) => ({ ...photo, name: "published.png" }));
  return gallery;
}

function photoWritable(listing) {
  return EDITABLE_STATUSES.has(listing.status) || (state.galleryReview && listing.status === "live");
}

async function retryReview(request, response, listing) {
  const { revision } = await readJson(request);
  if (!photoWritable(listing)) return problem(response, 409, "listing_not_editable");
  const gallery = galleryOf(listing);
  if (revision !== galleryRevision(listing, gallery)) return problem(response, 409, "gallery_changed");
  const stats = galleryStatsOf(listing.id);
  if (gallery.job?.unavailable) {
    gallery.job = { changedAt: Date.now(), unavailable: false };
    stats.retries += 1;
  } else {
    stats.duplicate_retries += 1;
  }
  send(response, 200, galleryReview(listing));
}

/** Why a photo cannot be the cover, by its review status, as listing-service answers. */
const COVER_REFUSALS = {
  queued: "photo_review_pending",
  reviewing: "photo_review_pending",
  unavailable: "photo_review_unavailable",
  needs_reference: "photo_reference_required",
};

async function reorderPhotos(request, response, listing) {
  const { revision, order_revision: orderRevision, photo_ids: photoIds } = await readJson(request);
  if (!photoWritable(listing)) return problem(response, 409, "listing_not_editable");
  const gallery = galleryOf(listing);
  if (revision !== galleryRevision(listing, gallery) || orderRevision !== gallery.orderRevision || !gallery.proposal) {
    return problem(response, 409, "gallery_changed");
  }
  const current = gallery.proposal.map(({ id }) => id);
  const sameSet = Array.isArray(photoIds) && new Set(photoIds).size === photoIds.length &&
    photoIds.length === current.length && photoIds.every((id) => current.includes(id));
  if (!sameSet) return problem(response, 422, "validation_error");
  const first = reviewItem(gallery, gallery.proposal.find(({ id }) => id === photoIds[0]));
  if (!canBeCover(first)) return problem(response, 409, COVER_REFUSALS[first.status] ?? "photo_replacement_required", { photo_ids: [first.id] });
  gallery.proposal = photoIds.map((id) => gallery.proposal.find((photo) => photo.id === id));
  gallery.orderRevision += 1;
  if (!PUBLIC_STATUSES.has(listing.status)) listing.photos = gallery.proposal.map(({ id, url }) => ({ id, url }));
  promoteIfReady(listing);
  send(response, 200, galleryReview(listing));
}

/** The 056J2 submit gate, in listing-service's order: pending, unavailable, a photo to
 * replace, then a missing reference, then the cover. The refusal names the photos. */
function galleryRefusal(listing) {
  const { items } = galleryReview(listing);
  const ids = (statuses) => items.filter((item) => statuses.includes(item.status)).map((item) => item.id);
  if (ids(["queued", "reviewing"]).length) return ["photo_review_pending", ids(["queued", "reviewing"])];
  if (ids(["unavailable"]).length) return ["photo_review_unavailable", ids(["unavailable"])];
  if (ids(["rejected", "unclear"]).length) return ["photo_replacement_required", ids(["rejected", "unclear"])];
  const needs = ids(["needs_reference"]);
  if (needs.length || !items.some((item) => item.role === "reference")) {
    return ["photo_reference_required", needs.length ? needs : items.map((item) => item.id)];
  }
  if (!canBeCover(items[0])) return ["photo_replacement_required", [items[0].id]];
  return null;
}

function submit(response, listing, user) {
  if (!EDITABLE_STATUSES.has(listing.status)) return problem(response, 409, "invalid_transition");
  if (listing.photos.length === 0) return problem(response, 409, "photo_required");
  const refusal = state.galleryReview ? galleryRefusal(listing) : null;
  if (refusal) return problem(response, 409, refusal[0], { photo_ids: refusal[1] });
  if (atListingLimit(user)) return problem(response, 409, "listing_limit_reached");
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
  if (state.galleryReview && !photoWritable(listing)) return problem(response, 409, "listing_not_editable");
  const gallery = state.galleryReview ? editableProposal(listing) : null;
  if ((gallery?.proposal ?? listing.photos).length >= MAX_PHOTOS) return problem(response, 409, "too_many_photos");
  if (!["image/jpeg", "image/png"].includes(file.type)) return problem(response, 415, "unsupported_file_type");
  const id = newId("a1000000");
  const photo = { id, url: `${PREFIX}/listings/${listing.id}/photos/${id}` };
  const stored = { ...photo, content_type: file.type, size_bytes: PHOTO.length, created_at: new Date().toISOString() };
  if (!gallery) {
    listing.photos.push(photo);
    return send(response, 201, stored);
  }
  gallery.proposal.push({ ...photo, name: file.name });
  changeEvidence(listing, gallery);
  send(response, 201, { ...stored, gallery_review: galleryReview(listing) });
}

async function addDocument(request, response, listing) {
  if (!EDITABLE_STATUSES.has(listing.status) && listing.status !== "live") {
    return problem(response, 409, "listing_not_editable");
  }
  const file = await readUpload(request);
  if (file.name === "too-many-pages.pdf") return problem(response, 422, "too_many_pages", { max_pages: 20 });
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
    check_attempt: listing.status === "live" ? 1 : 0,
    check_failure: null,
    prior_result: false,
  };
  listing.documents.push(document);
  if (listing.status === "live") state.documentReads.set(document.id, 0);
  send(response, 201, { ...document, content_type: file.type, size_bytes: 1, page_count: null, created_at: new Date().toISOString() });
}

function readLiveDocument(document) {
  const licence = sellerLiveListing(Date.now()).documents[0];
  const jobCard = document.original_filename === "job-card.pdf";
  return {
    ...document,
    status: "read",
    document_type: jobCard ? "garage_invoice" : "vehicle_licence",
    issue_date: licence.issue_date,
    issue_date_found: licence.issue_date_found,
    unreadable_reason: null,
    facts: jobCard ? jobCardFacts(document.id) : licence.facts.map((fact, index) => ({ ...fact, id: `${document.id}-${index}` })),
    check_status: "done",
    prior_result: false,
    check_failure: null,
  };
}

function advanceLiveDocuments(listing) {
  for (const document of listing.documents) {
    const reads = state.documentReads.get(document.id);
    if (reads === undefined) continue;
    if (reads === 0) state.documentReads.set(document.id, 1);
    else if (reads === 1) {
      document.check_status = "reading";
      state.documentReads.set(document.id, 2);
    } else {
      Object.assign(document, readLiveDocument(document));
      // A 051 listing changes only through a new evaluation (POST /__evaluate in the tests).
      if (listing.evaluation_revision === undefined) {
        listing.badges = listing.badges.map((badge) => badge.badge === "seller" ? {
          ...badge, colour: "yellow",
          reasons: [{ rule_id: "seller.photo_colour_mismatch", level: "colour", params: {}, fact_ids: [] }],
        } : badge);
      }
      state.documentReads.delete(document.id);
    }
  }
}

function recheckDocument(response, listing, id) {
  const document = listing.documents.find((candidate) => candidate.id === id);
  if (!document) return problem(response, 404, "document_not_found");
  if (listing.status !== "live") return problem(response, 409, "document_recheck_requires_live");
  if (!state.documentReads.has(id)) {
    document.check_attempt = (document.check_attempt ?? 0) + 1;
    document.check_status = "pending";
    document.check_failure = null;
    document.prior_result = document.status === "read";
    state.documentReads.set(id, 0);
  }
  return send(response, 202, document);
}

/** `/listings/{id}/photos/{photo}` and `/listings/{id}/documents/{document}`, DELETE. */
function removeFile(response, listing, kind, fileId) {
  if (kind === "photos" && state.galleryReview) return removeProposedPhoto(response, listing, fileId);
  const files = kind === "photos" ? listing.photos : listing.documents;
  const index = files.findIndex((file) => file.id === fileId);
  if (index === -1) return problem(response, 404, kind === "photos" ? "photo_not_found" : "document_not_found");
  files.splice(index, 1);
  if (kind === "documents") state.documentReads.delete(fileId);
  response.writeHead(204);
  response.end();
}

/** 056J2: a photo leaves the proposal. A still-public photo of a live listing stays public
 * until an approved set replaces it. */
function removeProposedPhoto(response, listing, photoId) {
  if (!photoWritable(listing)) return problem(response, 409, "listing_not_editable");
  const proposed = galleryOf(listing).proposal ?? listing.photos;
  const index = proposed.findIndex((photo) => photo.id === photoId);
  if (index === -1) return problem(response, 404, "photo_not_found");
  // A refusal leaves both sets as they were, with no proposal started.
  if (listing.status === "live" && proposed.length <= 1) return problem(response, 409, "photo_required");
  const gallery = editableProposal(listing);
  gallery.proposal.splice(index, 1);
  changeEvidence(listing, gallery);
  response.writeHead(204);
  response.end();
}

/** `/listings/{id}`, DELETE: the listing and its bids go for good. */
function deleteListing(response, listing) {
  state.listings = state.listings.filter((candidate) => candidate.id !== listing.id);
  delete state.bids[listing.id];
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
    const placedByUser = (bid) => state.bidderIds.get(bid.id) === user.id;
    const mine = bids.filter(placedByUser);
    if (mine.length === 0) return [];
    const leads = placedByUser(bids[0]);
    // A sold auction goes to its highest bid, as the live feed's close names the winner.
    const isWinner = listing.status === "closed" ? listing.outcome === "sold" && leads : null;
    return [
      myBid(asPublicView(withServerTime(listing)), {
        isHighestBidder: leads,
        isWinner,
        amount: Math.max(...mine.map((bid) => bid.amount)),
      }),
    ];
  });
  send(response, 200, { items, page: 1, page_size: 100, total: items.length });
}

// ---------- the listing rules and the sell chat (spec 024) ----------

const EDITABLE_STATUSES = new Set(["draft", "check_failed"]);
const OPEN_STATUSES = new Set(["draft", "checking", "check_failed", "live"]);
const COUNTED_STATUSES = new Set(["checking", "live"]);
// SL-5.4: which of several open listings of one car the chat is about.
const STATUS_ORDER = ["live", "checking", "check_failed", "draft"];
const REQUIRED_SELL_FIELDS = ["plate", "mileage", "starting_price", "duration"];
const NUMBER_FIELDS = ["mileage", "starting_price", "reserve_price"];
const PATCHABLE_FIELDS = [...NUMBER_FIELDS, "duration"];
const DURATION_WORDS = [
  [/\bhour\b|שעה/, "1h"],
  [/\bday\b|יום/, "24h"],
  [/\bweek\b|שבוע/, "7d"],
  [/\bmonth\b|חודש/, "30d"],
];

function openListingsOf(user) {
  return state.listings.filter((listing) => listing.seller.id === user.id && OPEN_STATUSES.has(listing.status));
}

/** L-18: at most `listingLimit` cars checking or live per seller. */
function atListingLimit(user) {
  return state.listings.filter((listing) => listing.seller.id === user.id && COUNTED_STATUSES.has(listing.status)).length >= state.listingLimit;
}

/** SL-5.4: the seller's own open listing of a plate, live first and a draft last. */
function ownListingOf(user, plate) {
  const own = openListingsOf(user).filter((listing) => listing.plate === plate);
  return own.sort((a, b) => STATUS_ORDER.indexOf(a.status) - STATUS_ORDER.indexOf(b.status))[0] ?? null;
}

/** The model's part of a turn (SA-2), faked from the words: 7 or 8 digits are a plate, "<n> km"
 * the mileage, "start <n>" the starting price, "reserve <n>" the reserve, "a week" and the like
 * a length, and a bare number answers the first field asked that takes one. "my <word>" names
 * the seller's own open listing whose English title has that word. */
function fakeSellFields(text, asked, myCars) {
  const said = {};
  const lower = text.toLowerCase();
  const plate = text
    .match(/\d[\d-]{5,9}\d/g)
    ?.map((digits) => digits.replace(/-/g, ""))
    .find((digits) => /^\d{7,8}$/.test(digits));
  if (plate) said.plate = plate;
  const kilometres = /(\d+)\s*(?:km|ק"מ|ק״מ)/.exec(lower);
  if (kilometres) said.mileage = Number(kilometres[1]);
  const start = /(?:start|פתיחה)\D{0,5}(\d+)/.exec(lower);
  if (start) said.starting_price = Number(start[1]);
  const reserve = /(?:reserve|מינימום)\D{0,5}(\d+)/.exec(lower);
  if (reserve) said.reserve_price = Number(reserve[1]);
  const duration = DURATION_WORDS.find(([words]) => words.test(lower))?.[1];
  if (duration) said.duration = duration;
  const bare = /^\s*(\d+)\s*$/.exec(text);
  const answers = asked.find((field) => NUMBER_FIELDS.includes(field) && said[field] === undefined);
  if (bare && !said.plate && answers) said[answers] = Number(bare[1]);
  const named = /\bmy (\w+)/.exec(lower)?.[1];
  const myCar = named && myCars.find((listing) => listing.title.en.toLowerCase().split(/\W+/).includes(named));
  if (myCar) said.my_car = myCar.id;
  return said;
}

/** SL-5.5: a draft's own values, with what was typed in the chat on top; a custom length is
 * left out. The plate is the listing's. */
function draftOfListing(listing, typed) {
  const values = Object.fromEntries(NUMBER_FIELDS.filter((field) => listing[field] != null).map((field) => [field, listing[field]]));
  if (listing.duration !== "custom") values.duration = listing.duration;
  return { ...values, ...typed, plate: listing.plate };
}

function changesListing(listing, draft) {
  return PATCHABLE_FIELDS.some((field) => draft[field] !== undefined && draft[field] !== listing[field]);
}

/** SL-5.7, SL-5.8: the registry's card for a car the seller has no listing of, with the problems
 * of its plate and of the values. A value that fails is taken out of the draft. A plate that
 * cannot be listed, or is live under another seller, gets no card (spec 055 PF-2). */
function checkNewCar(user, draft, problems) {
  if (!draft.plate) return null;
  const lookup = plateLookup(draft.plate);
  if (!LISTABLE_OUTCOMES.has(lookup.outcome)) {
    problems.push({ field: "plate", code: lookup.outcome });
    return null;
  }
  const takenByOther = state.listings.some(
    (listing) => listing.plate === draft.plate && listing.seller.id !== user.id && COUNTED_STATUSES.has(listing.status),
  );
  if (takenByOther) {
    problems.push({ field: "plate", code: "plate_already_listed" });
    return null;
  }
  if (atListingLimit(user)) problems.push({ field: null, code: "listing_limit_reached" });
  if (draft.mileage !== undefined && belowRegistry(lookup.car, draft.mileage)) {
    problems.push({ field: "mileage", code: "mileage_below_registry" });
    delete draft.mileage;
  }
  return lookup.car;
}

/** Spec 055 PF-2 to PF-4: without a valid plate the answer asks for the plate alone, and says
 * why when it dropped a value the seller gave. */
function plateOnlyAnswer(draft, unsupportedDuration, problems) {
  const dropped = unsupportedDuration || Object.keys(draft).some((field) => field !== "plate");
  if (dropped && !problems.some(({ field }) => field === "plate")) {
    problems.push({ field: "plate", code: "plate_required_first" });
  }
  return { draft: {}, car: null, listing: null, missing: ["plate"], problems, ready: false };
}

/** `POST /sell/turns` (SL-4, SL-5), with the model faked: "limit" is over the rate limit and
 * "down" is agent-service failing. Nothing is written. */
async function sellTurn(request, response, user) {
  const { text = "", draft: sent = {}, asked = [], listing_id: listingId } = await readJson(request);
  if (text.includes("limit")) return problem(response, 429, "rate_limited", {}, { "Retry-After": "1500" });
  if (text.includes("down")) return problem(response, 503, "sell_unavailable", {}, { "Retry-After": "30" });
  const myCars = openListingsOf(user);
  // Spec 055 PF-7: until a new car has a plate, the plate is all the chat asks for.
  const askedNow = !listingId && !sent.plate ? ["plate"] : asked;
  const { my_car: myCar, ...said } = text.trim() ? fakeSellFields(text, askedNow, myCars) : {};
  let named = null;
  if (listingId) {
    named = state.listings.find((listing) => listing.id === listingId);
    if (!named || !OPEN_STATUSES.has(named.status)) return problem(response, 404, "listing_not_found");
    if (named.seller.id !== user.id) return problem(response, 403, "not_owner");
  }
  const draft = { ...sent, ...said };
  draft.plate = said.plate ?? myCars.find((listing) => listing.id === myCar)?.plate ?? named?.plate ?? draft.plate;
  if (!draft.plate) delete draft.plate;
  const own = draft.plate ? ownListingOf(user, draft.plate) : null;
  const problems = [];
  const unsupportedDuration = text === "run it for 5 days" || text === "להפעיל ל-5 ימים";
  let answerDraft = draft;
  let car = null;
  if (own && EDITABLE_STATUSES.has(own.status)) {
    answerDraft = draftOfListing(own, draft);
  } else if (own) {
    answerDraft = {};
  } else {
    car = checkNewCar(user, draft, problems);
    if (!car) return send(response, 200, plateOnlyAnswer(draft, unsupportedDuration, problems));
  }
  if (unsupportedDuration) problems.push({ field: "duration", code: "duration_not_offered" });
  const { starting_price: start, reserve_price: reserve } = answerDraft;
  if (start !== undefined && reserve !== undefined && reserve < start) {
    problems.push({ field: "reserve_price", code: "reserve_below_start" });
    delete answerDraft.reserve_price;
  }
  const missing = own && !EDITABLE_STATUSES.has(own.status) ? [] : REQUIRED_SELL_FIELDS.filter((field) => answerDraft[field] === undefined);
  const editableChange = own ? EDITABLE_STATUSES.has(own.status) && changesListing(own, answerDraft) : true;
  send(response, 200, {
    draft: answerDraft,
    car,
    model_stats: car ? plateLookup(draft.plate).model_stats : null,
    listing: own && asCard(withServerTime(own)),
    missing,
    problems,
    ready: missing.length === 0 && problems.length === 0 && editableChange,
  });
}

/** `POST /sell/plate-photos` (SL-9), with the model faked: a file whose name has "blank" in it
 * shows no plate; any other shows the plate of the registry's Mazda. */
async function readPlatePhoto(request, response) {
  const head = (await readBody(request)).toString("latin1");
  const type = /name="image"; filename="[^"]*"\r\nContent-Type: ([^\r\n]+)/i.exec(head)?.[1];
  if (!type) return problem(response, 422, "validation_error");
  if (!["image/jpeg", "image/png"].includes(type)) return problem(response, 415, "unsupported_image");
  send(response, 200, { plate: /filename="[^"]*blank/.test(head) ? null : PLATES.ok });
}

/** `PATCH /listings/{id}`: a draft's mileage, prices, length and, 059E, its title overrides. */
async function updateListing(request, response, listing) {
  if (!EDITABLE_STATUSES.has(listing.status)) return problem(response, 409, "listing_not_editable");
  const body = await readJson(request);
  const overrides = body.title_overrides ?? {};
  const invalid = titleOverrideErrors(overrides);
  if (invalid.length > 0) return problem(response, 422, "validation_error", { errors: invalid });
  for (const field of PATCHABLE_FIELDS) if (body[field] !== undefined) listing[field] = body[field];
  if (Object.keys(overrides).length > 0) {
    listing.title_source ??= { he: "legacy", en: "legacy" };
    for (const language of TITLE_LANGUAGES) {
      if (language in overrides) applyTitleOverride(listing, language, overrides[language]);
    }
  }
  listing.has_reserve = listing.reserve_price != null;
  send(response, 200, asCard(withServerTime(listing)));
}

// ---------- questions ----------

const AWAITING_REPLY_STATUSES = new Set(["partly_answered", "not_provided"]);
const PUBLISHED_QUESTION_STATUSES = new Set([
  "answered",
  ...AWAITING_REPLY_STATUSES,
  "answered_by_seller",
  "accepted_by_seller",
]);

/** 059D BA-4: the listing-service sends the document that would answer only on the seller's
 * own routes, so the public list and the asker's answer carry null. */
function publicQuestion(stored) {
  return { ...stored, suggested_document_type: null };
}

function listQuestions(response, listing) {
  const items = state.questions
    .filter((candidate) => candidate.listing_id === listing.id && PUBLISHED_QUESTION_STATUSES.has(candidate.status))
    .map(publicQuestion);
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
      note: answer.note,
    }),
    listing_id: listing.id,
    asker_id: user.id,
    asker_display_name: user.display_name,
  };
  state.questions.unshift(asked);
  send(response, 201, publicQuestion(asked));
}

async function reply(request, response, questionId, user) {
  if (!user) return problem(response, 401, "not_authenticated");
  const asked = state.questions.find((candidate) => candidate.id === questionId);
  if (!asked) return problem(response, 404, "question_not_found");
  const listing = state.listings.find((candidate) => candidate.id === asked.listing_id);
  if (listing.seller.id !== user.id) return problem(response, 403, "not_owner");
  if (!AWAITING_REPLY_STATUSES.has(asked.status)) return problem(response, 409, "question_not_awaiting_reply");
  const { text } = await readJson(request);
  Object.assign(asked, { status: "answered_by_seller", seller_reply: String(text).trim(), seller_replied_at: new Date().toISOString() });
  send(response, 200, asked);
}

/** Spec 034 PP-1, PP-2: the listing's seller publishes a partly answered question as it is. */
function publishAsIs(response, questionId, user) {
  if (!user) return problem(response, 401, "not_authenticated");
  const asked = state.questions.find((candidate) => candidate.id === questionId);
  if (!asked) return problem(response, 404, "question_not_found");
  const listing = state.listings.find((candidate) => candidate.id === asked.listing_id);
  if (listing.seller.id !== user.id) return problem(response, 403, "not_owner");
  if (asked.status !== "partly_answered") return problem(response, 409, "question_not_partly_answered");
  asked.status = "accepted_by_seller";
  send(response, 200, asked);
}

/** Spec 033 QM-1, QM-5: the listing's seller or the asker removes a listed question of a
 * live listing; the mock forgets it. */
function removeQuestion(response, questionId, user) {
  if (!user) return problem(response, 401, "not_authenticated");
  const asked = state.questions.find((candidate) => candidate.id === questionId);
  if (!asked || !PUBLISHED_QUESTION_STATUSES.has(asked.status)) return problem(response, 404, "question_not_found");
  const listing = state.listings.find((candidate) => candidate.id === asked.listing_id);
  if (user.id !== listing.seller.id && user.id !== asked.asker_id) return problem(response, 403, "not_owner");
  if (listing.status !== "live") return problem(response, 409, "listing_closed");
  state.questions = state.questions.filter((candidate) => candidate !== asked);
  response.writeHead(204);
  response.end();
}

/** Spec 033 QM-6, QM-7: the seller replaces their published reply's text. */
async function editReply(request, response, questionId, user) {
  if (!user) return problem(response, 401, "not_authenticated");
  const asked = state.questions.find((candidate) => candidate.id === questionId);
  if (!asked) return problem(response, 404, "question_not_found");
  const listing = state.listings.find((candidate) => candidate.id === asked.listing_id);
  if (listing.seller.id !== user.id) return problem(response, 403, "not_owner");
  if (listing.status !== "live") return problem(response, 409, "listing_closed");
  if (asked.status !== "answered_by_seller") return problem(response, 409, "question_not_answered_by_seller");
  const { text } = await readJson(request);
  Object.assign(asked, { seller_reply: String(text).trim(), seller_reply_edited_at: new Date().toISOString() });
  send(response, 200, asked);
}

/** The seller's questions waiting for a reply on all their listings, oldest first. */
function awaitingReply(response, user) {
  const items = state.questions
    .filter((candidate) => AWAITING_REPLY_STATUSES.has(candidate.status))
    .flatMap((candidate) => {
      const listing = state.listings.find((own) => own.id === candidate.listing_id && own.seller.id === user.id);
      return listing ? [{ ...candidate, listing_title: listing.title }] : [];
    })
    .reverse();
  send(response, 200, { items });
}

// ---------- find me a car ----------

// Spec 049 §7: the conversation's refinements, one line per message, a later line winning.
const REFINEMENTS = [
  [/sports|ספורט/i, (filters) => filters],
  [/80/, (filters) => ({ ...filters, max_price: 80000 })],
  [/automatic only|רק אוטומט/i, (filters) => ({ ...filters, gearbox: "automatic" })],
  [/manual too|גם ידנית/i, (filters) => ({ ...filters, gearbox: undefined })],
];

/** The filters of a refined search, or null when its words hold no refinement. */
function refinedFilters(text) {
  const lines = text.split("\n").filter((line) => REFINEMENTS.some(([words]) => words.test(line)));
  if (lines.length === 0) return null;
  let filters = {};
  for (const line of lines) {
    for (const [words, apply] of REFINEMENTS) if (words.test(line)) filters = apply(filters);
  }
  return filters;
}

const HEBREW_LETTER = /[֐-׿]/;

// The filters of "two filters": two chips to take off one at a time (spec 020 AC-15).
const TWO_FILTERS = { max_price: 100000, gearbox: "automatic" };

// Spec 058: words that find every live car, the first five in `results` and the rest in `more`.
const EVERY_MATCH = /every match|כל ההתאמות/i;
const MAX_RESULTS = 5;

/** Every live car as a find result, in the fixtures' order, with its title as the why line. */
function everyMatch(answer) {
  const found = state.listings
    .filter((listing) => listing.status === "live")
    .map((listing) => ({
      listing: asCard(asPublicView(withServerTime({ ...listing, photos: listing.photos.slice(0, 1) }))),
      why: listing.title[answer.language],
    }));
  return { ...answer, results: found.slice(0, MAX_RESULTS), more: found.slice(MAX_RESULTS) };
}

// Spec 024 SA-1: words about selling one's own car, or a plate number alone.
const SELL_WORDS = /\bsell\b|\bmy car\b|למכור|מוכר/i;
const PLATE_ALONE = /^\s*\d[\d\s-]{5,9}\d\s*$/;

/** A find answer's cars with their auction figures as they stand now. The canned answer
 * decides which cars match; each card then shows the same price, minimum, bid count and end
 * as browse and the car page, as one search over the live inventory would. */
function withCurrentFigures(answer) {
  const results = answer.results.map((result) => {
    const current = state.listings.find((listing) => listing.id === result.listing.id);
    if (!current) return result;
    const { current_price, minimum_bid, bid_count, ends_at } = current;
    return { ...result, listing: { ...result.listing, current_price, minimum_bid, bid_count, ends_at } };
  });
  return { ...answer, results };
}

/** `POST /listings/find`, faked from the words: "nothing" finds no live car, "limit" is over
 * the rate limit, "down" is agent-service failing, "two filters" applies two filters only;
 * the refinements of spec 049 apply theirs, a later line winning;
 * selling words or a plate alone are the `sell` intent, with no filters and no cars (SL-3);
 * "every match" finds every live car, five in `results` and the rest in `more` (spec 058);
 * anything else finds the two live cars. */
async function find(request, response) {
  const text = String((await readJson(request)).text ?? "");
  const language = HEBREW_LETTER.test(text) ? "he" : "en";
  if (text.includes("limit")) return problem(response, 429, "rate_limited", {}, { "Retry-After": "1500" });
  if (text.includes("down")) return problem(response, 503, "find_unavailable");
  const answer = findAnswer(Date.now(), language);
  const reply = (found) => send(response, 200, withCurrentFigures(found));
  if (SELL_WORDS.test(text) || PLATE_ALONE.test(text)) {
    return reply({ ...answer, intent: "sell", filters: {}, results: [] });
  }
  if (text.includes("nothing")) return reply({ ...answer, results: [] });
  if (EVERY_MATCH.test(text)) return reply(everyMatch(answer));
  const refined = refinedFilters(text);
  if (refined) {
    const results = answer.results.filter(({ listing }) => !refined.max_price || (listing.current_price ?? listing.starting_price) <= refined.max_price);
    const he = language === "he";
    const sports = he ? "רכב ספורט" : "sports car";
    const criteria = /sports|ספורט/i.test(text) ? [{ key: "category", label: sports }] : [];
    const found = { ...answer, filters: refined, results, criteria };
    if (text.endsWith("80?")) {
      return reply({
        ...found, filters: {}, results: [],
        clarification: {
          question: he ? "מה הכוונה ב־80?" : "What does 80 mean?",
          choices: [{ label: he ? "תקציב" : "Budget", text: he ? "רכב ספורט עד 80 אלף" : "sports car up to 80k" }],
        },
      });
    }
    if (/up to 80k|ספורט עד 80 אלף/.test(text)) {
      return reply({
        ...found, results: [],
        notices: [he ? "אין מידע על הטווח" : "Range is unknown"],
        alternatives: [{ label: he ? "ללא הגבלת מחיר" : "Remove price cap", text: sports }],
      });
    }
    return reply(found);
  }
  if (text.includes("two filters")) return reply({ ...answer, filters: TWO_FILTERS });
  if (text.includes("green badges") || text.includes("תגים ירוקים")) {
    return reply({ ...answer, filters: { green: ["seller", "car"], no_red: true } });
  }
  reply(answer);
}

async function listingRoute(request, response, apiPath) {
  const match = /^\/listings\/([^/]+)(?:\/(bids|questions|submit|photos|documents|mileage-review|badge-actions)(?:\/([^/]+)(\/recheck)?)?)?$/.exec(apiPath);
  const listing = match && state.listings.find((candidate) => candidate.id === match[1]);
  const user = sessionUser(request);
  const isSeller = Boolean(listing && user?.id === listing.seller.id);
  if (!listing || (!isSeller && !PUBLIC_STATUSES.has(listing.status))) return problem(response, 404, "listing_not_found");
  const [, , part, fileId, recheck] = match;
  const method = request.method;

  if (part === "photos" && method === "GET") {
    // 056J2: only the published set is public; a staged photo is for its owner, never cached,
    // and gone for everyone once it leaves the proposal.
    const staged = isSeller ? state.galleries.get(listing.id)?.proposal ?? [] : [];
    if (fileId && ![...listing.photos, ...staged].some((photo) => photo.id === fileId)) {
      return problem(response, 404, "photo_not_found");
    }
    response.writeHead(200, { "Content-Type": "image/png", "Cache-Control": isSeller ? "private, no-store" : "public, max-age=60" });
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
    if (part === "badge-actions" && !isSeller) return problem(response, 404, "listing_not_found");
    if (!isSeller) return problem(response, 403, "not_owner");
    if (part === "mileage-review" && method === "PUT") {
      const { token, source, mileage } = await readJson(request);
      if (listing.mileage_review?.token !== token) return problem(response, 409, "stale_badge_action");
      listing.mileage = source === "photo" ? listing.mileage_review.photo_km : mileage;
      listing.mileage_label = listing.mileage_review.status === "current" ? "confirmed_by_document" : "seller_reported";
      listing.mileage_review = null;
      listing.badge_actions = [];
      nextRevision(listing);
      return send(response, 204);
    }
    if (part === "submit") return submit(response, listing, user);
    if (part === "photos" && state.galleryReview && fileId === "review-retry" && method === "POST") {
      return retryReview(request, response, listing);
    }
    if (part === "photos" && state.galleryReview && fileId === "order" && method === "PUT") {
      return reorderPhotos(request, response, listing);
    }
    if (part === "badge-actions" && method === "PUT") return chooseBadgeAction(request, response, listing, fileId);
    if (part === "documents" && recheck && method === "POST") return recheckDocument(response, listing, fileId);
    if (method === "DELETE") return removeFile(response, listing, part, fileId);
    return part === "photos" ? addPhoto(request, response, listing) : addDocument(request, response, listing);
  }
  if (method === "PATCH") {
    if (!user) return problem(response, 401, "not_authenticated");
    return isSeller ? updateListing(request, response, listing) : problem(response, 403, "not_owner");
  }
  if (method === "DELETE") {
    if (!user) return problem(response, 401, "not_authenticated");
    return isSeller ? deleteListing(response, listing) : problem(response, 403, "not_owner");
  }
  if (isSeller && listing.status === "live") advanceLiveDocuments(listing);
  if (isSeller && listing.status === "checking") advanceCheck(listing);
  if (isSeller && state.galleryReview) {
    advanceGallery(listing);
    return send(response, 200, withServerTime({ ...listing, gallery_review: galleryReview(listing) }));
  }
  return send(response, 200, withServerTime(isSeller ? listing : asPublicView(listing)));
}

const NOTIFICATION_KINDS = ["question_for_seller", "outbid", "listing_live", "check_failed", "question_answered"];

/** listing-service's `notification_path`: the page a notification links to. */
function notificationPath(kind, listingId) {
  if (kind === "check_failed") return `sell/${listingId}`;
  if (kind === "question_for_seller") return `listings/${listingId}#questions-heading`;
  return `listings/${listingId}`;
}

/** `count` notifications about the live car, newest first; the first `unread` are unread. */
function seededNotifications(count, unread) {
  const live = state.listings.find((listing) => listing.id === LISTING_IDS.live);
  const newest = Date.parse("2026-12-05T15:00:00Z");
  return Array.from({ length: count }, (_, index) => {
    const kind = NOTIFICATION_KINDS[index % NOTIFICATION_KINDS.length];
    return {
      id: `c0000000-0000-4000-8000-${String(index + 1).padStart(12, "0")}`,
      kind,
      listing_id: live.id,
      listing_title: live.title,
      subject: `Notification ${index + 1}`,
      body: `Notification ${index + 1}`,
      read: index >= unread,
      created_at: new Date(newest - index * 60_000).toISOString(),
      path: notificationPath(kind, live.id),
    };
  });
}

/** POST /__notifications sets a user's notifications and makes the next `failNext` list
 * requests (only those with `failPageSize`, when given) answer 500. */
function setNotifications({ userId, count = 0, unread = count, failNext = 0, failPageSize = null }) {
  state.notifications[userId] = seededNotifications(count, unread);
  state.notificationFailures = { remaining: failNext, pageSize: failPageSize };
}

function unreadCount(items) {
  return items.filter((item) => !item.read).length;
}

function takeNotificationFailure(pageSize) {
  const failures = state.notificationFailures;
  if (failures.remaining === 0 || (failures.pageSize !== null && failures.pageSize !== pageSize)) return false;
  failures.remaining -= 1;
  return true;
}

/** listing-service's `/users/me/notifications` routes: the signed-in user's list, newest
 * first and paged, and marking one or all of them read. */
function notificationRoute(request, response, apiPath, url, user) {
  const items = (state.notifications[user.id] ??= []);
  if (request.method === "GET" && apiPath === "/users/me/notifications") {
    const page = Number(url.searchParams.get("page") ?? 1);
    const pageSize = Number(url.searchParams.get("page_size") ?? 20);
    const validPage = Number.isInteger(page) && page >= 1 && page <= 10_000;
    if (!validPage || !Number.isInteger(pageSize) || pageSize < 1 || pageSize > 100) {
      return problem(response, 422, "validation_error");
    }
    if (takeNotificationFailure(pageSize)) return problem(response, 500, "internal_error");
    const start = (page - 1) * pageSize;
    return send(response, 200, {
      items: items.slice(start, start + pageSize),
      page,
      page_size: pageSize,
      total: items.length,
      unread_count: unreadCount(items),
    });
  }
  if (request.method !== "POST") return problem(response, 405, "method_not_allowed");
  state.notificationReads.push(apiPath);
  if (apiPath === "/users/me/notifications/read") {
    for (const item of items) item.read = true;
    return send(response, 200, { unread_count: 0 });
  }
  const id = /^\/users\/me\/notifications\/([^/]+)\/read$/.exec(apiPath)?.[1];
  const item = items.find((candidate) => candidate.id === id);
  if (!item) return problem(response, 404, "notification_not_found");
  item.read = true;
  return send(response, 200, { unread_count: unreadCount(items) });
}

async function route(request, response) {
  const url = new URL(request.url, `http://localhost:${PORT}`);
  const path = url.pathname;
  const method = request.method;

  if (path === "/__reset" && method === "POST") {
    const options = await readJson(request);
    reset(options);
    liveFeed.reset(options.liveFeed);
    return send(response, 204);
  }
  if (path === "/__evaluate" && method === "POST") {
    evaluateAgain(await readJson(request));
    return send(response, 204);
  }
  if (path === "/__calls") return send(response, 200, state.languageCalls);
  if (path === "/__bid_calls") return send(response, 200, state.bidCalls);
  if (path === "/__listing_reads") return send(response, 200, state.listingReads);
  if (path === "/__notifications" && method === "POST") {
    setNotifications(await readJson(request));
    return send(response, 204);
  }
  if (path === "/__notification_reads") return send(response, 200, state.notificationReads);
  if (path === "/__auth") return send(response, 200, state.auth);
  if (path === "/__gallery") return send(response, 200, state.galleryStats);
  if (path === "/__expire_returns" && method === "POST") {
    for (const kept of state.returns.values()) kept.expiresAt = 0;
    return send(response, 204);
  }
  if (path.startsWith("/__live/")) return liveFeed.control(request, response, path);
  if (path === "/__close_listing" && method === "POST") {
    const { id } = await readJson(request);
    const listing = state.listings.find((candidate) => candidate.id === id);
    Object.assign(listing, { status: "closed", ends_at: new Date().toISOString() });
    discardProposal(listing);
    return send(response, 204);
  }
  if (!path.startsWith(PREFIX)) return problem(response, 404, "not_found");
  const apiPath = path.slice(PREFIX.length);
  if (liveFeed.handle(request, response, apiPath, url)) return;
  const user = sessionUser(request);
  if (method === "GET" && apiPath.startsWith("/listings")) state.listingReads.push(`${apiPath}${url.search}`);

  if (apiPath === "/listings" && method === "GET") return browse(url, response);
  if (apiPath === "/listings/find" && method === "POST") return find(request, response);
  if (apiPath === "/listings/text" && method === "POST") {
    return user ? writeListingText(request, response) : problem(response, 401, "not_authenticated");
  }
  if (apiPath === "/listings" && method === "POST") {
    return user ? createListing(request, response, user) : problem(response, 401, "not_authenticated");
  }
  if (apiPath === "/sell/turns" && method === "POST") {
    return user ? sellTurn(request, response, user) : problem(response, 401, "not_authenticated");
  }
  if (apiPath === "/sell/plate-photos" && method === "POST") {
    return user ? readPlatePhoto(request, response) : problem(response, 401, "not_authenticated");
  }
  if (apiPath.startsWith("/registry/plates/")) return lookUp(decodeURIComponent(apiPath.split("/").pop()), response);
  if (apiPath === "/users" && method === "POST") return signUp(request, response);
  if (apiPath === "/sessions" && method === "POST") {
    const { email, password } = await readJson(request);
    const account = state.users.find((candidate) => candidate.email === email && candidate.password === password);
    return account ? signedIn(response, 200, account) : problem(response, 401, "invalid_credentials");
  }
  if (apiPath === "/sessions/current" && method === "GET") return currentSession(request, response, user);
  if (apiPath === "/sessions/current" && method === "DELETE") {
    const browser = cookieValue(request, "tb_handoff");
    for (const [handle, kept] of state.returns) if (kept.browser === browser) state.returns.delete(handle);
    response.writeHead(204, { "Set-Cookie": "tb_session=; Path=/; Max-Age=0" });
    return response.end();
  }
  if (apiPath === "/sessions/google/challenges" && method === "POST") return startGoogle(request, response, user);
  if (apiPath === "/sessions/google" && method === "POST") return signInWithGoogle(request, response);
  if (apiPath === "/users/me/identities/google" && method === "POST") return linkGoogle(request, response, user);
  if (apiPath === "/sessions/return-intents" && method === "POST") return keepReturn(request, response, user);
  if (apiPath === "/sessions/return-intents/redeem" && method === "POST") return redeemReturn(request, response, user);
  const replyMatch = /^\/questions\/([^/]+)\/reply$/.exec(apiPath);
  if (replyMatch && method === "POST") return reply(request, response, replyMatch[1], user);
  if (replyMatch && method === "PATCH") return editReply(request, response, replyMatch[1], user);
  const acceptMatch = /^\/questions\/([^/]+)\/accept$/.exec(apiPath);
  if (acceptMatch && method === "POST") return publishAsIs(response, acceptMatch[1], user);
  const questionMatch = /^\/questions\/([^/]+)$/.exec(apiPath);
  if (questionMatch && method === "DELETE") return removeQuestion(response, questionMatch[1], user);
  if (apiPath.startsWith("/users/me")) {
    if (!user) return problem(response, 401, "not_authenticated");
    if (apiPath === "/users/me/listings") return myListings(response, user);
    if (apiPath === "/users/me/bids") return myBids(response, user);
    if (apiPath === "/users/me/questions/awaiting-reply") return awaitingReply(response, user);
    if (apiPath.startsWith("/users/me/notifications")) return notificationRoute(request, response, apiPath, url, user);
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
