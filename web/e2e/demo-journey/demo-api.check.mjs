// 065K: checks the rehearsal mock without a browser or a build. Starts the shared mock API and
// the demo mock on their own ports and drives them over HTTP, then tests the draft store alone.
// Run: node --test e2e/demo-journey/demo-api.check.mjs   (from web/)
// The name avoids `.test.`/`.spec.` so neither Playwright config collects it.

import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { after, before, describe, test } from "node:test";
import { fileURLToPath } from "node:url";
import { DraftStore } from "./drafts.mjs";
import { CAR_FOR_SALE, GALLERY_PHOTOS, LICENCE, METER_PHOTO, PRESENTER, SCRIPT } from "./fixtures.mjs";

const BASE_PORT = Number(process.env.CHECK_BASE_PORT ?? 4121);
const DEMO_PORT = Number(process.env.CHECK_DEMO_PORT ?? 4120);
const DEMO = `http://127.0.0.1:${DEMO_PORT}`;
const API = `${DEMO}/api/v1`;
const servers = [];

/** Starts a mock server and resolves once it says it is listening. */
async function startServer(script, env) {
  const child = spawn(process.execPath, [fileURLToPath(new URL(script, import.meta.url))], { env: { ...process.env, ...env }, stdio: ["ignore", "pipe", "inherit"] });
  servers.push(child);
  const [line] = await once(child.stdout, "data");
  assert.match(String(line), /on http:\/\/127\.0\.0\.1/);
}

async function json(response) {
  return { status: response.status, body: response.status === 204 ? null : await response.json(), requestId: response.headers.get("x-request-id") };
}

function post(path, body, cookie) {
  return fetch(`${API}${path}`, { method: "POST", headers: { "content-type": "application/json", ...(cookie ? { cookie } : {}) }, body: JSON.stringify(body) }).then(json);
}

function get(path, cookie) {
  return fetch(`${API}${path}`, { headers: cookie ? { cookie } : {} }).then(json);
}

function patch(path, body, cookie) {
  return fetch(`${API}${path}`, { method: "PATCH", headers: { "content-type": "application/json", cookie }, body: JSON.stringify(body) }).then(json);
}

function upload(path, file, fields, cookie) {
  const form = new FormData();
  for (const [name, value] of Object.entries(fields)) form.append(name, String(value));
  form.append("file", new Blob([file.buffer], { type: file.mimeType }), file.name);
  return fetch(`${API}${path}`, { method: "POST", headers: { cookie }, body: form }).then(json);
}

async function reset(setup) {
  return (await fetch(`${DEMO}/__demo/reset`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(setup) })).json();
}

async function signUp(account) {
  const response = await fetch(`${API}/users`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(account) });
  assert.equal(response.status, 201);
  return response.headers.getSetCookie().map((cookie) => cookie.split(";")[0]).join("; ");
}

