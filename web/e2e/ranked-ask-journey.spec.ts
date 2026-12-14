import { expect, test, type APIRequestContext, type Locator, type Page, type Request, type Route } from "@playwright/test";
import { readCatalogue } from "../scripts/check-catalogues.mjs";
import { BUYER_ACCOUNT, LOCALES, MOCK_API_PORT, SELLER_ACCOUNT, signIn } from "./helpers";
import { resetWithLiveFeed } from "./live-feed";

// Spec 059J J2 (062A X2): one journey from nine ranked candidates to a service answer about the
// seventh car on show. The mock API ranks its live cars in fixture order; its extra cars share
// one badge set, so they tie on trust and stand in end order (RC-1). Removing a car above the
// seventh, through the seller's own DELETE, moves it up one rank on the server.
// 056G G3a: Back restores the home page the Ask left, and that page then catches up with the
// server's public lists: the removed car leaves, the next car fills the gap, car seven stays.
// The live feed is on and healthy, as on the demo, so the return's one round of reads is the
// whole budget: the feed's start shares it, and no fallback poll runs. The page's clock jumps
// ahead of real time, so heartbeats come every 100 ms: at the usual 15 s the clock's jumps would
// pass the 35 s a silent stream is given and turn a healthy feed into a reconnect and its poll.

type Locale = (typeof LOCALES)[number];

const MOCK_API = `http://127.0.0.1:${MOCK_API_PORT}/api/v1`;
const SERVICE_QUESTION = { en: "When was this car last serviced?", he: "מתי הרכב עבר טיפול אחרון?" };
const SERVICE_ANSWER = { en: "The garage invoice records a service at 60,000 km.", he: "חשבונית המוסך מתעדת טיפול ב-60,000 ק״מ." };

const conversation = (page: Page) => page.getByTestId("conversation");
const chatInput = (page: Page) => page.locator("#chat-bar-input");
const askLink = (page: Page) => page.locator("[data-ask-listing]");

function onSale(page: Page, locale: Locale) {
  return page.getByRole("region", { name: (readCatalogue(locale).masthead as Record<string, string>).on_sale });
}

function rankRow(page: Page, locale: Locale) {
  return page.getByRole("region", { name: (readCatalogue(locale).browse as Record<string, string>).ranked_title });
}

/** The listings a part of the page links to, in order. */
async function linkedListings(part: Locator, locale: Locale): Promise<string[]> {
  const hrefs = await part.locator(`a[href^="/${locale}/listings/"]`).evaluateAll((links) =>
    links.map((link) => link.getAttribute("href") ?? ""),
  );
  return hrefs.map((href) => href.split("/").pop() ?? "");
}

interface RankedCar {
  id: string;
  title: Record<Locale, string>;
}

/** The live cars in the server's rank order, as many as `pageSize`. */
async function rankedCars(request: APIRequestContext, pageSize: number): Promise<RankedCar[]> {
  const response = await request.get(`${MOCK_API}/listings?sort=rank&page_size=${pageSize}`);
  return (await response.json()).items;
}

/** The car on show, by the listing its Ask opens. */
async function shownCar(page: Page): Promise<string> {
  return (await askLink(page).getAttribute("data-ask-listing")) ?? "";
}

/** Every POST the page makes to a path that `matches`, with its body. */
function recordPosts(page: Page, matches: (path: string) => boolean): { path: string; body: unknown }[] {
  const posts: { path: string; body: unknown }[] = [];
  page.on("request", (request: Request) => {
    const path = new URL(request.url()).pathname;
    if (request.method() === "POST" && matches(path)) posts.push({ path, body: request.postDataJSON() });
  });
  return posts;
}

/** Every call the page's own code makes about listings, as its method, path and query. */
function recordApiCalls(page: Page): string[] {
  const calls: string[] = [];
  page.on("request", (request: Request) => {
    const url = new URL(request.url());
    if (request.resourceType() === "fetch" && url.pathname.startsWith("/api/listing/listings")) {
      calls.push(`${request.method()} ${url.pathname}${url.search}`);
    }
  });
  return calls;
}

