// 065K: the rehearsal's mock API. It sits in front of an unchanged copy of the shared mock API
// (e2e/mock-api.mjs, on its own port) and adds what the demo needs and the shared mock lacks:
//   - `/api/v1/sell/drafts*` from drafts.mjs, behind SELLER_DRAFTS_ENABLED as in listing-service;
//   - `/api/v1/listings/visible-facts` as 065H defines it;
//   - the demo's visible cars, published through the shared mock's `/__live/publish`;
//   - a find answer for the student search drawn from the live inventory;
//   - a numbered `X-Request-Id` on every answer and a log of every call, so a journey can check
//     which requests the web sent, in what order and how many.
// Everything else passes through unchanged. Test controls:
//   POST /__demo/reset   { draftsEnabled?, base? }  fresh state; answers the visible cars' IDs
//   POST /__demo/drafts  { enabled }  flips SELLER_DRAFTS_ENABLED and keeps every saved draft,
//                        as restarting listing-service with the other setting would
//   GET  /__demo/calls   every API call since the reset, in order

import { createServer } from "node:http";
import { setInterval } from "node:timers/promises";
import { Readable } from "node:stream";
import { DraftStore, problem } from "./drafts.mjs";
import { STUDENT_SEARCH, VISIBLE_CARS } from "./fixtures.mjs";

const PORT = Number(process.env.DEMO_API_PORT ?? 4110);
const BASE_URL = `http://127.0.0.1:${Number(process.env.BASE_MOCK_API_PORT ?? 4111)}`;
const PREFIX = "/api/v1";
const DRAFTS_ON_AT_START = process.env.SELLER_DRAFTS_ENABLED === "true";
const PASSED_HEADERS = ["content-type", "cache-control", "retry-after", "x-google-sign-in"];

let state = freshState(DRAFTS_ON_AT_START);

function freshState(draftsEnabled, galleryReview = false) {
  return { drafts: new DraftStore({ enabled: draftsEnabled, galleryReview }), blockedSubmissions: new Set(), fileBytes: new Map(), calls: [], startedAt: Date.now(), visible: {} };
}

async function readBody(request) {
  const chunks = [];
  for await (const chunk of request) chunks.push(chunk);
  return Buffer.concat(chunks);
}

function parseJson(body) {
  return body.length > 0 ? JSON.parse(body.toString("utf-8")) : {};
}

/** The fields and the one file of a multipart form. */
async function readForm(request, body) {
  const form = await new Request("http://form.local", { method: "POST", headers: { "content-type": request.headers["content-type"] ?? "" }, body }).formData();
  const fields = {};
  let file = null;
  for (const [name, value] of form) {
    if (typeof value === "string") fields[name] = name === "expected_revision" ? Number(value) : value;
    else file = { name: value.name, type: value.type, size: value.size, buffer: Buffer.from(await value.arrayBuffer()) };
  }
  return { fields, file };
}

function callBase(path, { method = "GET", cookie, json, headers = {}, body } = {}) {
  const sent = { ...headers, ...(cookie ? { cookie } : {}) };
  if (json !== undefined) sent["content-type"] = "application/json";
  return fetch(`${BASE_URL}${path}`, { method, headers: sent, body: json !== undefined ? JSON.stringify(json) : body, redirect: "manual" });
}

/** The signed-in user's ID, asked of the shared mock that owns sessions. */
async function ownerOf(request) {
  if (!request.headers.cookie) return null;
  const response = await callBase(`${PREFIX}/users/me`, { cookie: request.headers.cookie });
  return response.ok ? (await response.json()).id : null;
}

/** Logs a call with its JSON body (prices, km, bid amounts) but no cookie, credential or file
 * content; uploads add their purpose, file name and stored ID in draftRoute. */
// Bodies never logged: sign-up and sign-in carry passwords and Google codes.
const UNLOGGED_PATHS = [`${PREFIX}/users`, `${PREFIX}/sessions`];
const UNLOGGED_KEYS = /password|token|secret|code|credential|operation_id/i;

/** The JSON body worth keeping in the log, without credentials or operation IDs. */
function loggedJson(request, path, body) {
  const isJson = (request.headers["content-type"] ?? "").startsWith("application/json") && body.length > 0;
  if (!isJson || UNLOGGED_PATHS.some((prefix) => path.startsWith(prefix))) return null;
  return Object.fromEntries(Object.entries(parseJson(body)).filter(([key]) => !UNLOGGED_KEYS.test(key)));
}

