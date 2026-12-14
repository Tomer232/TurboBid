import { expect, request as playwrightRequest, test, type Page, type Request, type Route } from "@playwright/test";
import { LISTING_IDS } from "../test/fixtures.mjs";
import { BUYER_ACCOUNT, LOCALES, MOCK_API_PORT } from "./helpers";
import { dropStreams, liveFeedState, resetWithLiveFeed } from "./live-feed";

// Spec 056G G3 and G4 on the home page, through `next start` and the mock API's live feed:
// a bid accepted before the feed stands at its cursor still reaches the cards, a feed refused
// from its very first open falls back to reading the lists every 5 s, and each newly accepted
// price pulses and is announced, in Hebrew and English, with reduced motion and keyboard focus.

type Locale = (typeof LOCALES)[number];

const MOCK_API_URL = `http://127.0.0.1:${MOCK_API_PORT}`;
/** The live Mazda's current bid in the fixtures, and the step to the next one. */
const LIVE_PRICE = 72_500;
const INCREMENT = 500;
const isLiveEvents = (url: URL) => url.pathname === "/api/listing/live/events";

/** The live Mazda's card in the home page's list of all auctions. */
function listCard(page: Page, locale: Locale) {
  return page.locator(`#all-auctions article:has(a[href="/${locale}/listings/${LISTING_IDS.live}"])`);
}

const shownPrice = (amount: number) => amount.toLocaleString("en-US");

/** A signed-in buyer in its own request context, bidding through `POST /listings/{id}/bids`. */
async function bidder(): Promise<{ bid(amount: number): Promise<void>; dispose(): Promise<void> }> {
  const context = await playwrightRequest.newContext();
  await context.post(`${MOCK_API_URL}/api/v1/sessions`, { data: { email: BUYER_ACCOUNT.email, password: BUYER_ACCOUNT.password } });
  return {
    async bid(amount) {
      const response = await context.post(`${MOCK_API_URL}/api/v1/listings/${LISTING_IDS.live}/bids`, { data: { amount } });
      expect(response.status()).toBe(201);
    },
    dispose: () => context.dispose(),
  };
}

/** Records, from page load, every element that starts a pulse and every animation started. */
async function recordPulses(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const record = window as unknown as { pulses: string[]; animations: string[] };
    record.pulses = [];
    record.animations = [];
    const animate = HTMLElement.prototype.animate;
    HTMLElement.prototype.animate = function (keyframes, options) {
      record.animations.push(JSON.stringify(keyframes));
      return animate.call(this, keyframes, options);
    };
    new MutationObserver((mutations) => {
      for (const mutation of mutations) {
        const target = mutation.target as Element;
        if (target.getAttribute?.("data-pulse")) record.pulses.push(target.textContent ?? "");
      }
    }).observe(document, { subtree: true, attributes: true, attributeFilter: ["data-pulse"] });
  });
}

async function pulsesSoFar(page: Page): Promise<{ pulses: string[]; animations: string[] }> {
  return page.evaluate(() => {
    const { pulses, animations } = window as unknown as { pulses: string[]; animations: string[] };
    return { pulses: [...pulses], animations: [...animations] };
  });
}

/** Every listing read the page's own code sends, as its path and query. The mock API's log
 * also holds the server's reads for Next's prefetch of the detail pages a card links to, which
 * come and go with the viewport and are not the cards' recovery. */
function recordBrowserReads(page: Page): string[] {
  const reads: string[] = [];
  page.on("request", (request: Request) => {
    const url = new URL(request.url());
    if (request.resourceType() === "fetch" && url.pathname.startsWith("/api/listing/listings")) {
      reads.push(`${url.pathname}${url.search}`);
    }
  });
  return reads;
}

const isListRead = (read: string) => read.startsWith("/api/listing/listings?");

