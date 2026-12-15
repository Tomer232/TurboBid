import { expect, test, type Page } from "@playwright/test";
import { CAR_FOR_SALE, GALLERY_PHOTOS, MILESTONE_TARGETS_S, PRESENTER, SCRIPT, VISIBLE_CARS } from "./fixtures.mjs";
import {
  callsTo,
  demoCalls,
  expectBrowserCallsLogged,
  expectCarAnswer,
  holdRequests,
  installClock,
  resetDemo,
  saveRunLog,
  sendAndMeasure,
  sendBidWords,
  signUpThroughApi,
  Timeline,
  watchBrowserCalls,
} from "./journey";
import { ui } from "./ui";

// 065K K1, K2: the whole Hebrew demo in one uninterrupted run against the mocks. A signed-in
// presenter sells the registry's Mazda from the chat (price asked while the registry answers,
// photos only, km typed), edits the card in chat (lower price, safety first), publishes it and
// waits for live; then Buy, a student search, a
// question about the blue car on screen, a question naming another car, and a bid on "it"
// that is sent only after the confirmation. Desktop, Hebrew, right to left.

const FEEDBACK_BUDGET_MS = 150;
const DRAFT = /^\/api\/v1\/sell\/drafts\/[^/]+$/;

async function presenterSession(page: Page): Promise<{ id: string; cookie: string }> {
  const me = await page.request.get("/api/listing/users/me");
  expect(me.status()).toBe(200);
  const user = await me.json();
  expect(user.display_name).toBe(PRESENTER.display_name);
  const session = (await page.context().cookies()).find((cookie) => cookie.name === "tb_session");
  if (!session?.value) throw new Error("Missing presenter session");
  return { id: user.id, cookie: session.value };
}

async function attachFiles(page: Page, files: { name: string; mimeType: string; buffer: Buffer }[]) {
  const chooser = page.waitForEvent("filechooser");
  await ui.attach(page).click();
  await (await chooser).setFiles(files);
}

