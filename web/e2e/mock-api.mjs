// A stand-in for listing-service's public routes, so the browser tests need no backend
// (NF-34). It answers from test/fixtures.mjs and keeps sign-ups, sessions and bids in
// memory. POST /__reset restores the fixtures; GET /__calls lists the PATCH /users/me calls.
import { createServer } from "node:http";
import {
  asCard,
  endingSoonListing,
  liveListing,
  liveListingBids,
  soldListing,
  USERS,
} from "../test/fixtures.mjs";

const PORT = Number(process.env.MOCK_API_PORT ?? 4010);
const PREFIX = "/api/v1";
const MINIMUM_INCREMENT = 500;
// A 1x1 grey PNG for every photo.
const PHOTO = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAAAAAA6fptVAAAACklEQVR4nGNoAAAAggCBd81ytgAAAABJRU5ErkJggg==",
  "base64",
);

let state;

function reset() {
  const now = Date.now();
  state = {
    listings: [liveListing(now), endingSoonListing(now), soldListing(now)],
    bids: { [liveListing(now).id]: liveListingBids(now) },
    users: USERS.map((user) => ({ ...user })),
    languageCalls: [],
  };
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

function problem(response, status, code, extra = {}) {
  send(response, status, { type: "about:blank", title: code, status, detail: code, code, request_id: "mock-request", ...extra });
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

async function readJson(request) {
  let raw = "";
  for await (const chunk of request) raw += chunk;
  return raw ? JSON.parse(raw) : {};
}

function browse(url, response) {
  const status = url.searchParams.get("status") ?? "live";
  const items = state.listings.filter((listing) => listing.status === status).map((listing) => asCard(withServerTime(listing)));
  send(response, 200, { items, page: 1, page_size: 20, total: items.length });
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

async function route(request, response) {
  const url = new URL(request.url, `http://localhost:${PORT}`);
  const path = url.pathname;
  const method = request.method;

  if (path === "/__reset" && method === "POST") {
    reset();
    return send(response, 204);
  }
  if (path === "/__calls") return send(response, 200, state.languageCalls);
  if (!path.startsWith(PREFIX)) return problem(response, 404, "not_found");
  const apiPath = path.slice(PREFIX.length);

  if (apiPath === "/listings" && method === "GET") return browse(url, response);
  if (apiPath === "/users" && method === "POST") return signUp(request, response);
  if (apiPath === "/sessions" && method === "POST") {
    const { email, password } = await readJson(request);
    const user = state.users.find((candidate) => candidate.email === email && candidate.password === password);
    return user ? signedIn(response, 200, user) : problem(response, 401, "invalid_credentials");
  }
  if (apiPath === "/sessions/current" && method === "DELETE") {
    response.writeHead(204, { "Set-Cookie": "tb_session=; Path=/; Max-Age=0" });
    return response.end();
  }
  if (apiPath === "/users/me") {
    const user = sessionUser(request);
    if (!user) return problem(response, 401, "not_authenticated");
    if (method === "PATCH") {
      const { locale } = await readJson(request);
      user.locale = locale;
      state.languageCalls.push({ user: user.id, locale });
    }
    return send(response, 200, { ...publicUser(user), email: user.email });
  }

  const match = /^\/listings\/([^/]+)(\/bids|\/photos\/[^/]+)?$/.exec(apiPath);
  const listing = match && state.listings.find((candidate) => candidate.id === match[1]);
  if (!listing) return problem(response, 404, "listing_not_found");
  if (match[2]?.startsWith("/photos/")) {
    response.writeHead(200, { "Content-Type": "image/png" });
    return response.end(PHOTO);
  }
  if (match[2] === "/bids" && method === "POST") return placeBid(request, response, listing);
  if (match[2] === "/bids") {
    const items = state.bids[listing.id] ?? [];
    return send(response, 200, { items, page: 1, page_size: 50, total: items.length });
  }
  return send(response, 200, withServerTime(listing));
}

reset();
createServer((request, response) => {
  route(request, response).catch((error) => {
    console.error(error);
    problem(response, 500, "internal_error");
  });
}).listen(PORT, () => console.log(`Mock listing API on http://127.0.0.1:${PORT}`));
