import { expect, test, type Page } from "@playwright/test";
import { readCatalogue } from "../../scripts/check-catalogues.mjs";
import {
  FAMILY_CHIP,
  FAMILY_ORDER,
  FAMILY_TOTAL,
  FAMILY_WHY,
  familyAnswer,
  familyCardId,
  HYBRID_TOTAL,
  hybridAnswer,
  OWN_CAR,
  SORT_CHIP,
  SPORTS,
  sportsAnswer,
  WORDS,
} from "./signed-in-search.fixtures.mjs";
import { GALLERY_PHOTOS, PRESENTER, VISIBLE_CARS } from "./fixtures.mjs";
import { callsTo, demoCalls, installClock, resetDemo, saveRunLog, sendAndMeasure, sendBidWords, signUpThroughApi } from "./journey";
import { ui } from "./ui";

// 065T (Q-11, Q-11.a, Q-12, Q-14, DJ-5, W-1): the 065K rehearsal's buyer half for a signed-in seller who turns buyer (tomer232, a mock
// identity). T1 and T2 answer Find in the page with 065P-shaped answers that are already ordered:
// they prove what the web shows, keeps and sends, never how listing-service ranks (065P and 065Q
// test that). T3 uses the demo mock's student search and real mock bids. Hebrew right to left,
// with English left to right for T1.

const FEEDBACK_BUDGET_MS = 150;
const FIND = "**/api/listing/listings/find";

type FindAnswer = Record<string, unknown>;
type Language = "he" | "en";

/** One card of the mock's live inventory, the template every fixture card is cloned from. */
async function liveCardTemplate(page: Page): Promise<Record<string, unknown>> {
  const listings = await (await page.request.get("/api/listing/listings?status=live&page_size=1")).json();
  return listings.items[0];
}

/** Answers each find whose words `answerFor` knows, records every find's body, and lets the
 * others reach the mock. */
async function answerFinds(page: Page, answerFor: (text: string) => FindAnswer | null): Promise<{ text: string }[]> {
  const sent: { text: string }[] = [];
  await page.route(FIND, async (route) => {
    const body = route.request().postDataJSON();
    sent.push(body);
    const answer = answerFor(String(body.text));
    if (answer) await route.fulfill({ json: answer });
    else await route.fallback();
  });
  return sent;
}

/** Signs up and starts where a seller works, then turns buyer through the header's Buy. */
async function sellerTurnsBuyer(page: Page, locale: Language): Promise<void> {
  await signUpThroughApi(page, { ...PRESENTER, locale });
  await page.goto(`/${locale}/me/listings`);
  await expect(page.locator("header").getByRole("button", { name: "tomer232" })).toBeVisible();
  await page.locator("header").getByRole("link", { name: (readCatalogue(locale).header as Record<string, string>).buy }).click();
  await expect(page).toHaveURL(`/${locale}`);
}

/** The removable chips over the results, by filter key. */
function resultChips(page: Page, filter?: string) {
  const chips = page.locator(filter ? `li[data-filter="${filter}"]` : "li[data-filter]");
  return chips.filter({ has: page.getByRole("button") });
}

/** The conversation's understood chips, by filter key. */
function understoodChips(page: Page, filter: string) {
  return ui.conversation(page).locator(`[data-understood] [data-filter="${filter}"]`);
}

/** The listing IDs of the result cards, in the order shown, under the heading naming `count`. */
async function shownOrder(page: Page, count?: number): Promise<string[]> {
  const list = count === undefined ? page.locator("ul[aria-labelledby]").filter({ has: page.locator("article") }) : page.getByRole("list", { name: new RegExp(`\\b${count}\\b`) });
  await expect(list).toBeVisible();
  const links = await list.locator("article h3 a").evaluateAll((anchors) => anchors.map((anchor) => anchor.getAttribute("href") ?? ""));
  return links.map((href) => href.split("/").at(-1)!);
}

function idsOf(answer: FindAnswer): string[] {
  return (answer.results as { listing: { id: string } }[]).map(({ listing }) => listing.id);
}

/** T1 in one language: the first submission opens the split view; chips, both counts, five
 * cards, clean names, badges and the notice "!" agree. Answers the order shown. */
