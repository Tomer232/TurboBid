// 056 Demo G3: an open listing page catches up after its live stream fails. Bids missed
// while the stream was down, two reconnects and an older HTTP answer arriving last must
// leave the latest price, count and history, each bid once, and no burst of price pulses.
// While the stream stays down the 5 s poll shows a bid within 6 s, and a phone whose tab was
// hidden shows the closed auction when it comes back. Real Chromium against the mock API.
import { devices, expect, request as playwrightRequest, test, type APIRequestContext, type Page, type Route } from "@playwright/test";
import { readCatalogue } from "../scripts/check-catalogues.mjs";
import { LISTING_IDS } from "../test/fixtures.mjs";
import { BUYER_ACCOUNT, LOCALES, MOCK_API_PORT, listingReads } from "./helpers";
import { closeAuction, dropStreams, liveFeedState, resetWithLiveFeed } from "./live-feed";

const MOCK_API_URL = `http://127.0.0.1:${MOCK_API_PORT}`;
const LISTING_PATH = `/api/listing/listings/${LISTING_IDS.live}`;
const LIVE_PRICE = 72500;
const LIVE_BID_COUNT = 2;
const INCREMENT = 500;
/** G3: on a healthy HTTP path the fallback poll shows a bid within this long. */
const FALLBACK_LIMIT_MS = 6_000;

const digits = (text: string | null) => Number((text ?? "").replace(/\D/g, ""));

/** The page global where the pulse probe keeps each price pulse it saw, once per key. */
type PulseWindow = Window & { pulses?: { key: string; price: number }[] };

/** A signed-in buyer that bids through the ordinary `POST /listings/{id}/bids`. Its bids
 * come after waits near the mock's 5 s keep-alive timeout, so it never reuses a connection. */
async function buyer(): Promise<{ bid(amount: number): Promise<void>; dispose(): Promise<void> }> {
  const context = await playwrightRequest.newContext({ extraHTTPHeaders: { connection: "close" } });
  await context.post(`${MOCK_API_URL}/api/v1/sessions`, { data: { email: BUYER_ACCOUNT.email, password: BUYER_ACCOUNT.password } });
  return {
    async bid(amount) {
      const response = await context.post(`${MOCK_API_URL}/api/v1/listings/${LISTING_IDS.live}/bids`, { data: { amount } });
      expect(response.status()).toBe(201);
    },
    dispose: () => context.dispose(),
  };
}

/** Records every price pulse the page starts, before any of its scripts run. */
async function watchPricePulses(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const pulses: { key: string; price: number }[] = [];
    (window as PulseWindow).pulses = pulses;
    const record = () => {
      for (const element of document.querySelectorAll<HTMLElement>('[data-testid="current-price"] [data-pulse]')) {
        const key = element.dataset.pulse ?? "";
        if (pulses.some((pulse) => pulse.key === key)) continue;
        pulses.push({ key, price: Number((element.textContent ?? "").replace(/\D/g, "")) });
      }
    };
    new MutationObserver(record).observe(document, { subtree: true, childList: true, attributes: true, attributeFilter: ["data-pulse"] });
  });
}

const pricePulses = (page: Page) => page.evaluate(() => (window as PulseWindow).pulses ?? []);

/** Playwright cannot hide a tab or sleep a device, so this stands in for both: the page's
 * own `visibilityState` changes and `visibilitychange` fires, which is all the feed reads. */
async function emulateVisibility(page: Page, state: DocumentVisibilityState): Promise<void> {
  await page.evaluate((next) => {
    Object.defineProperty(document, "visibilityState", { configurable: true, get: () => next });
    Object.defineProperty(document, "hidden", { configurable: true, get: () => next === "hidden" });
    document.dispatchEvent(new Event("visibilitychange"));
  }, state);
}

async function waitForOpenStreams(request: APIRequestContext, count: number): Promise<void> {
  await expect.poll(async () => (await liveFeedState(request)).open_streams, { timeout: 15_000 }).toBe(count);
}

/** The feed's `start` read lands after the stream opens; wait until reads stop. */
async function waitForQuietReads(page: Page, request: APIRequestContext): Promise<void> {
  await expect
    .poll(async () => {
      const before = (await listingReads(request)).length;
      await page.waitForTimeout(750);
      return (await listingReads(request)).length === before;
    })
    .toBe(true);
}

async function openLiveListing(page: Page, request: APIRequestContext, locale: string): Promise<void> {
  await page.goto(`/${locale}/listings/${LISTING_IDS.live}`);
  await expect(page.getByTestId("current-price")).toBeVisible();
  await waitForOpenStreams(request, 1);
  await waitForQuietReads(page, request);
}