function record(request, path, search, body) {
  const sent = loggedJson(request, path, body);
  const call = {
    seq: state.calls.length + 1,
    request_id: `demo-${state.calls.length + 1}`,
    method: request.method,
    path,
    search,
    json: sent,
    at_ms: Date.now() - state.startedAt,
    status: null,
  };
  state.calls.push(call);
  return call;
}

function sendJson(response, call, status, body) {
  call.status = status;
  const headers = { "X-Request-Id": call.request_id, "Cache-Control": "private, no-store" };
  if (body === null) {
    response.writeHead(status, headers);
    return response.end();
  }
  const sent = status >= 400 ? { ...body, request_id: call.request_id } : body;
  response.writeHead(status, { ...headers, "Content-Type": "application/json" });
  response.end(JSON.stringify(sent));
}

async function pass(request, response, call, path, search, body) {
  const headers = Object.fromEntries(Object.entries(request.headers).filter(([name]) => !["host", "connection", "content-length"].includes(name)));
  const answered = await callBase(`${path}${search}`, { method: request.method, headers, body: body.length > 0 ? body : undefined });
  call.status = answered.status;
  const out = { "X-Request-Id": call.request_id };
  for (const name of PASSED_HEADERS) if (answered.headers.has(name)) out[name] = answered.headers.get(name);
  // A cached thumbnail replays its old request ID when Buy remounts the same card.
  if (path.includes("/photos/")) out["cache-control"] = "private, no-store";
  const cookies = answered.headers.getSetCookie();
  if (cookies.length > 0) out["set-cookie"] = cookies;
  response.writeHead(answered.status, out);
  if (!answered.body) return response.end();
  Readable.fromWeb(answered.body).pipe(response);
}

/** The student search finds the demo's visible cars, as cards of the
 * live inventory with their current figures, in the shape of the shared mock's find answer. */
async function studentSearch(request, response, call, body) {
  const canned = await (await callBase(`${PREFIX}/listings/find`, { method: "POST", json: parseJson(body) })).json();
  const live = await (await callBase(`${PREFIX}/listings?status=live&page_size=50`)).json();
  const wanted = new Set(Object.values(state.visible));
  const cards = live.items.filter((card) => wanted.has(card.id));
  const results = cards.map((card) => ({ listing: card, why: card.title[canned.language] }));
  sendJson(response, call, 200, { ...canned, filters: {}, results, more: [], total_matches: results.length, sort: "relevance", family: false });
}

const MOST_VISIBLE_FACTS = 32;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const NAME_FIELDS = ["make_en", "make_he", "commercial_name", "model_he"];

/** `POST /listings/visible-facts` (065H): names, year, registry colour and price of up to 32
 * distinct live listings; any other ID is left out. The mock has no photo colour review, so no
 * colour is ever in conflict. */
async function visibleFacts(response, call, body) {
  const ids = parseJson(body).listing_ids;
  const valid = Array.isArray(ids) && ids.length >= 1 && ids.length <= MOST_VISIBLE_FACTS && ids.every((id) => UUID.test(String(id))) && new Set(ids).size === ids.length;
  if (!valid) return sendJson(response, call, 422, problem(422, "validation_error").body);
  const listings = [];
  for (const id of ids) {
    const answered = await callBase(`${PREFIX}/listings/${id}`);
    if (!answered.ok) continue;
    const listing = await answered.json();
    if (listing.status !== "live") continue;
    listings.push({
      id: listing.id,
      names: NAME_FIELDS.map((field) => listing.car?.[field]).filter((name) => typeof name === "string" && name.trim() !== "").map((name) => name.trim()),
      year: listing.car?.year ?? null,
      colour_he: listing.car?.colour_he ?? null,
      price: listing.current_price ?? listing.starting_price,
      conflicting_photo_colour: null,
    });
  }
  sendJson(response, call, 200, { listings });
}

/** `POST /sell/drafts/{id}/complete`: the draft becomes an ordinary private listing with its
 * terms, photos and documents, as listing-service converts it; nothing is submitted. */