for (const locale of LOCALES) {
  test(`G3 ${locale}: a bid between the server's render and the feed's ready reaches the card without a pulse; the next bid pulses and is announced`, async ({
    page,
    request,
  }) => {
    await resetWithLiveFeed(request);
    await recordPulses(page);
    const browserReads = recordBrowserReads(page);
    // The feed's request waits until the test lets it through, so the bid lands in the gap.
    let openFeed = () => {};
    const feedHeld = new Promise<void>((resolve) => (openFeed = resolve));
    await page.route(isLiveEvents, async (route: Route) => {
      await feedHeld;
      await route.continue();
    });
    await page.goto(`/${locale}`);
    const card = listCard(page, locale);
    await expect(card).toContainText(shownPrice(LIVE_PRICE));
    const buyer = await bidder();
    await buyer.bid(LIVE_PRICE + INCREMENT);
    const readsBeforeReady = browserReads.length;

    // Connecting is not an outage: nothing polls while the feed opens.
    await page.waitForTimeout(1_000);
    await expect(card).toContainText(shownPrice(LIVE_PRICE));
    openFeed();
    await expect(card).toContainText(shownPrice(LIVE_PRICE + INCREMENT));
    expect((await pulsesSoFar(page)).pulses).toEqual([]);
    // One round of the home page's lists, and no read of the car itself.
    await expect.poll(() => browserReads.length - readsBeforeReady).toBeGreaterThan(0);
    const readyReads = browserReads.slice(readsBeforeReady);
    expect(readyReads.every(isListRead), readyReads.join(", ")).toBe(true);
    expect(new Set(readyReads).size).toBe(readyReads.length);

    // A bid now arrives as an event: it pulses, by a transform, and is announced once.
    await buyer.bid(LIVE_PRICE + 2 * INCREMENT);
    await expect(card).toContainText(shownPrice(LIVE_PRICE + 2 * INCREMENT), { timeout: 2_000 });
    await expect.poll(async () => (await pulsesSoFar(page)).pulses.length).toBeGreaterThan(0);
    expect((await pulsesSoFar(page)).animations.some((frames) => frames.includes("scale(1.06)"))).toBe(true);
    const announced = page.locator('[aria-live="polite"]', { hasText: shownPrice(LIVE_PRICE + 2 * INCREMENT) });
    await expect(announced).toHaveCount(1);
    await buyer.dispose();
  });

  test(`G3 ${locale}: a feed refused from its first open reads the lists every 5 s, then recovers; with reduced motion the pulse stays still and keyboard focus stays put`, async ({
    page,
    request,
  }) => {
    test.setTimeout(60_000);
    await resetWithLiveFeed(request);
    // The first open and the reopen 5 s later are refused; the one 10 s after that connects.
    await dropStreams(request, 2);
    await recordPulses(page);
    const browserReads = recordBrowserReads(page);
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.goto(`/${locale}`);
    const card = listCard(page, locale);
    await expect(card).toContainText(shownPrice(LIVE_PRICE));
    await expect.poll(async () => (await liveFeedState(request)).stream_requests.length).toBe(1);
    const cardLink = card.locator("a").first();
    await cardLink.focus();

    // The bid reaches the card through the poll within 6 s, highlighted but not moving.
    const buyer = await bidder();
    const bidAt = Date.now();
    await buyer.bid(LIVE_PRICE + INCREMENT);
    await expect(card).toContainText(shownPrice(LIVE_PRICE + INCREMENT), { timeout: 6_000 });
    expect(Date.now() - bidAt).toBeLessThanOrEqual(6_000);
    await expect.poll(async () => (await pulsesSoFar(page)).pulses.length).toBeGreaterThan(0);
    expect((await pulsesSoFar(page)).animations).toEqual([]);
    await expect(page.locator('[aria-live="polite"]', { hasText: shownPrice(LIVE_PRICE + INCREMENT) })).toHaveCount(1);
    await expect(cardLink).toBeFocused();

    // The third open connects; from then on bids come as events and the poll stops.
    await expect.poll(async () => (await liveFeedState(request)).open_streams, { timeout: 20_000 }).toBe(1);
    await page.waitForTimeout(1_000);
    const readsWhenLive = browserReads.length;
    await buyer.bid(LIVE_PRICE + 2 * INCREMENT);
    await expect(card).toContainText(shownPrice(LIVE_PRICE + 2 * INCREMENT), { timeout: 2_000 });
    await page.waitForTimeout(6_000);
    expect(browserReads.slice(readsWhenLive)).toEqual([]);
    expect((await pulsesSoFar(page)).animations).toEqual([]);
    await expect(cardLink).toBeFocused();
    await buyer.dispose();
  });
}