describe("065K demo mock over HTTP", () => {
  before(async () => {
    await startServer("../mock-api.mjs", { MOCK_API_PORT: String(BASE_PORT) });
    await startServer("./demo-api.mjs", { DEMO_API_PORT: String(DEMO_PORT), BASE_MOCK_API_PORT: String(BASE_PORT) });
  });

  after(() => {
    for (const child of servers) child.kill();
  });

  test("with drafts off nobody starts a draft and the legacy listing form still creates one", async () => {
    await reset({ draftsEnabled: false });
    const cookie = await signUp(PRESENTER);
    const started = await post("/sell/drafts", { plate: CAR_FOR_SALE.plate, operation_id: randomUUID() }, cookie);
    assert.equal(started.status, 409);
    assert.equal(started.body.code, "draft_writes_disabled");
    assert.equal(started.body.request_id, started.requestId);
    const legacy = await post("/listings", { plate: CAR_FOR_SALE.plate, mileage: CAR_FOR_SALE.typedKm, starting_price: 45000, reserve_price: null, duration: "7d" }, cookie);
    assert.equal(legacy.status, 201);
    assert.equal(legacy.body.status, "draft");
  });

  test("a draft goes from start to a live listing once, with retries answered as first sent", async () => {
    await reset({ draftsEnabled: true, base: { galleryReview: true } });
    const cookie = await signUp(PRESENTER);
    const startOperation = randomUUID();
    const started = await post("/sell/drafts", { plate: CAR_FOR_SALE.plate, operation_id: startOperation }, cookie);
    assert.equal(started.status, 201);
    assert.deepEqual([started.body.kind, started.body.revision, started.body.next_step], ["intake", 1, "photos"]);
    assert.deepEqual(started.body.missing, ["mileage", "starting_price", "duration"]);
    const retried = await post("/sell/drafts", { plate: CAR_FOR_SALE.plate, operation_id: startOperation }, cookie);
    assert.deepEqual([retried.status, retried.body.id], [201, started.body.id]);
    const resumed = await post("/sell/drafts", { plate: CAR_FOR_SALE.plate, operation_id: randomUUID() }, cookie);
    assert.deepEqual([resumed.status, resumed.body.id], [200, started.body.id]);
    const id = started.body.id;

    const priced = await patch(`/sell/drafts/${id}`, { expected_revision: 1, operation_id: randomUUID(), starting_price: CAR_FOR_SALE.startingPrice, duration: "7d" }, cookie);
    assert.deepEqual([priced.status, priced.body.revision], [200, 2]);
    const stale = await patch(`/sell/drafts/${id}`, { expected_revision: 1, operation_id: randomUUID(), mileage: 1 }, cookie);
    assert.deepEqual([stale.status, stale.body.code], [409, "draft_changed"]);

    const meter = await upload(`/sell/drafts/${id}/inspect-file`, METER_PHOTO, {}, cookie);
    assert.deepEqual(meter.body, { kind: "odometer", mileage_km: CAR_FOR_SALE.meterKm, plate_match: "unknown", reason: null });
    assert.equal((await upload(`/sell/drafts/${id}/inspect-file`, LICENCE, {}, cookie)).body.kind, "licence");
    assert.equal((await upload(`/sell/drafts/${id}/inspect-file`, GALLERY_PHOTOS[0], {}, cookie)).body.kind, "gallery");

    let revision = 2;
    for (const photo of GALLERY_PHOTOS) {
      const stored = await upload(`/sell/drafts/${id}/files`, photo, { purpose: "gallery", expected_revision: revision, operation_id: randomUUID() }, cookie);
      assert.equal(stored.status, 201);
      revision = stored.body.revision;
    }
    for (const [file, purpose] of [[METER_PHOTO, "odometer"], [LICENCE, "document"]]) {
      const stored = await upload(`/sell/drafts/${id}/files`, file, { purpose, expected_revision: revision, operation_id: randomUUID() }, cookie);
      assert.equal(stored.status, 201);
      revision = stored.body.revision;
    }
    const early = await post(`/sell/drafts/${id}/complete`, { expected_revision: revision, operation_id: randomUUID() }, cookie);
    assert.deepEqual([early.status, early.body.code, early.body.missing], [409, "draft_incomplete", ["mileage"]]);
    const typed = await patch(`/sell/drafts/${id}`, { expected_revision: revision, operation_id: randomUUID(), mileage: CAR_FOR_SALE.typedKm }, cookie);
    assert.equal(typed.body.next_step, "review");

    for (const status of ["reviewing", "accepted"]) {
      const read = await get(`/sell/drafts/${id}`, cookie);
      assert.deepEqual(read.body.files.filter((file) => file.purpose === "gallery").map((file) => file.status), GALLERY_PHOTOS.map(() => status));
    }
    const completion = { expected_revision: typed.body.revision, operation_id: randomUUID() };
    const converted = await post(`/sell/drafts/${id}/complete`, completion, cookie);
    assert.equal(converted.status, 201);
    assert.equal(converted.body.kind, "listing");
    const again = await post(`/sell/drafts/${id}/complete`, completion, cookie);
    assert.deepEqual(again.body, converted.body);
    const mine = await get("/users/me/listings", cookie);
    assert.equal(mine.body.items.filter((listing) => listing.plate === CAR_FOR_SALE.plate).length, 1);
    const listingId = converted.body.id;
    assert.deepEqual((await get(`/sell/drafts/${id}`, cookie)).body, { kind: "listing", id: listingId, status: "draft" });
    const late = await patch(`/sell/drafts/${id}`, { expected_revision: typed.body.revision, operation_id: randomUUID(), mileage: 1 }, cookie);
    assert.deepEqual([late.status, late.body.code], [409, "draft_converted"]);

    const listing = await get(`/listings/${listingId}`, cookie);
    assert.deepEqual([listing.body.mileage, listing.body.starting_price, listing.body.photos.length], [CAR_FOR_SALE.typedKm, CAR_FOR_SALE.startingPrice, 4]);
    // The meter photo and the licence are private documents waiting for their checks.
    const documents = listing.body.documents.map((document) => [document.original_filename, document.status, document.check_status]);
    assert.deepEqual(documents, [[METER_PHOTO.name, "uploaded", "pending"], [LICENCE.name, "uploaded", "pending"]]);
    const submitted = await post(`/listings/${listingId}/submit`, {}, cookie);
    assert.deepEqual([submitted.status, submitted.body.status], [202, "checking"]);
    assert.equal((await get(`/listings/${listingId}`, cookie)).body.status, "checking");
    assert.equal((await get(`/listings/${listingId}`, cookie)).body.status, "live");
    assert.equal((await get(`/sell/drafts/${id}`, cookie)).body.status, "live");

    const calls = await (await fetch(`${DEMO}/__demo/calls`)).json();
    const patches = calls.filter((call) => call.method === "PATCH");
    assert.equal(patches[0].json.starting_price, CAR_FOR_SALE.startingPrice);
    assert.equal(patches[0].json.operation_id, undefined);
    const uploads = calls.filter((call) => call.path.endsWith("/files") && call.status === 201);
    assert.deepEqual(uploads.map((call) => call.upload.purpose), ["gallery", "gallery", "gallery", "gallery", "odometer", "document"]);
    const signUpCall = calls.find((call) => call.path === "/api/v1/users");
    assert.equal(signUpCall.json, null);
    assert.ok(!JSON.stringify(calls).includes(PRESENTER.password));
    assert.deepEqual(calls.filter((call) => call.path.endsWith("/complete")).map((call) => call.status), [409, 201, 201]);
  });

  test("DJ-5–9: the signed-in presenter asks about both cars and bids once on the second", async () => {
    const { visible } = await reset({ draftsEnabled: true });
    const cookie = await signUp(PRESENTER);
    const me = await get("/users/me", cookie);
    assert.equal(me.body.display_name, "tomer232");
    const found = await post("/listings/find", { text: SCRIPT.studentSearch }, cookie);
    const ids = [visible.blueToyota, visible.mitsubishi];
    assert.deepEqual(found.body.results.map(({ listing }) => listing.id), ids);
    for (const [index, text] of [SCRIPT.visibleQuestion, SCRIPT.otherCarQuestion].entries()) {
      const answer = await post(`/listings/${ids[index]}/questions`, { text, accept_auction: true }, cookie);
      assert.equal(answer.status, 201);
      assert.equal(answer.body.listing_id, ids[index]);
    }
    const path = `/listings/${visible.mitsubishi}`;
    const before = (await get(path, cookie)).body;
    assert.notEqual(before.seller.id, me.body.id);
    const bid = await post(`/listings/${visible.mitsubishi}/bids`, { amount: 39000 }, cookie);
    assert.deepEqual([bid.status, bid.body.listing_id], [201, visible.mitsubishi]);
    const after = (await get(path, cookie)).body;
    assert.deepEqual([after.current_price, after.bid_count], [39000, before.bid_count + 1]);
    const facts = await post("/listings/visible-facts", { listing_ids: ids }, cookie);
    assert.equal(facts.body.listings[1].price, 39000);
  });

  test("gallery off leaves a converted draft private and refuses submit", async () => {
    await reset({ draftsEnabled: true, base: { galleryReview: false } });
    const cookie = await signUp(PRESENTER);
    const draft = await post("/sell/drafts", { plate: CAR_FOR_SALE.plate, operation_id: randomUUID() }, cookie);
    const path = `/sell/drafts/${draft.body.id}`;
    const terms = await patch(path, { expected_revision: draft.body.revision, operation_id: randomUUID(), mileage: 84000, duration: "7d", starting_price: 45000 }, cookie);
    const photo = await upload(`${path}/files`, GALLERY_PHOTOS[0], { purpose: "gallery", expected_revision: terms.body.revision, operation_id: randomUUID() }, cookie);
    assert.equal(photo.body.file.status, "unavailable");
    const converted = await post(`${path}/complete`, { expected_revision: photo.body.revision, operation_id: randomUUID() }, cookie);
    assert.equal(converted.status, 201);
    const listing = `/listings/${converted.body.id}`;
    const submitted = await post(`${listing}/submit`, {}, cookie);
    assert.deepEqual([submitted.status, submitted.body.code], [409, "photo_review_unavailable"]);
    assert.equal((await get(listing, cookie)).body.status, "draft");
  });

  test("switching drafts off keeps a saved draft readable over HTTP and refuses its changes", async () => {
    await reset({ draftsEnabled: true });
    const cookie = await signUp(PRESENTER);
    const draft = (await post("/sell/drafts", { plate: CAR_FOR_SALE.plate, operation_id: randomUUID() }, cookie)).body;
    const switched = await fetch(`${DEMO}/__demo/drafts`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ enabled: false }) });
    assert.equal(switched.status, 204);
    assert.equal((await get(`/sell/drafts/${draft.id}`, cookie)).body.id, draft.id);
    const refused = await patch(`/sell/drafts/${draft.id}`, { expected_revision: 1, operation_id: randomUUID(), mileage: 90000 }, cookie);
    assert.deepEqual([refused.status, refused.body.code], [409, "draft_writes_disabled"]);
    const inspected = await upload(`/sell/drafts/${draft.id}/inspect-file`, METER_PHOTO, {}, cookie);
    assert.deepEqual([inspected.status, inspected.body.code], [409, "draft_writes_disabled"]);
  });

  test("visible facts answer live cars only, and refuse more than 32 or repeated IDs", async () => {
    const { visible } = await reset({ draftsEnabled: true });
    const unknown = randomUUID();
    const facts = await post("/listings/visible-facts", { listing_ids: [visible.mitsubishi, unknown, visible.blueToyota] });
    assert.equal(facts.status, 200);
    assert.deepEqual(facts.body.listings.map((fact) => [fact.id, fact.names, fact.year, fact.colour_he, fact.price, fact.conflicting_photo_colour]), [
      [visible.mitsubishi, ["Mitsubishi", "מיצובישי", "Space Star", "ספייס סטאר"], 2019, "לבן", 38000, null],
      [visible.blueToyota, ["Toyota", "טויוטה", "Yaris", "יאריס"], 2020, "כחול", 52000, null],
    ]);
    assert.equal((await post("/listings/visible-facts", { listing_ids: [visible.mitsubishi, visible.mitsubishi] })).status, 422);
    assert.equal((await post("/listings/visible-facts", { listing_ids: [] })).status, 422);
    assert.equal((await post("/listings/visible-facts", { listing_ids: Array.from({ length: 33 }, () => randomUUID()) })).status, 422);
  });

  test("home lists the blue car first among the live cars", async () => {
    const { visible } = await reset({ draftsEnabled: true });
    const home = await get("/listings?status=live&sort=rank&page_size=20");
    assert.deepEqual(home.body.items.map((card) => card.id), [visible.blueToyota, visible.mitsubishi]);
  });

  test("another account cannot see a draft", async () => {
    await reset({ draftsEnabled: true });
    const owner = await signUp(PRESENTER);
    const started = await post("/sell/drafts", { plate: CAR_FOR_SALE.plate, operation_id: randomUUID() }, owner);
    const other = await signUp({ ...PRESENTER, email: "other.presenter@example.test", display_name: "Other Presenter" });
    assert.equal((await get(`/sell/drafts/${started.body.id}`, other)).status, 404);
    assert.equal((await get("/sell/drafts", other)).body.total, 0);
    assert.equal((await get(`/sell/drafts/${started.body.id}`)).status, 401);
  });

  test("the student search answers with the visible cars, and every call is logged with its request ID", async () => {
    const { visible } = await reset({ draftsEnabled: true });
    const found = await post("/listings/find", { text: SCRIPT.studentSearch });
    const ids = found.body.results.map((result) => result.listing.id);
    assert.deepEqual(ids, [visible.blueToyota, visible.mitsubishi]);
    assert.deepEqual([found.body.total_matches, found.body.sort, found.body.family], [ids.length, "relevance", false]);
    const detail = await get(`/listings/${visible.mitsubishi}`);
    assert.equal(detail.body.car.make_en, "Mitsubishi");
    const calls = await (await fetch(`${DEMO}/__demo/calls`)).json();
    assert.deepEqual(calls.map((call) => [call.request_id, call.method, call.path, call.status]), [
      [found.requestId, "POST", "/api/v1/listings/find", 200],
      [detail.requestId, "GET", `/api/v1/listings/${visible.mitsubishi}`, 200],
    ]);
  });
});