async function complete(request, response, call, owner, draftId, body) {
  const { draft, kept } = state.drafts.completable(owner, draftId, parseJson(body));
  if (kept) return sendJson(response, call, kept.status, kept.body);
  const cookie = request.headers.cookie;
  const { terms } = draft;
  const created = await callBase(`${PREFIX}/listings`, {
    method: "POST",
    cookie,
    json: {
      plate: draft.plate,
      mileage: terms.mileage,
      starting_price: terms.starting_price,
      reserve_price: terms.reserve_price ?? null,
      duration: terms.duration,
      custom_ends_at: terms.custom_ends_at ?? null,
      description: draft.description ?? {},
      title_overrides: manualTitles(draft),
    },
  });
  if (!created.ok) return sendJson(response, call, created.status, await created.json());
  const listing = await created.json();
  const files = [...draft.files].sort((a, b) => a.position - b.position);
  // Gallery photos become the listing's photos; the licence, other papers and the meter photo
  // become private documents waiting for their checks (uploaded, check pending).
  for (const file of files) {
    const bytes = state.fileBytes.get(file.id);
    const form = new FormData();
    form.append("file", new Blob([bytes], { type: file.content_type }), file.original_filename);
    const part = file.purpose === "gallery" ? "photos" : "documents";
    const stored = await callBase(`${PREFIX}/listings/${listing.id}/${part}`, { method: "POST", cookie, body: form });
    if (!stored.ok) return sendJson(response, call, stored.status, await stored.json());
  }
  // Real conversion carries the approved set. The shared mock only accepts new uploads,
  // so require its own review to settle before returning the converted listing.
  const gallery = files.filter((file) => file.purpose === "gallery");
  if (gallery.length && !state.drafts.galleryReview) {
    state.blockedSubmissions.add(`${PREFIX}/listings/${listing.id}/submit`);
  } else if (gallery.length) {
    const deadline = Date.now() + 5000;
    for await (const readAt of setInterval(100, Date.now)) {
      const detail = await callBase(`${PREFIX}/listings/${listing.id}`, { cookie });
      const review = (await detail.json()).gallery_review;
      if (review.ready) break;
      if (readAt() >= deadline || !review.items.some((item) => ["queued", "reviewing"].includes(item.status))) {
        return sendJson(response, call, 409, problem(409, "photo_review_unavailable").body);
      }
    }
  }
  const result = state.drafts.converted(owner, parseJson(body).operation_id, draft, listing.id);
  sendJson(response, call, result.status, result.body);
}

function manualTitles(draft) {
  const manual = Object.fromEntries(["he", "en"].filter((language) => draft.title_source[language] === "manual").map((language) => [language, draft.title[language]]));
  return Object.keys(manual).length > 0 ? manual : null;
}

/** A converted draft answers with its listing's status as it is now. */
async function withCurrentStatus(request, result) {
  if (result.status !== 200 || result.body.kind !== "listing") return result;
  const listing = await callBase(`${PREFIX}/listings/${result.body.id}`, { cookie: request.headers.cookie });
  return listing.ok ? { ...result, body: { ...result.body, status: (await listing.json()).status } } : result;
}

async function draftRoute(request, response, call, path, url, body) {
  const owner = await ownerOf(request);
  if (!owner) return sendJson(response, call, 401, problem(401, "not_authenticated").body);
  const [, draftId, part, fileId] = /^\/sell\/drafts(?:\/([^/]+)(?:\/([^/]+)(?:\/([^/]+))?)?)?$/.exec(path.slice(PREFIX.length)) ?? [];
  const method = request.method;
  const query = { expected_revision: Number(url.searchParams.get("expected_revision")), operation_id: url.searchParams.get("operation_id") };
  const drafts = state.drafts;
  let result;
  if (!draftId && method === "GET") result = drafts.list(owner);
  else if (!draftId && method === "POST") result = await withCurrentStatus(request, drafts.start(owner, parseJson(body)));
  else if (!part && method === "GET") {
    result = await withCurrentStatus(request, drafts.read(owner, draftId));
    const gallery = result.body.files?.filter((file) => file.purpose === "gallery") ?? [];
    if (gallery.length) call.gallery_status = gallery[0].status;
  }
  else if (!part && method === "PATCH") result = drafts.change(owner, draftId, parseJson(body));
  else if (!part && method === "DELETE") result = drafts.remove(owner, draftId, query);
  else if (part === "complete" && method === "POST") return complete(request, response, call, owner, draftId, body);
  else if (part === "inspect-file" && method === "POST") {
    result = drafts.inspectionRefusal(owner, draftId) ?? drafts.inspect(owner, draftId, (await readForm(request, body)).file);
  }
  else if (part === "files" && !fileId && method === "POST") {
    const { fields, file } = await readForm(request, body);
    result = drafts.addFile(owner, draftId, fields, file);
    call.upload = { purpose: fields.purpose, filename: file?.name ?? null, file_id: result.body.file?.id ?? null };
    if (result.status === 201) {
      state.fileBytes.set(result.body.file.id, file.buffer);
    }
  } else if (part === "files" && fileId && method === "GET") {
    result = drafts.readFile(owner, draftId, fileId);
    if (result.status === 200) {
      call.status = 200;
      response.writeHead(200, { "Content-Type": result.body.content_type, "X-Request-Id": call.request_id, "Cache-Control": "private, no-store" });
      return response.end(state.fileBytes.get(fileId));
    }
  }
  else if (part === "files" && fileId && method === "DELETE") result = drafts.removeFile(owner, draftId, fileId, query);
  else result = problem(404, "not_found");
  sendJson(response, call, result.status, result.body);
}

