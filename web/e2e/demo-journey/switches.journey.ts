import { randomUUID } from "node:crypto";
import { expect, test, type Page } from "@playwright/test";
import { CAR_FOR_SALE, GALLERY_PHOTOS, PRESENTER, SCRIPT } from "./fixtures.mjs";
import { callsTo, demoCalls, installClock, resetDemo, saveRunLog, sendAndMeasure, signUpThroughApi, switchDrafts } from "./journey";
import { ui } from "./ui";

// 065K: the configuration around the demo. With SELLER_DRAFTS_ENABLED off in both the web and
// listing servers (the default, and the rollback after a restart) a sale writes and inspects
// nothing and the legacy sell form works; a draft saved before the switch went off stays its
// owner's and readable but takes no change. With drafts and the photo review on, publishing
// waits for the review and creates one auction.

const DRAFT_WRITES = [
  ["PATCH", /^\/api\/v1\/sell\/drafts\/[^/]+$/],
  ["POST", /\/sell\/drafts\/[^/]+\/files$/],
  ["POST", /\/complete$/],
] as const;

async function attachFiles(page: Page, files: { name: string; mimeType: string; buffer: Buffer }[]) {
  const chooser = page.waitForEvent("filechooser");
  await ui.attach(page).click();
  await (await chooser).setFiles(files);
}

test("065K switch off @drafts-off: a sale in chat writes no draft, claims no save, and the legacy form still opens", async ({ page, request }, testInfo) => {
  const state = await resetDemo(request);
  expect(state.drafts_enabled).toBe(false);
  await installClock(page, state);
  await signUpThroughApi(page, PRESENTER);
  await page.goto("/he");
  await sendAndMeasure(page, SCRIPT.sell);
  await expect(ui.legacyPricePrompt(page)).toBeVisible();
  await sendAndMeasure(page, SCRIPT.price);

  const calls = await demoCalls(request);
  expect(callsTo(calls, "POST", /^\/api\/v1\/sell\/drafts$/).every((call) => call.status === 409)).toBe(true);
  for (const [method, path] of DRAFT_WRITES) expect(callsTo(calls, method, path)).toHaveLength(0);
  expect(callsTo(calls, "POST", /\/inspect-file$/)).toHaveLength(0);
  await expect(ui.publish(page)).toHaveCount(0);

  await page.goto("/he/sell");
  await expect(page.locator("main h1")).toBeVisible();
  await expect(page.locator('main form input[name="plate"]')).toBeVisible();
  await saveRunLog(testInfo, { calls });
});

test("065K rollback @drafts-off: a draft saved before the switch went off resumes for its owner and takes no change", async ({ page, request }, testInfo) => {
  // Before the rollback: the presenter's draft, saved through the API while drafts were on.
  const state = await resetDemo(request, { draftsEnabled: true });
  await installClock(page, state);
  await signUpThroughApi(page, PRESENTER);
  const started = await page.request.post("/api/listing/sell/drafts", { data: { plate: CAR_FOR_SALE.plate, operation_id: randomUUID() } });
  expect(started.status()).toBe(201);
  const draft = await started.json();
  const priced = await page.request.patch(`/api/listing/sell/drafts/${draft.id}`, {
    data: { expected_revision: draft.revision, operation_id: randomUUID(), starting_price: CAR_FOR_SALE.startingPrice },
  });
  expect(priced.status()).toBe(200);

  // The rollback: both servers now run with the switch off (this run's setting).
  await switchDrafts(request, false);
  const switchedAt = (await demoCalls(request)).length;
  await page.goto("/he");
  await sendAndMeasure(page, SCRIPT.sell);
  await expect(ui.legacyPricePrompt(page)).toBeVisible();
  await expect(ui.publish(page)).toHaveCount(0);
  const saved = await page.request.get(`/api/listing/sell/drafts/${draft.id}`);
  expect(saved.status()).toBe(200);
  expect((await saved.json()).terms.starting_price).toBe(CAR_FOR_SALE.startingPrice);

  // Every draft write after the switch was refused; reads still answered.
  const calls = await demoCalls(request);
  const writesAfter = calls.filter((call) => call.seq > switchedAt && call.method !== "GET" && call.path.startsWith("/api/v1/sell/drafts"));
  expect(writesAfter.map((call) => call.status).filter((status) => status !== 409)).toEqual([]);
  await saveRunLog(testInfo, { calls });
});

test("065K gallery review on @drafts-on: publishing waits for the photo review and creates one auction", async ({ page, request }, testInfo) => {
  const state = await resetDemo(request);
  expect(state.gallery_review_enabled).toBe(true);
  expect(state.drafts_enabled).toBe(true);
  await installClock(page, state);
  await signUpThroughApi(page, PRESENTER);
  await page.goto("/he");
  await sendAndMeasure(page, SCRIPT.sell);
  await sendAndMeasure(page, SCRIPT.price);
  await attachFiles(page, GALLERY_PHOTOS);
  await expect(ui.kmPrompt(page)).toHaveCount(1);
  await sendAndMeasure(page, SCRIPT.km);
  await expect(ui.publish(page)).toBeEnabled({ timeout: 10000 });
  const before = await demoCalls(request);
  expect(before.some((call) => call.gallery_status === "reviewing")).toBe(true);
  expect(before.some((call) => call.gallery_status === "accepted")).toBe(true);
  expect(callsTo(before, "POST", /\/(complete|submit)$/)).toHaveLength(0);
  await ui.publish(page).click();

  await expect.poll(async () => callsTo(await demoCalls(request), "POST", /\/submit$/).filter((call) => call.status === 202).length).toBe(1);
  const calls = await demoCalls(request);
  expect(callsTo(calls, "POST", /\/complete$/).filter((call) => call.status === 201)).toHaveLength(1);
  const listingId = callsTo(calls, "POST", /\/submit$/).find((call) => call.status === 202)!.path.split("/")[4];
  await expect(ui.openListing(page, listingId)).toBeVisible();
  const listing = await (await page.request.get(`/api/listing/listings/${listingId}`)).json();
  expect([listing.status, listing.gallery_review.ready]).toEqual(["live", true]);
  await saveRunLog(testInfo, { gallery_review_enabled: true, calls });
});

test("065K gallery review off @drafts-on: a fresh gallery cannot publish", async ({ page, request }, testInfo) => {
  const state = await resetDemo(request, { galleryReview: false });
  expect([state.drafts_enabled, state.gallery_review_enabled]).toEqual([true, false]);
  await installClock(page, state);
  await signUpThroughApi(page, PRESENTER);
  await page.goto("/he");
  await sendAndMeasure(page, SCRIPT.sell);
  await expect(ui.pricePrompt(page)).toBeVisible();
  await sendAndMeasure(page, SCRIPT.price);
  await attachFiles(page, GALLERY_PHOTOS);
  await expect(ui.kmPrompt(page)).toHaveCount(1);
  await sendAndMeasure(page, SCRIPT.km);
  await expect(ui.draftCard(page)).toContainText("84,000");
  await expect(ui.photoAttention(page)).toBeVisible();
  await expect(ui.publish(page)).toBeDisabled();
  const calls = await demoCalls(request);
  expect(calls.some((call) => call.gallery_status === "unavailable")).toBe(true);
  expect(callsTo(calls, "POST", /\/(complete|submit)$/)).toHaveLength(0);
  await saveRunLog(testInfo, { gallery_review_enabled: false, calls });
});