const shownPrice = async (page: Page) => digits(await page.getByTestId("current-price").textContent());
const shownCount = async (page: Page) => digits(await page.getByTestId("bid-count").textContent());
const historyAmounts = (page: Page) =>
  page
    .locator('section[aria-labelledby="history-heading"] tbody tr')
    .evaluateAll((rows) => rows.map((row) => Number((row.children[1]?.textContent ?? "").replace(/\D/g, ""))));

/** Holds the first listing read and the first history read after `arm`. Each is fetched at
 * once, so it carries the state of that moment, and answered only on `release`. */
function holdNextPublicRead(page: Page) {
  let armed = false;
  let release: () => void = () => {};
  const released = new Promise<void>((resolve) => (release = resolve));
  const held: Promise<{ path: string; body: { bid_count?: number; items?: unknown[] } }>[] = [];
  const delivered: Promise<void>[] = [];
  const heldPaths = new Set<string>();
  const handler = async (route: Route) => {
    const path = new URL(route.request().url()).pathname;
    if (!armed || route.request().method() !== "GET" || heldPaths.has(path)) return route.continue();
    heldPaths.add(path);
    const response = route.fetch();
    held.push(response.then(async (answer) => ({ path, body: await answer.json() })));
    let markDelivered: () => void = () => {};
    delivered.push(new Promise<void>((resolve) => (markDelivered = resolve)));
    await released;
    await route.fulfill({ response: await response });
    markDelivered();
  };
  return {
    async install() {
      await page.route((url) => url.pathname === LISTING_PATH || url.pathname === `${LISTING_PATH}/bids`, handler);
    },
    arm() {
      armed = true;
    },
    heldCount: () => held.length,
    held: () => Promise.all(held),
    async release() {
      release();
      await Promise.all(delivered);
    },
  };
}