/** Fresh mock state: the shared mock's fixtures without their live cars, with its live feed
 * on, then the demo's cars in order, so the blue car is first on home at every run. */
async function reset({ draftsEnabled = DRAFTS_ON_AT_START, base = {} } = {}) {
  state = freshState(draftsEnabled, base.galleryReview === true);
  await callBase("/__reset", { method: "POST", json: { ...base, noLive: true, liveFeed: { enabled: true } } });
  for (const [name, fields] of Object.entries(VISIBLE_CARS)) {
    const published = await (await callBase("/__live/publish", { method: "POST", json: fields })).json();
    state.visible[name] = published.listing_id;
  }
  state.startedAt = Date.now();
  return { server_time: new Date(state.startedAt).toISOString(), drafts_enabled: draftsEnabled, gallery_review_enabled: state.drafts.galleryReview, visible: state.visible };
}

async function route(request, response) {
  const url = new URL(request.url, `http://127.0.0.1:${PORT}`);
  const path = url.pathname;
  const body = await readBody(request);
  if (path === "/__demo/reset" && request.method === "POST") {
    response.writeHead(200, { "Content-Type": "application/json" });
    return response.end(JSON.stringify(await reset(parseJson(body))));
  }
  if (path === "/__demo/drafts" && request.method === "POST") {
    state.drafts.enabled = parseJson(body).enabled === true;
    response.writeHead(204);
    return response.end();
  }
  if (path === "/__demo/calls") {
    response.writeHead(200, { "Content-Type": "application/json" });
    return response.end(JSON.stringify(state.calls));
  }
  if (!path.startsWith(PREFIX)) {
    const headers = Object.fromEntries(Object.entries(request.headers).filter(([name]) => name !== "host"));
    const answered = await callBase(`${path}${url.search}`, { method: request.method, headers, body: body.length > 0 ? body : undefined });
    response.writeHead(answered.status, { "content-type": answered.headers.get("content-type") ?? "application/json" });
    return response.end(Buffer.from(await answered.arrayBuffer()));
  }
  const call = record(request, path, url.search, body);
  if (request.method === "POST" && state.blockedSubmissions.has(path)) {
    return sendJson(response, call, 409, problem(409, "photo_review_unavailable").body);
  }
  if (path === "/api/v1/listings/text" && request.method === "POST" && call.json?.edit) {
    const edited = await callBase(path, { method: "POST", cookie: request.headers.cookie, json: parseJson(body) });
    const copy = await edited.json();
    if (edited.ok && call.json.edit.instruction.includes("בטיחות")) {
      copy.description = { he: "מערכות הבטיחות של המאזדה לצד תיבה אוטומטית ומנוע בנזין.", en: "Mazda safety systems, automatic gearbox and petrol engine." };
    }
    return sendJson(response, call, edited.status, copy);
  }
  if (path.startsWith(`${PREFIX}/sell/drafts`)) return draftRoute(request, response, call, path, url, body);
  if (path === `${PREFIX}/listings/visible-facts` && request.method === "POST") return visibleFacts(response, call, body);
  if (path === `${PREFIX}/listings/find` && request.method === "POST" && STUDENT_SEARCH.test(String(parseJson(body).text ?? ""))) {
    return studentSearch(request, response, call, body);
  }
  return pass(request, response, call, path, url.search, body);
}

createServer((request, response) => {
  route(request, response).catch((error) => {
    console.error(error);
    if (!response.headersSent) response.writeHead(500, { "Content-Type": "application/json" });
    response.end(JSON.stringify(problem(500, "internal_error").body));
  });
}).listen(PORT, () => console.log(`065K demo mock API on http://127.0.0.1:${PORT}, shared mock at ${BASE_URL}`));