async function hybridSearch(page: Page, language: Language, answer: ReturnType<typeof hybridAnswer>): Promise<{ order: string[]; feedbackMs: number }> {
  const feedbackMs = await sendAndMeasure(page, WORDS.hybrid[language]);
  await expect(ui.conversation(page)).toBeVisible();
  await expect(page).toHaveURL(`/${language}`);

  // Applied chips: the price cap and hybrid, nothing else, in both panels.
  await expect(resultChips(page)).toHaveCount(2);
  await expect(resultChips(page, "max_price")).toContainText("60,000");
  const fuel = language === "he" ? "היברידי" : "Hybrid";
  await expect(resultChips(page, "fuel")).toContainText(fuel);
  await expect(understoodChips(page, "max_price")).toContainText("60,000");
  await expect(understoodChips(page, "fuel")).toContainText(fuel);

  // 37 eligible and five shown, the same in the results and the conversation.
  for (const { listing } of [...answer.results, ...answer.more]) {
    expect(listing.car.fuel).toBe("hybrid_petrol");
    expect(listing.starting_price).toBeLessThanOrEqual(60000);
  }
  const order = await shownOrder(page, HYBRID_TOTAL);
  expect(order).toEqual(idsOf(answer));
  await expect.soft(ui.turns(page).last()).toContainText(/\b37\b/, { timeout: 1000 });
  await expect(ui.turns(page).last()).toContainText(/\b5\b/);
  const more = page.getByRole("button", { name: new RegExp(`\\b${HYBRID_TOTAL - 5}\\b`) });
  await expect(more).toBeVisible();

  // Compact clean names, the badges, the notice "!" on the first card, the lower level on the third.
  const results = answer.results;
  for (const { listing } of results) {
    const card = ui.cards(page, listing.id).first();
    await expect(card.locator("h3[data-car-identity]")).toHaveText(listing.title[language]);
    await expect(card.locator("h3[data-car-identity]")).not.toContainText(/undefined|null|\s{2}/);
    await expect(card.locator("[data-badge-mark]")).toHaveCount(2);
    await expect(card).toContainText(listing.starting_price.toLocaleString("en-US"));
  }
  await expect(ui.cards(page, results[0].listing.id).first().locator("[data-badge-mark] span[aria-hidden='true']", { hasText: /^!$/ })).toHaveCount(1);
  await expect(ui.cards(page, results[2].listing.id).first().locator("[data-badge-mark='seller']")).toHaveAttribute("data-colour", "yellow");
  await more.click();
  const all = await shownOrder(page, HYBRID_TOTAL);
  expect(all).toHaveLength(HYBRID_TOTAL);
  expect(all).toEqual([...results, ...answer.more].map(({ listing }) => listing.id));
  return { order: all, feedbackMs };
}

test("065T T1 @drafts-on: a signed-in seller's hybrid search matches a guest's, 37 eligible and five shown in both panels", async ({ browser, page, request }, testInfo) => {
  const state = await resetDemo(request);
  const answer = hybridAnswer(await liveCardTemplate(page), "he");
  const answerHybrid = (text: string) => (text === WORDS.hybrid.he ? answer : null);

  // A guest in a browser of their own, so the signed-in search starts fresh rather than refining it.
  const guestContext = await browser.newContext({ baseURL: testInfo.project.use.baseURL, locale: "he-IL", viewport: { width: 1440, height: 900 } });
  const guestPage = await guestContext.newPage();
  await installClock(guestPage, state);
  const guestFinds = await answerFinds(guestPage, answerHybrid);
  await guestPage.goto("/he");
  await expect(guestPage.locator("html")).toHaveAttribute("dir", "rtl");
  const guest = await hybridSearch(guestPage, "he", answer);
  await guestContext.close();

  await installClock(page, state);
  await page.setViewportSize({ width: 1440, height: 900 });
  const finds = await answerFinds(page, answerHybrid);
  await sellerTurnsBuyer(page, "he");
  const signedIn = await hybridSearch(page, "he", answer);

  // The same words send the same request with or without an account, and show the same cars.
  expect(finds).toEqual(guestFinds);
  expect(finds).toEqual([{ text: WORDS.hybrid.he }]);
  expect(signedIn.order).toEqual(guest.order);
  for (const ms of [guest.feedbackMs, signedIn.feedbackMs]) expect(ms).toBeLessThanOrEqual(FEEDBACK_BUDGET_MS);
  await saveRunLog(testInfo, { feedback_ms: { guest: guest.feedbackMs, signed_in: signedIn.feedbackMs }, finds });
});

