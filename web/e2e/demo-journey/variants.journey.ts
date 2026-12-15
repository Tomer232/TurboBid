import { expect, test, type Page } from "@playwright/test";
import { CAR_FOR_SALE, GALLERY_PHOTOS, LICENCE, METER_PHOTO, PRESENTER, SCRIPT, VISIBLE_CARS } from "./fixtures.mjs";
import { callsTo, demoCalls, expectCarAnswer, installClock, resetDemo, saveRunLog, sendAndMeasure, signUpThroughApi } from "./journey";
import { ui } from "./ui";

// 065K: the two short variants of the demo. One selection holding photos, the licence and the
// meter, in mixed order, needs no km question; and a question typed on the untouched home
// page, before any search or click, reaches the blue car it describes.

const DRAFT = /^\/api\/v1\/sell\/drafts\/[^/]+$/;

async function attachFiles(page: Page, files: { name: string; mimeType: string; buffer: Buffer }[]) {
  const chooser = page.waitForEvent("filechooser");
  await ui.attach(page).click();
  await (await chooser).setFiles(files);
}

test("065K variant @drafts-on: photos, licence and meter in one selection set the km from the meter and ask nothing more", async ({ page, request }, testInfo) => {
  const state = await resetDemo(request);
  await installClock(page, state);
  await signUpThroughApi(page, PRESENTER);
  await page.goto("/he");
  await sendAndMeasure(page, SCRIPT.sell);
  await expect(ui.pricePrompt(page)).toBeVisible();
  await sendAndMeasure(page, SCRIPT.price);

  const [front, rear, interior, dashboard] = GALLERY_PHOTOS;
  await attachFiles(page, [rear, METER_PHOTO, front, LICENCE, interior, dashboard]);
  await expect(ui.publish(page)).toBeEnabled();
  await expect(ui.draftCard(page)).toContainText("84,250");
  await expect(ui.kmPrompt(page)).toHaveCount(0);

  const calls = await demoCalls(request);
  const uploads = callsTo(calls, "POST", /\/files$/).filter((call) => call.status === 201);
  const purposeOf = (name: string) => uploads.find((call) => call.upload?.filename === name)?.upload?.purpose;
  expect(uploads).toHaveLength(6);
  expect([front, rear, interior, dashboard].map((file) => purposeOf(file.name))).toEqual(["gallery", "gallery", "gallery", "gallery"]);
  expect(purposeOf(LICENCE.name)).toBe("document");
  expect(purposeOf(METER_PHOTO.name)).toBe("odometer");
  expect(callsTo(calls, "POST", /\/inspect-file$/)).toHaveLength(6);

  // The km comes from the meter only after its upload succeeded, and the cover is the front.
  const meterUpload = uploads.find((call) => call.upload?.purpose === "odometer")!;
  const kmPatch = callsTo(calls, "PATCH", DRAFT).find((call) => call.json?.mileage === CAR_FOR_SALE.meterKm);
  expect(kmPatch?.seq).toBeGreaterThan(meterUpload.seq);
  const order = callsTo(calls, "PATCH", DRAFT).findLast((call) => Array.isArray(call.json?.gallery_order));
  const frontId = uploads.find((call) => call.upload?.filename === front.name)!.upload!.file_id;
  expect((order?.json?.gallery_order as string[])[0]).toBe(frontId);
  expect(callsTo(calls, "POST", /\/complete$/)).toHaveLength(0);
  await saveRunLog(testInfo, { calls });
});

test("065K variant @drafts-on: a first-turn question on the untouched home page reaches the blue car on screen", async ({ page, request }, testInfo) => {
  const state = await resetDemo(request);
  const { blueToyota } = state.visible;
  await installClock(page, state);
  await signUpThroughApi(page, PRESENTER);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/he");
  // The demo inventory puts the blue car first, so it is on screen without a scroll or a click.
  await expect(ui.cards(page, blueToyota).first()).toBeInViewport({ ratio: 0.5 });

  const feedback = await sendAndMeasure(page, SCRIPT.firstTurnQuestion);
  await expectCarAnswer(page, SCRIPT.firstTurnQuestion, blueToyota, VISIBLE_CARS.blueToyota.car.commercial_name);
  await expect.poll(async () => callsTo(await demoCalls(request), "POST", /\/questions$/).map((call) => call.path)).toEqual([
    `/api/v1/listings/${blueToyota}/questions`,
  ]);
  const calls = await demoCalls(request);
  expect(callsTo(calls, "POST", /\/listings\/find$/)).toHaveLength(0);
  expect(callsTo(calls, "POST", /\/bids$/)).toHaveLength(0);
  expect(callsTo(calls, "POST", /^\/api\/v1\/sell\//)).toHaveLength(0);
  await expect(page).toHaveURL("/he");
  expect(feedback).toBeLessThanOrEqual(150);
  await saveRunLog(testInfo, { feedback_ms: { question: feedback }, calls });
});