for (const locale of LOCALES) {
  test.describe(`056 G3 detail catch-up (${locale})`, () => {
    const catalogue = readCatalogue(locale);
    const reconnectingNotice = catalogue.auction.live_reconnecting as string;
    const staleNotice = catalogue.auction.live_stale as string;

    test.beforeEach(async ({ request }) => {
      await resetWithLiveFeed(request);
    });

    test("three missed bids, two reconnects and an older reply last: the latest state, each bid once, no pulse storm", async ({ page, request }) => {
      test.setTimeout(90_000);
      await watchPricePulses(page);
      const staleRead = holdNextPublicRead(page);
      await staleRead.install();
      await openLiveListing(page, request, locale);
      const startingAmounts = await historyAmounts(page);
      expect(startingAmounts).toHaveLength(LIVE_BID_COUNT);
      const amounts = [1, 2, 3].map((step) => LIVE_PRICE + step * INCREMENT);
      const bidder = await buyer();

      // First failure: the browser's own retry is refused, so the feed reopens with `after`.
      // Its 5 s poll is captured before any bid and answered only at the very end.
      staleRead.arm();
      await dropStreams(request, 1);
      await expect(page.getByTestId("auction-notices")).toContainText(reconnectingNotice);
      await expect.poll(() => staleRead.heldCount(), { timeout: 10_000 }).toBe(2);
      await bidder.bid(amounts[0]);
      await expect.poll(() => shownPrice(page), { timeout: 15_000 }).toBe(amounts[0]);
      await waitForOpenStreams(request, 1);

      // Second failure: two more bids while the browser reconnects with Last-Event-ID.
      await dropStreams(request);
      await bidder.bid(amounts[1]);
      await bidder.bid(amounts[2]);
      await expect.poll(() => shownPrice(page), { timeout: 15_000 }).toBe(amounts[2]);
      await waitForOpenStreams(request, 1);
      await expect(page.getByTestId("auction-notices")).not.toContainText(reconnectingNotice);

      const requests = (await liveFeedState(request)).stream_requests;
      expect(requests).toHaveLength(4);
      expect(requests.filter((entry) => entry.refused)).toHaveLength(1);

      // The held answers predate every bid; they arrive after the page has all three.
      const held = await staleRead.held();
      expect(held.find((entry) => entry.path === LISTING_PATH)?.body.bid_count).toBe(LIVE_BID_COUNT);
      expect(held.find((entry) => entry.path.endsWith("/bids"))?.body.items).toHaveLength(LIVE_BID_COUNT);
      const pulsesBeforeLateReply = await pricePulses(page);
      await staleRead.release();
      await page.waitForTimeout(1_500);

      const expectedAmounts = [amounts[2], amounts[1], amounts[0], ...startingAmounts];
      expect(await shownPrice(page)).toBe(amounts[2]);
      expect(await shownCount(page)).toBe(LIVE_BID_COUNT + 3);
      expect(await historyAmounts(page)).toEqual(expectedAmounts);
      expect(new Set(expectedAmounts).size).toBe(expectedAmounts.length);

      // One pulse per catch-up: the first reconnect's single bid, then the second's batch at
      // its latest price. None for the late reply, and never a price twice or going down.
      const pulses = await pricePulses(page);
      expect(pulses).toEqual(pulsesBeforeLateReply);
      expect(pulses.map((pulse) => pulse.price)).toEqual([amounts[0], amounts[2]]);
      test.info().annotations.push({ type: "pulses", description: JSON.stringify(pulses) });
      await bidder.dispose();
    });

    test("with the stream down, the fallback poll shows each bid within 6 s and never marks the figures stale", async ({ page, request }) => {
      test.setTimeout(90_000);
      await openLiveListing(page, request, locale);
      const bidder = await buyer();
      // Every reopen is refused for the whole test: only the poll can bring a bid.
      await dropStreams(request, 50);
      await expect(page.getByTestId("auction-notices")).toContainText(reconnectingNotice);

      const measured: number[] = [];
      // Three bids at different points of the 5 s cycle.
      for (const [step, offsetMs] of [[1, 0], [2, 1_700], [3, 3_300]] as const) {
        await page.waitForTimeout(offsetMs);
        const amount = LIVE_PRICE + step * INCREMENT;
        await bidder.bid(amount);
        const committedAt = Date.now();
        await expect.poll(() => shownPrice(page), { timeout: FALLBACK_LIMIT_MS, intervals: [100] }).toBe(amount);
        measured.push(Date.now() - committedAt);
        expect(await shownCount(page)).toBe(LIVE_BID_COUNT + step);
        expect((await historyAmounts(page))[0]).toBe(amount);
      }
      test.info().annotations.push({ type: "fallback-ms", description: JSON.stringify(measured) });
      expect(Math.max(...measured)).toBeLessThanOrEqual(FALLBACK_LIMIT_MS);
      expect((await liveFeedState(request)).open_streams).toBe(0);
      await expect(page.getByTestId("auction-notices")).toContainText(reconnectingNotice);
      await expect(page.getByTestId("auction-notices")).not.toContainText(staleNotice);
      await bidder.dispose();
    });
  });

  test.describe(`056 G3 phone returns to a closed auction (${locale})`, () => {
    const { viewport, userAgent, deviceScaleFactor, isMobile, hasTouch } = devices["Pixel 7"];
    test.use({ viewport, userAgent, deviceScaleFactor, isMobile, hasTouch });
    const catalogue = readCatalogue(locale);

    test.beforeEach(async ({ request }) => {
      await resetWithLiveFeed(request);
    });

    test("hidden while a bid lands and the auction closes, it reads nothing, then shows the close on return", async ({ page, request }) => {
      test.setTimeout(60_000);
      await watchPricePulses(page);
      await openLiveListing(page, request, locale);
      const startingAmounts = await historyAmounts(page);
      const finalPrice = LIVE_PRICE + INCREMENT;

      await emulateVisibility(page, "hidden");
      await waitForOpenStreams(request, 0);
      const readsWhileHidden = (await listingReads(request)).length;
      const bidder = await buyer();
      await bidder.bid(finalPrice);
      await closeAuction(request, LISTING_IDS.live, "sold");
      // Longer than one poll interval: a paused tab neither streams nor polls. Checked each
      // second, which also keeps the test's own connection to the mock from idling out.
      for (let second = 0; second < 6; second += 1) {
        await page.waitForTimeout(1_000);
        expect((await listingReads(request)).length).toBe(readsWhileHidden);
      }
      expect(await shownPrice(page)).toBe(LIVE_PRICE);

      await emulateVisibility(page, "visible");
      const auction = page.locator('section[aria-labelledby="auction-heading"]');
      await expect(auction).toContainText(BUYER_ACCOUNT.display_name, { timeout: 10_000 });
      await expect.poll(() => shownPrice(page)).toBe(finalPrice);
      expect(await shownCount(page)).toBe(LIVE_BID_COUNT + 1);
      expect(await historyAmounts(page)).toEqual([finalPrice, ...startingAmounts]);
      await expect(auction.getByRole("button", { name: catalogue.auction.place_bid as string })).toHaveCount(0);
      await expect(page.getByTestId("time-left")).toHaveCount(0);
      // A closed auction never pulses, even for the bid it missed.
      expect(await pricePulses(page)).toEqual([]);
      await bidder.dispose();
    });
  });
}
