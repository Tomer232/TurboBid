import { expect, test, type Page } from "@playwright/test";
import { LISTING_IDS, PLATES } from "../test/fixtures.mjs";
import { BUYER_ACCOUNT, LOCALES, resetApi, SELLER_ACCOUNT, signIn } from "./helpers";

// 061F: the seller's conversation and listing pages after the Photo Finish restyle. The mock
// API fakes the sell chat's model from the words (see sell-chat.spec.ts).

const LAPTOP = { width: 1440, height: 824 };
const PHONE = { width: 390, height: 844 };

// The chat bar's fade starts this far above the window's bottom (ChatBar's HAZE).
const FADE = { [LAPTOP.width]: 132, [PHONE.width]: 124 };

const AUCTION_LENGTH = { en: "Auction length", he: "משך המכירה" };
const UNAVAILABLE = { en: "Page not found", he: "הדף לא נמצא" };
const BACK_HOME = { en: "Back to all cars", he: "חזרה לכל הרכבים" };

test.beforeEach(async ({ request }) => {
  await resetApi(request);
});

async function say(page: Page, text: string) {
  const input = page.locator('#chat-bar input[type="text"]');
  await input.fill(text);
  await input.press("Enter");
}

/** The page's own clearance for the chat dock, and any element of the sell view that adds a
 * bottom scroll margin on top of it, which would double the room left above the composer. */
function bottomClearances(page: Page): Promise<{ page: number; stacked: string[] }> {
  return page.getByRole("log").evaluate((log) => {
    const view = log.parentElement!;
    const stacked = [view, ...view.querySelectorAll("*")]
      .filter((element) => parseFloat(getComputedStyle(element).scrollMarginBottom) > 0)
      .map((element) => element.outerHTML.slice(0, 80));
    return { page: parseFloat(getComputedStyle(document.documentElement).scrollPaddingBlockEnd) || 0, stacked };
  });
}

/** How far the box's bottom sits above the top of the composer's fade; negative is covered. */
function clearanceAboveFade(page: Page, selector: string, fade: number): Promise<number> {
  return page.locator(selector).evaluate((element, fadeHeight) => {
    return innerHeight - fadeHeight - element.getBoundingClientRect().bottom;
  }, fade);
}

for (const size of [LAPTOP, PHONE]) {
  for (const locale of LOCALES) {
    test(`U5.4, U5.4a: the auction length comes into view clear of the composer, ${locale} ${size.width}`, async ({ page }) => {
      await page.setViewportSize(size);
      await signIn(page, SELLER_ACCOUNT, locale);
      await page.goto(`/${locale}`);
      await page.waitForLoadState("networkidle");

      await say(page, PLATES.ok);
      // The registry card's turn starts below the header, not under it.
      const newest = page.getByRole("log").getByRole("listitem").last();
      await expect(newest.getByRole("region").first()).toBeVisible();
      expect(await newest.evaluate((element) => element.getBoundingClientRect().top)).toBeGreaterThanOrEqual(0);

      await say(page, "90000 km start 60000");
      const lengths = page.getByRole("group", { name: AUCTION_LENGTH[locale] });
      await expect(lengths).toBeInViewport({ ratio: 1 });
      const group = `[role="group"][aria-label="${AUCTION_LENGTH[locale]}"]`;
      expect(await clearanceAboveFade(page, group, FADE[size.width])).toBeGreaterThanOrEqual(0);

      // The clearance comes from one place: the page's padding for the dock covers the fade, and
      // no seller element adds a margin of its own on top of it.
      const clearances = await bottomClearances(page);
      expect(clearances.page).toBeGreaterThanOrEqual(FADE[size.width]);
      expect(clearances.stacked).toEqual([]);

      // Every length is a 44px target, and keyboard focus keeps each clear of the composer.
      for (const button of await lengths.getByRole("button").all()) {
        expect((await button.boundingBox())!.height).toBeGreaterThanOrEqual(44);
      }
      await page.evaluate(() => scrollTo(0, 0));
      await lengths.getByRole("button").last().focus();
      expect(await clearanceAboveFade(page, group, FADE[size.width])).toBeGreaterThanOrEqual(0);
    });
  }
}

const SELLER_ROUTES = {
  draft: LISTING_IDS.draft,
  checking: LISTING_IDS.checking,
  "failed check": LISTING_IDS.checkFailed,
  live: LISTING_IDS.live,
  missing: "0b5e7a10-0000-4000-8000-0000000000ff",
};

for (const locale of LOCALES) {
  test(`U5.5, F14: someone else's or a missing seller link reads the same, ${locale}`, async ({ page }) => {
    await page.setViewportSize({ width: 768, height: 1024 });
    await signIn(page, BUYER_ACCOUNT, locale);
    const failures: string[] = [];
    page.on("response", (response) => {
      if (response.status() >= 500) failures.push(`${response.status()} ${new URL(response.url()).pathname}`);
    });
    const pages: string[] = [];
    for (const [name, id] of Object.entries(SELLER_ROUTES)) {
      await page.goto(`/${locale}/sell/${id}`);
      const heading = page.getByRole("heading", { level: 1 });
      await expect(heading, name).toHaveText(UNAVAILABLE[locale]);
      await expect(heading).toBeFocused();
      await expect(page.locator("main").getByRole("link", { name: BACK_HOME[locale] })).toHaveAttribute("href", `/${locale}`);
      // No title, plate, status or file of the listing, and no word of who owns it.
      pages.push(await page.locator("main").innerText());
    }
    expect(new Set(pages).size).toBe(1);
    expect(failures).toEqual([]);
  });
}

test("U5.5: a service failure on the seller page offers Try again, which recovers", async ({ page }) => {
  await signIn(page, SELLER_ACCOUNT, "en");
  let failed = false;
  await page.route(`**/api/listing/listings/${LISTING_IDS.draft}`, (route) => {
    if (failed || route.request().method() !== "GET") return route.continue();
    failed = true;
    return route.fulfill({
      status: 503,
      contentType: "application/problem+json",
      body: JSON.stringify({ status: 503, code: "service_unavailable", request_id: null }),
    });
  });
  await page.goto(`/en/sell/${LISTING_IDS.draft}`);
  await expect(page.getByRole("heading", { level: 1, name: "Something went wrong" })).toBeFocused();
  await page.getByRole("button", { name: "Try again" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Kia Picanto 2018, a city car" })).toBeVisible();
});