test("065T T1 @drafts-on: English parity, left to right, for the same hybrid search", async ({ page, request }, testInfo) => {
  const state = await resetDemo(request);
  await installClock(page, state);
  await page.setViewportSize({ width: 1440, height: 900 });
  const answer = hybridAnswer(await liveCardTemplate(page), "en");
  const finds = await answerFinds(page, (text) => (text === WORDS.hybrid.en ? answer : null));

  await sellerTurnsBuyer(page, "en");
  await expect(page.locator("html")).toHaveAttribute("dir", "ltr");
  const { feedbackMs } = await hybridSearch(page, "en", answer);
  expect(finds).toEqual([{ text: WORDS.hybrid.en }]);
  expect(feedbackMs).toBeLessThanOrEqual(FEEDBACK_BUDGET_MS);
  await saveRunLog(testInfo, { feedback_ms: { search: feedbackMs }, finds });
});

test("065T T2 @drafts-on: cheapest family car, body and door evidence, tie and removal of sort", async ({ page, request }, testInfo) => {
  const state = await resetDemo(request);
  await installClock(page, state);
  await page.setViewportSize({ width: 1440, height: 900 });
  const template = await liveCardTemplate(page);
  const finds = await answerFinds(page, (text) => {
    if (text === WORDS.cheapestFamily.he) return familyAnswer(template, "he", { sorted: true });
    // Removing the sort chip searches the chips left, in words the web writes itself.
    return text.includes(FAMILY_CHIP.he) && !text.includes(SORT_CHIP.he) ? familyAnswer(template, "he", { sorted: false }) : null;
  });
  await sellerTurnsBuyer(page, "he");

  // Cheapest first among 240: the winner past the old 200 cap, then the tie in the server's
  // order, then the cheaper yellow car before the dearer green one.
  const family = await sendAndMeasure(page, WORDS.cheapestFamily.he);
  await expect.poll(() => finds).toEqual([{ text: WORDS.cheapestFamily.he }]);
  await expect.soft(page.getByRole("heading", { level: 1 })).toContainText(String(FAMILY_TOTAL), { timeout: 1000 });
  expect(await shownOrder(page)).toEqual(FAMILY_ORDER.map((_, index) => familyCardId(index)));
  await expect.soft(ui.turns(page).last()).toContainText(String(FAMILY_TOTAL), { timeout: 1000 });
  await expect(resultChips(page, "sort")).toHaveCount(1);
  await expect(resultChips(page, "sort")).toContainText(SORT_CHIP.he);
  await expect(understoodChips(page, "sort")).toHaveCount(1);
  // S3 combines the applied five-seat floor with the family criterion in both panels.
  const familyLabel = "רכב משפחתי, לפחות 5 מושבים";
  await expect(resultChips(page)).toHaveCount(2);
  await expect(resultChips(page, "family")).toHaveText(familyLabel);
  await expect(understoodChips(page, "family")).toHaveText(familyLabel);
  await expect(resultChips(page, "min_seats")).toHaveCount(0);
  await expect(understoodChips(page, "min_seats")).toHaveCount(0);
  for (const [index, car] of FAMILY_ORDER.entries()) {
    const card = ui.cards(page, familyCardId(index)).first();
    await expect(card).toContainText(car.price.toLocaleString("en-US"));
    await expect(card.locator("[data-badge-mark='seller']")).toHaveAttribute("data-colour", car.level === "top" ? "green" : "yellow");
    await expect(card).toContainText((FAMILY_WHY[index] ?? FAMILY_WHY[1]).he);
    await expect(card).not.toContainText(/ס״מ|מ״מ|ליטר|ק״ג/);
  }

  // Removing cheapest first keeps the family condition and drops only the sort.
  await resultChips(page, "sort").getByRole("button").click();
  await expect.poll(() => finds.length).toBe(2);
  expect(finds[1]).toEqual({ text: FAMILY_CHIP.he });
  await expect(resultChips(page, "sort")).toHaveCount(0);
  await expect(resultChips(page)).toHaveCount(1);
  await expect(resultChips(page, "family")).toHaveText(familyLabel);

  expect(await shownOrder(page)).toEqual([4, 3, 1, 2].map(familyCardId));
  expect(finds).toHaveLength(2);

  expect(family).toBeLessThanOrEqual(FEEDBACK_BUDGET_MS);
  await saveRunLog(testInfo, { feedback_ms: { family }, finds });
});

