import { expect, test, type Page } from "@playwright/test";
import { LISTING_IDS } from "../test/fixtures.mjs";
import { BUYER_ACCOUNT, LOCALES, openSignedIn, resetApi, SELLER_ACCOUNT } from "./helpers";

// 056 Demo G, G4: My bids, My listings and the seller view show the live car's price as the
// feed moves it, legible and unclipped from a 320px phone to a 1366×768 laptop. The mock API
// has no live feed, so the browser's stream is answered here: one bid well above the
// fixtures, so the shown price can only have come from the feed.

const FEED_PRICE = 1_999_500;
const FEED_DIGITS = "1,999,500";

const VIEWPORTS = [
  { name: "320px phone", width: 320, height: 640 },
  { name: "1366×768 laptop", width: 1366, height: 768 },
];

const PAGES = [
  { path: "/me/listings", account: SELLER_ACCOUNT },
  { path: "/me/bids", account: BUYER_ACCOUNT },
  { path: `/sell/${LISTING_IDS.live}`, account: SELLER_ACCOUNT },
];

function sse(type: string, data: object): string {
  return `event: ${type}\ndata: ${JSON.stringify(data)}\n\n`;
}

async function answerFeedWithOneBid(page: Page) {
  const now = new Date().toISOString();
  const bid = {
    cursor: "2",
    type: "bid.accepted",
    listing_id: LISTING_IDS.live,
    committed_at: now,
    bid_id: "b0000000-0000-4000-8000-0000000000f1",
    price: FEED_PRICE,
    minimum_bid: FEED_PRICE + 500,
    bid_count: 50,
    ends_at: new Date(Date.now() + 86_400_000).toISOString(),
    accepted_at: now,
    bidder_display_name: "Avi Buyer",
  };
  await page.route("**/api/listing/live/events**", (route) =>
    route.fulfill({
      status: 200,
      headers: { "content-type": "text/event-stream", "cache-control": "no-store" },
      body: sse("ready", { cursor: "1", server_time: now }) + sse("bid.accepted", bid),
    }),
  );
}

test.beforeEach(async ({ request }) => {
  await resetApi(request);
});

for (const viewport of VIEWPORTS) {
  test.describe(viewport.name, () => {
    test.use({ viewport: { width: viewport.width, height: viewport.height } });

    for (const locale of LOCALES) {
      for (const { path, account } of PAGES) {
        test(`/${locale}${path} shows the feed's price whole, without sideways scroll`, async ({ page }) => {
          await answerFeedWithOneBid(page);
          await openSignedIn(page, account, locale, path);
          const price = page.getByTestId("auction-price").filter({ hasText: FEED_DIGITS });
          await expect(price).toHaveCount(1);

          const box = await price.boundingBox();
          expect(box).not.toBeNull();
          expect(box!.x).toBeGreaterThanOrEqual(0);
          expect(box!.x + box!.width).toBeLessThanOrEqual(viewport.width);
          expect(await price.evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(true);
          expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(viewport.width);
          await page.screenshot({ path: test.info().outputPath(`${locale}${path.replaceAll("/", "-")}.png`), fullPage: true });
        });
      }
    }
  });
}