describe("065K draft store", () => {
  test("switching drafts off keeps saved drafts readable and deletable but refuses changes", () => {
    const store = new DraftStore({ enabled: true });
    const draft = store.start("owner", { plate: CAR_FOR_SALE.plate, operation_id: "start" }).body;
    store.enabled = false;
    assert.equal(store.read("owner", draft.id).body.id, draft.id);
    assert.equal(store.change("owner", draft.id, { expected_revision: 1, operation_id: "a", mileage: 90000 }).body.code, "draft_writes_disabled");
    assert.equal(store.addFile("owner", draft.id, { purpose: "gallery", expected_revision: 1, operation_id: "b" }, { name: "x.png", type: "image/png", size: 1 }).body.code, "draft_writes_disabled");
    assert.equal(store.remove("owner", draft.id, { expected_revision: 1, operation_id: "c" }).status, 204);
  });

  test("a failed write is not remembered, so the same operation can apply after a reload", () => {
    const store = new DraftStore({ enabled: true });
    const draft = store.start("owner", { plate: CAR_FOR_SALE.plate, operation_id: "start" }).body;
    assert.equal(store.change("owner", draft.id, { expected_revision: 5, operation_id: "op" }).status, 409);
    assert.equal(store.change("owner", draft.id, { expected_revision: 1, operation_id: "op", mileage: 90000 }).body.terms.mileage, 90000);
  });

  test("the gallery order must name every gallery photo once", () => {
    const store = new DraftStore({ enabled: true });
    const draft = store.start("owner", { plate: CAR_FOR_SALE.plate, operation_id: "start" }).body;
    const first = store.addFile("owner", draft.id, { purpose: "gallery", expected_revision: 1, operation_id: "f1" }, { name: "a.png", type: "image/png", size: 1 }).body;
    const second = store.addFile("owner", draft.id, { purpose: "gallery", expected_revision: 2, operation_id: "f2" }, { name: "b.png", type: "image/png", size: 1 }).body;
    assert.equal(store.change("owner", draft.id, { expected_revision: 3, operation_id: "bad", gallery_order: [first.file.id] }).status, 422);
    const ordered = store.change("owner", draft.id, { expected_revision: 3, operation_id: "ok", gallery_order: [second.file.id, first.file.id] }).body;
    assert.deepEqual(ordered.files.map((file) => [file.original_filename, file.position]), [["a.png", 1], ["b.png", 0]]);
  });

  test("evidence cannot be a gallery photo", () => {
    const store = new DraftStore({ enabled: true });
    const draft = store.start("owner", { plate: CAR_FOR_SALE.plate, operation_id: "start" }).body;
    const refused = store.addFile("owner", draft.id, { purpose: "gallery", expected_revision: 1, operation_id: "pdf" }, { name: "licence-scan.pdf", type: "application/pdf", size: 1 });
    assert.equal(refused.status, 415);
  });
});