/** The mock assistant has no service answer, so the asked question goes to the mock API as
 * sent, and its stored answer is replaced by one sentence citing a garage invoice of the very
 * listing the server filed the question under. */
async function answerFromServersListing(route: Route, request: APIRequestContext): Promise<void> {
  if (route.request().method() !== "POST") return route.continue();
  const response = await route.fetch();
  const stored = await response.json();
  const listing: RankedCar = await (await request.get(`${MOCK_API}/listings/${stored.listing_id}`)).json();
  const language: Locale = stored.language;
  const citation = {
    source_id: `chunk:${listing.id}`,
    kind: "document",
    scope: "listing",
    quote: `${listing.title[language]} · 60,000`,
    document_id: listing.id,
    document_type: "garage_invoice",
    page: 1,
  };
  const sentences = [{ text: SERVICE_ANSWER[language], citations: [citation] }];
  await route.fulfill({ response, json: { ...stored, status: "answered", sentences, suggested_document_type: null } });
}

for (const locale of LOCALES) {
  test(`059J J2 ${locale}: car seven of nine, Ask at the turn, 30 s, a rank change, then a service answer about it alone`, async ({ page, request }) => {
    await resetWithLiveFeed(request, { extraLive: 7 }, { heartbeatMs: 100 });
    const candidates = await rankedCars(request, 20);
    expect(candidates).toHaveLength(9);
    const featured = candidates.slice(0, 7);
    const carSeven = featured[6];

    await page.setViewportSize({ width: 1366, height: 900 });
    await signIn(page, BUYER_ACCOUNT, locale);
    await page.clock.install();
    await page.goto(`/${locale}`);
    await page.waitForLoadState("networkidle");
    await page.clock.pauseAt(await page.evaluate(() => Date.now() + 1000));
    // Pointing at the carousel and away starts its 5 seconds afresh.
    await onSale(page, locale).hover();
    await page.mouse.move(1, 1);

    // Exactly the first seven, in the server's order, the tie among the extra cars included.
    const indicators = onSale(page, locale).locator("button[aria-label]");
    await expect(indicators).toHaveCount(7);
    const shown = [await shownCar(page)];
    for (let car = 1; car < 7; car++) {
      await page.clock.runFor(5000);
      shown.push(await shownCar(page));
    }
    expect(shown).toEqual(featured.map(({ id }) => id));
    await expect(indicators.last()).toHaveAttribute("aria-current", "true");

    // Ask at 4.99 s, one hundredth before the turn back to the first car.
    await page.clock.runFor(4990);
    expect(await shownCar(page)).toBe(carSeven.id);
    const finds = recordPosts(page, (path) => path.endsWith("/listings/find"));
    const questions = recordPosts(page, (path) => path.endsWith("/questions"));
    const historyBefore = await page.evaluate(() => history.length);
    await askLink(page).click();
    await expect(page).toHaveURL(`/${locale}/listings/${carSeven.id}`);
    await expect(conversation(page)).toBeVisible();
    await expect(conversation(page).locator("li[data-turn]")).toHaveCount(0);
    const carName = (await page.locator("main h1").textContent()) ?? "";
    await expect(page.getByTestId("chat-context")).toContainText(carName);
    expect(await page.evaluate(() => history.length)).toBe(historyBefore + 1);

    // 30 s on the car's page, then the server ranks it sixth.
    await page.clock.runFor(30_000);
    const removed = await request.delete(`${MOCK_API}/listings/${featured[2].id}`, {
      headers: { cookie: `tb_session=${SELLER_ACCOUNT.id}` },
    });
    expect(removed.status()).toBe(204);
    const reranked = await rankedCars(request, 7);
    expect(reranked.findIndex(({ id }) => id === carSeven.id)).toBe(5);
    expect(reranked[6].id).toBe(candidates[7].id);
    await expect(page).toHaveURL(`/${locale}/listings/${carSeven.id}`);
    await expect(page.getByTestId("chat-context")).toContainText(carName);

    await page.route("**/api/listing/listings/*/questions", (route) => answerFromServersListing(route, request));
    await chatInput(page).fill(SERVICE_QUESTION[locale]);
    await chatInput(page).press("Enter");
    await expect(page.locator("#chat-bar")).toHaveAttribute("aria-busy", "false");
    expect(questions).toEqual([
      { path: `/api/listing/listings/${carSeven.id}/questions`, body: { accept_auction: true, text: SERVICE_QUESTION[locale] } },
    ]);
    expect(finds).toEqual([]);

    // The server filed it under car seven and no other remaining car.
    for (const car of candidates.filter(({ id }) => id !== featured[2].id)) {
      const filed = (await (await request.get(`${MOCK_API}/listings/${car.id}/questions`)).json()).items;
      const texts = filed.map(({ text }: { text: string }) => text);
      expect(texts.includes(SERVICE_QUESTION[locale]), car.title.en).toBe(car.id === carSeven.id);
    }

    // The reply leads to its sources on car seven's page, and they cite that car alone.
    const turn = conversation(page).locator("li[data-turn]");
    await expect(turn).toHaveCount(1);
    await expect(turn).toContainText(SERVICE_ANSWER[locale]);
    const toSources = turn.getByRole("link");
    await expect(toSources).toHaveCount(1);
    await expect(toSources).toHaveAttribute("href", new RegExp(`^/${locale}/listings/${carSeven.id}#question-`));
    const answer = page.locator("main").getByTestId("cited-answer");
    await expect(answer).toHaveCount(1);
    await expect(answer).toContainText(SERVICE_ANSWER[locale]);
    const citations = answer.locator("li[data-kind]");
    await expect(citations).toHaveCount(1);
    await expect(citations).toContainText(carSeven.title[locale]);
    for (const other of candidates.filter(({ id }) => id !== carSeven.id)) {
      await expect(answer).not.toContainText(other.title[locale]);
    }

    // Back features car seven again, on a fresh 5 seconds, from the one entry the Ask added.
    // G3a: the restored page drops the removed car everywhere and shows car seven sixth.
    const removedCar = featured[2].id;
    const apiCalls = recordApiCalls(page);
    await page.goBack();
    await expect(page).toHaveURL(`/${locale}`);
    await expect(page.locator(`main a[href="/${locale}/listings/${removedCar}"]`)).toHaveCount(0);
    await expect(indicators).toHaveCount(7);
    await expect(indicators.nth(5)).toHaveAttribute("aria-current", "true");
    await expect(askLink(page)).toHaveAttribute("data-ask-listing", carSeven.id);
    expect(await linkedListings(rankRow(page, locale), locale)).toEqual(reranked.slice(0, 3).map(({ id }) => id));
    expect(await page.evaluate(() => history.length)).toBe(historyBefore + 1);
    await page.mouse.move(1, 1);
    await page.clock.runFor(4999);
    await expect(askLink(page)).toHaveAttribute("data-ask-listing", carSeven.id);
    await page.clock.runFor(1);
    // The car after it is the one the removal brought into the seven.
    await expect(askLink(page)).toHaveAttribute("data-ask-listing", reranked[6].id);
    const returned = [carSeven.id, reranked[6].id];
    for (let car = 0; car < 5; car++) {
      await page.clock.runFor(5000);
      returned.push(await shownCar(page));
    }
    expect(returned.toSorted()).toEqual(reranked.map(({ id }) => id).toSorted());
    // The return read the page's three public lists once, in one round: no car's detail, no search.
    expect(apiCalls.toSorted()).toEqual([
      "GET /api/listing/listings?page=1&page_size=12",
      "GET /api/listing/listings?sort=ending&page_size=3",
      "GET /api/listing/listings?sort=rank&page_size=7",
    ]);
    expect(finds).toEqual([]);
    expect(questions).toHaveLength(1);
  });
}