test("065T T2 @drafts-on: equal-badge sports cars, then cheapest first with one sort chip", async ({ page, request }, testInfo) => {
  const state = await resetDemo(request);
  await installClock(page, state);
  await page.setViewportSize({ width: 1440, height: 900 });
  const template = await liveCardTemplate(page);
  const nowCheapest = `${WORDS.sports}\n${WORDS.nowCheapest}`;
  const finds = await answerFinds(page, (text) => {
    if (text === WORDS.sports) return sportsAnswer(template, "he", { sorted: false });
    if (text === nowCheapest) return sportsAnswer(template, "he", { sorted: true });
    return null;
  });
  await sellerTurnsBuyer(page, "he");
  const feedback: Record<string, number> = {};
  feedback.sports = await sendAndMeasure(page, WORDS.sports);
  const sportsIds = idsOf(sportsAnswer(template, "he", { sorted: false }));
  expect(await shownOrder(page, SPORTS.length)).toEqual(sportsIds);
  await expect(resultChips(page, "sort")).toHaveCount(0);
  for (const id of sportsIds) {
    await expect(ui.cards(page, id).first().locator('[data-badge-mark][data-colour="green"]')).toHaveCount(2);
  }
  feedback.nowCheapest = await sendAndMeasure(page, WORDS.nowCheapest);
  await expect.poll(() => finds.at(-1)?.text).toBe(nowCheapest);
  const byPrice = SPORTS.map((car, index) => ({ id: sportsIds[index], price: car.price })).sort((a, b) => a.price - b.price);
  await expect.poll(() => shownOrder(page, SPORTS.length)).toEqual(byPrice.map(({ id }) => id));
  await expect(resultChips(page, "sort")).toHaveCount(1);
  await expect(resultChips(page, "category")).toHaveCount(1);
  expect(finds).toEqual([{ text: WORDS.sports }, { text: nowCheapest }]);

  for (const [step, ms] of Object.entries(feedback)) expect(ms, step).toBeLessThanOrEqual(FEEDBACK_BUDGET_MS);
  await saveRunLog(testInfo, { feedback_ms: feedback, finds });
});

/** The seller's own live car through the legacy API: create, one photo, submit, then the
 * owner's reads that the mock's check needs before it goes live. */
async function publishOwnCar(page: Page): Promise<string> {
  const created = await page.request.post("/api/listing/listings", {
    data: {
      plate: OWN_CAR.plate, mileage: OWN_CAR.mileage, starting_price: OWN_CAR.starting_price, reserve_price: null,
      duration: "7d", custom_ends_at: null, description: {}, title_overrides: null,
    },
  });
  expect(created.status()).toBe(201);
  const { id } = await created.json();
  const listingPath = `/api/listing/listings/${id}`;
  const photo = await page.request.post(`${listingPath}/photos`, { multipart: { file: GALLERY_PHOTOS[0] } });
  expect(photo.status()).toBe(201);
  // The shared mock advances review on owner reads. Submitting before approval returns 409.
  await expect.poll(async () => {
    const detail = await page.request.get(listingPath);
    expect(detail.status()).toBe(200);
    return (await detail.json()).gallery_review.ready;
  }).toBe(true);
  expect((await page.request.post(`${listingPath}/submit`)).status()).toBe(202);
  await expect.poll(async () => (await (await page.request.get(listingPath)).json()).status).toBe("live");
  return id;
}

/** The session cookie's value, which a new sign-in would replace. */
async function sessionCookie(page: Page): Promise<string | undefined> {
  return (await page.context().cookies()).find((cookie) => cookie.name === "tb_session")?.value;
}

async function signedInUser(page: Page): Promise<{ id: string; display_name: string }> {
  const response = await page.request.get("/api/listing/users/me");
  expect(response.status()).toBe(200);
  return response.json();
}

