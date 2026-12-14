import { expect, test, type APIRequestContext, type Page, type Request, type Route } from "@playwright/test";
import { readCatalogue } from "../scripts/check-catalogues.mjs";
import { LOCALES, MOCK_API_PORT, SELLER_ACCOUNT } from "./helpers";
import { resetWithLiveFeed } from "./live-feed";

// Spec 056G G3a: Back restores the home page the router cached, which can still hold a car the
// seller removed meanwhile. The restored page catches up through its own three public lists. A
// removal it has seen stays seen: a stale answer, a failed read, a second Back to the same cached
// page and an offline device never bring the car back. The J2 journey with car seven is in
// ranked-ask-journey.spec.ts. The live feed is on and healthy, so the counted reads are the
// catch-up alone: the feed's start shares the return's round, and no fallback poll runs.

type Locale = (typeof LOCALES)[number];

const MOCK_API = `http://127.0.0.1:${MOCK_API_PORT}/api/v1`;
const LIST_QUERIES = ["sort=rank&page_size=7", "sort=ending&page_size=3", "page=1&page_size=12"];
const SECOND_LIST_PAGE = "page=2&page_size=12";

const askLink = (page: Page) => page.locator("[data-ask-listing]");
const chatInput = (page: Page) => page.locator("#chat-bar-input");

function onSale(page: Page, locale: Locale) {
  return page.getByRole("region", { name: (readCatalogue(locale).masthead as Record<string, string>).on_sale });
}

function linksTo(page: Page, locale: Locale, listingId: string) {
  return page.locator(`main a[href="/${locale}/listings/${listingId}"]`);
}

async function rankedIds(request: APIRequestContext, pageSize = 20): Promise<string[]> {
  const response = await request.get(`${MOCK_API}/listings?sort=rank&page_size=${pageSize}`);
  return (await response.json()).items.map(({ id }: { id: string }) => id);
}

/** The list's cars in the order it shows them. */
async function listIds(page: Page): Promise<string[]> {
  const hrefs = await page.locator("#all-auctions article a").evaluateAll((links) => links.map((link) => link.getAttribute("href") ?? ""));
  return hrefs.map((href) => href.split("/").pop() ?? "");
}

const listCards = (page: Page) => page.locator("#all-auctions article");

async function removeListing(request: APIRequestContext, listingId: string): Promise<void> {
  const removed = await request.delete(`${MOCK_API}/listings/${listingId}`, {
    headers: { cookie: `tb_session=${SELLER_ACCOUNT.id}` },
  });
  expect(removed.status()).toBe(204);
}

/** The mock API's answers to the home page's three lists now, by query. */
async function listAnswers(request: APIRequestContext): Promise<Map<string, unknown>> {
  const answers = new Map<string, unknown>();
  for (const query of LIST_QUERIES) answers.set(query, await (await request.get(`${MOCK_API}/listings?${query}`)).json());
  return answers;
}

const isListRead = (url: URL) => url.pathname === "/api/listing/listings";

/** The tab is hidden, then shown again, as after switching apps. */
async function returnToTab(page: Page): Promise<void> {
  await page.evaluate(() => {
    const showHidden = (hidden: boolean) => {
      Object.defineProperty(document, "hidden", { configurable: true, get: () => hidden });
      document.dispatchEvent(new Event("visibilitychange"));
    };
    showHidden(true);
    showHidden(false);
    delete (document as { hidden?: boolean }).hidden;
  });
}