test("065K K1 @drafts-on: Hebrew sale to live, then Buy, a student search, two visible-car questions and a confirmed pronoun bid", async ({ page, request }, testInfo) => {
  test.setTimeout(MILESTONE_TARGETS_S.ceiling * 1000);
  const state = await resetDemo(request);
  expect(state.drafts_enabled).toBe(true);
  expect(state.gallery_review_enabled, "A fresh gallery needs review before publication").toBe(true);
  const { blueToyota, mitsubishi } = state.visible;
  await installClock(page, state);
  await page.setViewportSize({ width: 1440, height: 900 });
  const seen = watchBrowserCalls(page);
  await signUpThroughApi(page, PRESENTER);
  const seller = await presenterSession(page);
  await page.goto("/he");
  const feedback: Record<string, number> = {};
  const timeline = new Timeline();

  // 065B B1: the price question comes while the registry lookup is still out.
  const lookup = holdRequests(page, `**/api/listing/registry/plates/${CAR_FOR_SALE.plate}`);
  feedback.sell = await sendAndMeasure(page, SCRIPT.sell);
  await expect(ui.pricePrompt(page)).toBeVisible();
  await expect.poll(lookup.count).toBe(1);
  feedback.price = await sendAndMeasure(page, SCRIPT.price);
  await lookup.release();
  await expect.poll(async () => callsTo(await demoCalls(request), "PATCH", DRAFT).some((call) => call.json?.starting_price === CAR_FOR_SALE.startingPrice)).toBe(true);

  // 065D D1: photos alone; one km question once they settle, and no question about papers.
  await attachFiles(page, GALLERY_PHOTOS);
  await expect(ui.kmPrompt(page)).toHaveCount(1);
  feedback.km = await sendAndMeasure(page, SCRIPT.km);
  await expect.poll(async () => callsTo(await demoCalls(request), "PATCH", DRAFT).some((call) => call.json?.mileage === CAR_FOR_SALE.typedKm)).toBe(true);
  await expect(ui.kmPrompt(page)).toHaveCount(1);

  // 065E E1: one card; a chat edit lowers the opening price and rewrites the copy, on the same
  // card, saved as one revisioned change before anything is converted or submitted.
  await expect(ui.draftCard(page)).toHaveCount(1);
  await expect(ui.draftCard(page)).toContainText("84,000");
  await expect(ui.draftCard(page)).toContainText("45,000");
  const textsBeforeEdit = callsTo(await demoCalls(request), "POST", /\/listings\/text$/).length;
  feedback.edit = await sendAndMeasure(page, SCRIPT.edit);
  await expect(ui.draftCard(page)).toContainText("42,000");
  await expect(ui.draftCard(page)).not.toContainText("45,000");
  await expect(ui.draftCard(page)).toHaveCount(1);
  let calls = await demoCalls(request);
  expect(callsTo(calls, "POST", /\/listings\/text$/).length).toBe(textsBeforeEdit + 1);
  const pricePatches = callsTo(calls, "PATCH", DRAFT).filter((call) => call.json?.starting_price !== undefined);
  expect(pricePatches.map((call) => [call.json?.starting_price, call.status])).toEqual([
    [CAR_FOR_SALE.startingPrice, 200],
    [CAR_FOR_SALE.editedPrice, 200],
  ]);

  const edit = callsTo(calls, "POST", /\/listings\/text$/).at(-1)!;
  expect(edit.json?.edit).toMatchObject({ instruction: expect.stringContaining("בטיחות"), current: { title: expect.any(Object), description: expect.any(Object) } });
  expect(pricePatches[1].json?.description).toMatchObject({ he: expect.stringContaining("בטיחות") });
  await expect.poll(() => ui.draftCard(page).locator("img").first().evaluate((image: HTMLImageElement) => image.naturalWidth)).toBeGreaterThan(0);

  // 065E E2: nothing is converted or submitted before the click.
  await expect(ui.publish(page)).toBeEnabled();
  expect(callsTo(calls, "POST", /\/complete$/)).toHaveLength(0);
  expect(callsTo(calls, "POST", /\/submit$/)).toHaveLength(0);
  expect(callsTo(calls, "POST", /^\/api\/v1\/listings$/)).toHaveLength(0);
  await ui.publish(page).click();
  await expect(ui.checkingStatus(page)).toBeVisible();
  await expect.poll(async () => callsTo(await demoCalls(request), "POST", /\/submit$/).length).toBe(1);
  calls = await demoCalls(request);
  const listingId = callsTo(calls, "POST", /\/submit$/)[0].path.split("/")[4];
  await expect(ui.liveStatus(page)).toBeVisible();
  await expect(ui.openListing(page, listingId)).toBeVisible();
  timeline.mark("live");
  const published = await (await page.request.get(`/api/listing/listings/${listingId}`)).json();
  expect([published.starting_price, published.mileage, published.status]).toEqual([CAR_FOR_SALE.editedPrice, CAR_FOR_SALE.typedKm, "live"]);
  expect(published.seller.id).toBe(seller.id);
  const lastPricePatch = pricePatches.at(-1)!;

  // The sale's writes, once each and in order: start, terms, four photos, km, convert, submit.
  calls = await demoCalls(request);
  const starts = callsTo(calls, "POST", /^\/api\/v1\/sell\/drafts$/);
  const uploads = callsTo(calls, "POST", /\/sell\/drafts\/[^/]+\/files$/);
  const completes = callsTo(calls, "POST", /\/complete$/);
  const submits = callsTo(calls, "POST", /\/submit$/);
  expect(starts.map((call) => call.status)).toEqual([201]);
  expect(uploads.map((call) => [call.upload?.purpose, call.status])).toEqual(GALLERY_PHOTOS.map(() => ["gallery", 201]));
  expect(completes.map((call) => call.status)).toEqual([201]);
  expect(submits.map((call) => call.status)).toEqual([202]);
  expect(starts[0].seq).toBeLessThan(uploads[0].seq);
  expect(lastPricePatch.seq).toBeLessThan(completes[0].seq);
  expect(uploads.at(-1)!.seq).toBeLessThan(completes[0].seq);
  expect(completes[0].seq).toBeLessThan(submits[0].seq);
  expect(callsTo(calls, "POST", /^\/api\/v1\/listings$/)).toHaveLength(0);

  // Buy, then a student search: one find, and the visible cars on screen.
  await ui.buy(page).click();
  await expect(page).toHaveURL("/he");
  const search = page.waitForResponse((response) =>
    response.request().method() === "POST" && new URL(response.url()).pathname === "/api/listing/listings/find");
  feedback.search = await sendAndMeasure(page, SCRIPT.studentSearch);
  const results = await search;
  expect(results.status()).toBe(200);
  const { results: matches } = await results.json();
  expect(matches.map(({ listing }: { listing: { id: string } }) => listing.id)).toEqual([blueToyota, mitsubishi]);
  await expect(ui.cards(page, blueToyota).first()).toBeVisible();
  const targetCards = ui.cards(page, mitsubishi);
  await expect(targetCards.first()).toBeVisible();
  timeline.mark("results");
  const finds = callsTo(await demoCalls(request), "POST", /\/listings\/find$/);
  // Spec 024: Find classifies the opening sale before the single buyer search.
  expect(finds.map((call) => [call.json?.text, call.status])).toEqual([[SCRIPT.sell, 200], [SCRIPT.studentSearch, 200]]);
  expect(finds[0].seq).toBeLessThan(starts[0].seq);
  expect(finds[1].seq).toBeGreaterThan(submits[0].seq);

  // DJ-5–7: wait for each answer to settle before changing the subject.
  feedback.visibleQuestion = await sendAndMeasure(page, SCRIPT.visibleQuestion);
  await expectCarAnswer(page, SCRIPT.visibleQuestion, blueToyota, VISIBLE_CARS.blueToyota.car.commercial_name);
  feedback.otherCar = await sendAndMeasure(page, SCRIPT.otherCarQuestion);
  const target = VISIBLE_CARS.mitsubishi.car;
  await expectCarAnswer(page, SCRIPT.otherCarQuestion, mitsubishi, target.commercial_name);
  timeline.mark("questions");
  const questions = callsTo(await demoCalls(request), "POST", /\/questions$/);
  expect(questions.map(({ path, json, status }) => [path, json, status])).toEqual([
    [`/api/v1/listings/${blueToyota}/questions`, { text: SCRIPT.visibleQuestion, accept_auction: true }, 201],
    [`/api/v1/listings/${mitsubishi}/questions`, { text: SCRIPT.otherCarQuestion, accept_auction: true }, 201],
  ]);
  expect(questions[0].seq).toBeGreaterThan(finds[1].seq);

  // DJ-8–9: the pronoun must carry the second car all the way through confirmation.
  feedback.bid = await sendBidWords(page, SCRIPT.pronounBid, "ask");
  await expect(ui.bidAmountPrompt(page)).toHaveCount(1);
  const ask = page.getByTestId("chat-bid-ask");
  await expect(ask.getByTestId("chat-bid-car")).toContainText(target.commercial_name);
  feedback.amount = await sendBidWords(page, SCRIPT.bidAmount, "confirm");
  const confirmation = ui.bidConfirmation(page);
  const car = confirmation.getByTestId("chat-bid-car");
  await expect(car).toContainText(target.make_en);
  await expect(car).toContainText(target.commercial_name);
  await expect(car).toContainText(String(target.year));
  await expect(ui.bidConfirmedAmount(page)).toContainText(SCRIPT.bidAmount);
  await expect(ask).toHaveCount(0);
  const targetPath = `/api/listing/listings/${mitsubishi}`;
  const before = await (await page.request.get(targetPath)).json();
  expect(before.seller.id).not.toBe(seller.id);
  expect(before.minimum_bid).toBeLessThanOrEqual(39000);
  const cardCount = await targetCards.count();
  expect(cardCount).toBeGreaterThan(0);
  expect(callsTo(await demoCalls(request), "POST", /\/bids$/)).toHaveLength(0);
  await ui.confirmBid(confirmation).click();
  await expect(ui.bidPlaced(page)).toBeVisible();
  await expect(ui.bidPlaced(page)).toContainText(SCRIPT.bidAmount);
  await expect(targetCards).toHaveCount(cardCount);
  await expect(targetCards).toContainText(Array<string>(cardCount).fill(SCRIPT.bidAmount));
  timeline.mark("bid");

  const after = await (await page.request.get(targetPath)).json();
  expect([after.current_price, after.bid_count]).toEqual([39000, before.bid_count + 1]);
  await expect(page).toHaveURL("/he");
  const buyer = await presenterSession(page);
  expect(buyer.id).toBe(seller.id);
  expect(buyer.cookie === seller.cookie, "same session throughout").toBe(true);
  calls = await demoCalls(request);
  expect(callsTo(calls, "POST", /^\/api\/v1\/sessions/)).toHaveLength(0);
  expect(callsTo(calls, "POST", /\/listings\/find$/)).toEqual(finds);
  expect(callsTo(calls, "POST", /\/questions$/)).toHaveLength(2);
  const bids = callsTo(calls, "POST", /\/bids$/);
  expect(bids.map((call) => [call.path, call.json, call.status])).toEqual([[`/api/v1/listings/${mitsubishi}/bids`, { amount: 39000 }, 201]]);
  expect(bids[0].seq).toBeGreaterThan(questions[1].seq);
  await saveRunLog(testInfo, { drafts_enabled: state.drafts_enabled, gallery_review_enabled: state.gallery_review_enabled, timeline: timeline.marks, feedback_ms: feedback, calls });
  timeline.expectWithinTargets();
  for (const [step, ms] of Object.entries(feedback)) expect(ms, step).toBeLessThanOrEqual(FEEDBACK_BUDGET_MS);
  expectBrowserCallsLogged(seen, calls);
  const browserIds = seen.map((response) => response.requestId);
  for (const call of [...starts, ...uploads, ...completes, ...submits, ...finds, ...questions, ...bids]) {
    expect(browserIds, call.path).toContain(call.request_id);
  }
});