test("065T T3 @drafts-on: student search, blue-car question, own car refused, one confirmed bid on another seller's car, same session throughout", async ({ page, request }, testInfo) => {
  const state = await resetDemo(request);
  const { blueToyota, mitsubishi } = state.visible;
  await installClock(page, state);
  await page.setViewportSize({ width: 1440, height: 900 });
  await signUpThroughApi(page, PRESENTER);
  expect(state.gallery_review_enabled).toBe(true);
  const ownId = await publishOwnCar(page);
  const me = await signedInUser(page);
  const sessionBefore = await sessionCookie(page);
  expect(sessionBefore).toBeTruthy();

  // The demo mock's student search, with the seller's own car among the results.
  const ownCard = await (await page.request.get(`/api/listing/listings/${ownId}`)).json();
  await page.route(FIND, async (route) => {
    const answer = await (await route.fetch()).json();
    await route.fulfill({ json: { ...answer, results: [...answer.results, { listing: ownCard, why: answer.results[0].why }], total_matches: answer.results.length + 1 } });
  });
  await page.goto("/he/me/listings");
  await ui.buy(page).click();
  await expect(page).toHaveURL("/he");
  const feedback: Record<string, number> = {};

  // One find, no clarification: the cars are on screen after the first turn.
  feedback.search = await sendAndMeasure(page, WORDS.student);
  for (const id of [blueToyota, mitsubishi, ownId]) await expect(ui.cards(page, id).first()).toBeVisible();
  let calls = await demoCalls(request);
  expect(callsTo(calls, "POST", /\/listings\/find$/)).toHaveLength(1);

  // The blue car, asked about on screen without a click.
  feedback.question = await sendAndMeasure(page, WORDS.blueQuestion);
  await expect.poll(async () => callsTo(await demoCalls(request), "POST", /\/questions$/).map((call) => call.path)).toEqual([
    `/api/v1/listings/${blueToyota}/questions`,
  ]);
  await expect(ui.turns(page).last()).toContainText(VISIBLE_CARS.blueToyota.car.commercial_name);
  await expect(page).toHaveURL("/he");

  // The seller's own car: refused in the conversation, nothing asked or sent.
  feedback.ownBid = await sendBidWords(page, WORDS.bidOwn, "stopped");
  const yourListing = (readCatalogue("he").auction as Record<string, string>).your_listing;
  await expect(page.getByTestId("chat-bid-stopped")).toContainText(yourListing);
  await expect(ui.bidAmountPrompt(page)).toHaveCount(0);

  // Another seller's car: the amount is asked once, sent only on confirm, exactly once.
  feedback.bid = await sendBidWords(page, WORDS.bidOther, "ask");
  await expect(ui.bidAmountPrompt(page)).toHaveCount(1);
  feedback.amount = await sendBidWords(page, WORDS.bidAmount, "confirm");
  const confirmation = ui.bidConfirmation(page);
  await expect(confirmation).toContainText(VISIBLE_CARS.mitsubishi.car.commercial_name);
  await expect(ui.bidConfirmedAmount(page)).toContainText(WORDS.bidAmount);
  expect(callsTo(await demoCalls(request), "POST", /\/bids$/)).toHaveLength(0);
  await ui.confirmBid(confirmation).click();
  await expect(ui.bidPlaced(page)).toBeVisible();
  calls = await demoCalls(request);
  expect(callsTo(calls, "POST", /\/listings\/find$/)).toHaveLength(1);
  expect(callsTo(calls, "POST", /\/questions$/)).toHaveLength(1);
  const bids = callsTo(calls, "POST", /\/bids$/);
  expect(bids.map((call) => [call.path, call.json, call.status])).toEqual([[`/api/v1/listings/${mitsubishi}/bids`, { amount: 39000 }, 201]]);

  // The same account and session cookie from the seller's page to the confirmed bid.
  expect(await signedInUser(page)).toMatchObject({ id: me.id, display_name: "tomer232" });
  expect((await sessionCookie(page)) === sessionBefore, "same session throughout").toBe(true);
  expect(callsTo(calls, "POST", /^\/api\/v1\/sessions/)).toHaveLength(0);

  for (const [step, ms] of Object.entries(feedback)) expect(ms, step).toBeLessThanOrEqual(FEEDBACK_BUDGET_MS);
  await saveRunLog(testInfo, { feedback_ms: feedback, bids });
});