/** Opens home and leaves it for the masthead's first car, through its link. */
async function leaveHomeForFirstCar(page: Page, locale: Locale): Promise<string> {
  await page.goto(`/${locale}`);
  await page.waitForLoadState("networkidle");
  const firstCar = (await askLink(page).getAttribute("data-ask-listing")) ?? "";
  await page.locator(`[data-listing="${firstCar}"]`).click();
  await expect(page).toHaveURL(`/${locale}/listings/${firstCar}`);
  return firstCar;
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

for (const locale of LOCALES) {
  test(`G3a ${locale}: a removal the restored page has seen survives a stale answer, failed reads, a second Back and going offline`, async ({ page, request }) => {
    await resetWithLiveFeed(request, { extraLive: 7 });
    const before = await rankedIds(request);
    const removed = before[2];
    const staleAnswers = await listAnswers(request);
    await leaveHomeForFirstCar(page, locale);
    await removeListing(request, removed);
    const calls = recordApiCalls(page);

    // Back catches up: the removed car leaves the masthead, both rows and the list.
    await page.goBack();
    await expect(page).toHaveURL(`/${locale}`);
    await expect(linksTo(page, locale, removed)).toHaveCount(0);
    await expect(onSale(page, locale).locator("button[aria-label]")).toHaveCount(7);
    // Only the three lists were read: no car's own page, no detail per card. The page's own
    // reads are counted; the mock API's log also holds the server's reads for the car's page
    // just left, which can still be finishing.
    expect(calls.toSorted()).toEqual(LIST_QUERIES.map((query) => `GET /api/listing/listings?${query}`).toSorted());

    // An answer the server gave before the removal arrives late: it is older, so it is ignored.
    await page.route(isListRead, (route: Route) => route.fulfill({ json: staleAnswers.get(new URL(route.request().url()).search.slice(1)) }));
    const staleRound = page.waitForResponse((response) => isListRead(new URL(response.url())));
    await returnToTab(page);
    await staleRound;
    await expect(linksTo(page, locale, removed)).toHaveCount(0);

    // The reads fail: what shows stays.
    await page.unroute(isListRead);
    await page.route(isListRead, (route: Route) => route.abort("failed"));
    const failedRound = page.waitForEvent("requestfailed", (failed) => isListRead(new URL(failed.url())));
    await returnToTab(page);
    await failedRound;
    await expect(linksTo(page, locale, removed)).toHaveCount(0);

    // Forward, then Back again to the same cached page, with the reads still failing.
    await page.goForward();
    await expect(page).not.toHaveURL(`/${locale}`);
    const failedReturn = page.waitForEvent("requestfailed", (failed) => isListRead(new URL(failed.url())));
    await page.goBack();
    await expect(page).toHaveURL(`/${locale}`);
    await failedReturn;
    await expect(linksTo(page, locale, removed)).toHaveCount(0);
    await expect(onSale(page, locale).locator("button[aria-label]")).toHaveCount(7);

    // Offline, a return to the tab changes nothing; back online, the lists are read once more.
    await page.unroute(isListRead);
    await page.context().setOffline(true);
    await returnToTab(page);
    await expect(linksTo(page, locale, removed)).toHaveCount(0);
    const onlineRound = page.waitForResponse((response) => isListRead(new URL(response.url())) && response.ok());
    await page.context().setOffline(false);
    await onlineRound;
    await expect(linksTo(page, locale, removed)).toHaveCount(0);
    await expect(onSale(page, locale).locator("button[aria-label]")).toHaveCount(7);
  });

  test(`G3a ${locale}: when the car asked about was removed, a press held on its Ask opens no other car`, async ({ page, request }) => {
    await resetWithLiveFeed(request, { extraLive: 7 });
    const before = await rankedIds(request);
    const carSeven = before[6];
    await page.goto(`/${locale}`);
    await page.waitForLoadState("networkidle");
    await onSale(page, locale).locator("button[aria-label]").nth(6).click();
    await expect(askLink(page)).toHaveAttribute("data-ask-listing", carSeven);
    await askLink(page).click();
    await expect(page).toHaveURL(`/${locale}/listings/${carSeven}`);
    await removeListing(request, carSeven);

    // The lists answer only when the test lets them, so the press begins on the cached car seven.
    let answerLists = () => {};
    const listsHeld = new Promise<void>((resolve) => (answerLists = resolve));
    await page.route(isListRead, async (route: Route) => {
      await listsHeld;
      await route.continue();
    });
    const calls = recordApiCalls(page);
    await page.goBack();
    await expect(page).toHaveURL(`/${locale}`);
    await expect(askLink(page)).toHaveAttribute("data-ask-listing", carSeven);
    const box = (await askLink(page).boundingBox())!;
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.down();
    answerLists();
    await expect(linksTo(page, locale, carSeven)).toHaveCount(0);
    await expect(askLink(page)).not.toHaveAttribute("data-ask-listing", carSeven);
    await page.mouse.up();

    // The release asked about no car: the page stays, and nothing but the three lists was sent.
    await page.waitForTimeout(500);
    await expect(page).toHaveURL(`/${locale}`);
    expect(calls.every((call) => call.startsWith("GET /api/listing/listings?"))).toBe(true);
    await expect(onSale(page, locale).locator("button[aria-label]")).toHaveCount(7);
  });

  test(`G3a ${locale}: catching up keeps the scroll position, the search on show and the chat bar's draft`, async ({ page, request }) => {
    await resetWithLiveFeed(request, { extraLive: 7 });
    const before = await rankedIds(request);
    await leaveHomeForFirstCar(page, locale);
    await removeListing(request, before[2]);
    await page.goBack();
    await expect(linksTo(page, locale, before[2])).toHaveCount(0);

    // A draft and a scrolled page, then a later removal the tab catches up with on its return.
    await chatInput(page).fill("draft");
    await page.evaluate(() => window.scrollTo(0, 600));
    const scrolled = await page.evaluate(() => window.scrollY);
    await removeListing(request, before[3]);
    await returnToTab(page);
    await expect(linksTo(page, locale, before[3])).toHaveCount(0);
    expect(await page.evaluate(() => window.scrollY)).toBe(scrolled);
    await expect(chatInput(page)).toHaveValue("draft");

    // A search on show stays on show through a return to the tab, and so does the draft.
    await chatInput(page).fill("family car");
    await chatInput(page).press("Enter");
    const results = page.getByRole("button", { name: (readCatalogue(locale).find as Record<string, string>).back });
    await expect(results).toBeVisible();
    await chatInput(page).fill("draft");
    await returnToTab(page);
    await expect(results).toBeVisible();
    await expect(chatInput(page)).toHaveValue("draft");

    // Back to all auctions shows the newest lists, not the page Back restored.
    await results.click();
    await expect(onSale(page, locale)).toBeVisible();
    await expect(linksTo(page, locale, before[2])).toHaveCount(0);
    await expect(linksTo(page, locale, before[3])).toHaveCount(0);
  });

  test(`G3a ${locale}: every page the list has loaded catches up, with no gap, no duplicate and no removed car`, async ({ page, request }) => {
    await resetWithLiveFeed(request, { extraLive: 25 });
    const before = await rankedIds(request, 100);
    expect(before.length).toBeGreaterThanOrEqual(25);
    await page.goto(`/${locale}`);
    await page.waitForLoadState("networkidle");
    await listCards(page).last().scrollIntoViewIfNeeded();
    await expect(listCards(page)).toHaveCount(24);
    expect(await listIds(page)).toEqual(before.slice(0, 24));

    // The seller removes a car from each loaded page; the first removal moves every boundary.
    const removed = [before[2], before[14]];
    for (const listingId of removed) await removeListing(request, listingId);
    const remaining = before.filter((listingId) => !removed.includes(listingId));
    const calls = recordApiCalls(page);
    await returnToTab(page);
    await expect.poll(() => listIds(page)).toEqual(remaining.slice(0, 24));
    // Only what shows was read: the two rows and the two loaded pages, no third page, no card.
    expect(calls.toSorted()).toEqual(
      [...LIST_QUERIES, SECOND_LIST_PAGE].map((query) => `GET /api/listing/listings?${query}`).toSorted(),
    );

    // The next page continues from the car the second page now ends on, skipping none.
    await listCards(page).last().scrollIntoViewIfNeeded();
    await expect.poll(() => listIds(page)).toEqual(remaining);
    await expect(page.locator("#all-auctions [role=status]")).toHaveText(
      (readCatalogue(locale).browse as Record<string, string>).end_live,
    );
  });

  test(`G3a ${locale}: after the last cars leave, a second Back to the cached page that shows them keeps them out`, async ({ page, request }) => {
    await resetWithLiveFeed(request);
    const before = await rankedIds(request);
    await leaveHomeForFirstCar(page, locale);
    for (const listingId of before) await removeListing(request, listingId);

    await page.goBack();
    await expect(page).toHaveURL(`/${locale}`);
    for (const listingId of before) await expect(linksTo(page, locale, listingId)).toHaveCount(0);

    // Forward, then Back again to the router's cached page with every read failing.
    await page.route(isListRead, (route: Route) => route.abort("failed"));
    await page.goForward();
    await expect(page).not.toHaveURL(`/${locale}`);
    const failedReturn = page.waitForEvent("requestfailed", (failed) => isListRead(new URL(failed.url())));
    await page.goBack();
    await expect(page).toHaveURL(`/${locale}`);
    await failedReturn;
    for (const listingId of before) await expect(linksTo(page, locale, listingId)).toHaveCount(0);
  });
}
