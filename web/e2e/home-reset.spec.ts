import { expect, test, type APIRequestContext, type Page, type Request } from "@playwright/test";
import { readCatalogue } from "../scripts/check-catalogues.mjs";
import { LISTING_IDS } from "../test/fixtures.mjs";
import { LOCALES, resetApi, SELLER_ACCOUNT, signIn } from "./helpers";

// Spec 059A: the logo opens a clean home page from anywhere, in both languages, against the
// mock API. The mock's "find me a car" finds nothing for "nothing", and every live car, five
// shown and the rest behind "show more", for "every match".

type Locale = (typeof LOCALES)[number];

const FILTER_BUTTON = { en: "Filter", he: "סינון" };
const SHOW_MORE = { en: /^Show \d+ more match/, he: /^הצגת .*נוספ/ };
const SEARCHES = { en: ["sports car", "under 80k"], he: ["מכונית ספורט", "עד 80 אלף"] };

function logo(page: Page) {
  return page.locator("header").getByRole("link", { name: "TurboBid" });
}

function listCards(page: Page) {
  return page.locator("#all-auctions article");
}

async function send(page: Page, text: string) {
  await page.locator("#chat-bar-input").fill(text);
  await page.locator("#chat-bar-input").press("Enter");
  await expect(page.locator("#chat-bar")).toHaveAttribute("aria-busy", "false");
}

/** Every request other than a read from now on: the logo must send none. */
function recordWrites(page: Page): string[] {
  const writes: string[] = [];
  page.on("request", (request: Request) => {
    if (!["GET", "HEAD"].includes(request.method())) writes.push(`${request.method()} ${new URL(request.url()).pathname}`);
  });
  return writes;
}

/** HR-1: live auctions from the top, with no query, hash, filter, result or open chat. */
async function expectCleanHome(page: Page, locale: Locale, cards = 2) {
  await expect(page).toHaveURL(new RegExp(`/${locale}$`));
  // The live hero: the masthead's current car holds the page's h1.
  await expect(page.locator("main h1")).toBeInViewport();
  await expect(page.locator("main [data-filter]")).toHaveCount(0);
  await expect(page.locator("#all-auctions").getByRole("button", { name: FILTER_BUTTON[locale], exact: true })).toBeVisible();
  await expect(page.locator("#filter-panel")).toBeHidden();
  await expect(listCards(page)).toHaveCount(cards);
  await expect(page.getByTestId("conversation")).toHaveCount(0);
  await expect(page.locator("#chat-bar-input")).toHaveValue("");
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBe(0);
}

async function openHome(page: Page, locale: Locale, query = "") {
  await page.goto(`/${locale}${query}`);
  await page.waitForLoadState("networkidle");
}

test.beforeEach(async ({ request }) => {
  await resetApi(request);
});

for (const locale of LOCALES) {
  test.describe(`059A ${locale}`, () => {
    test.use({ viewport: { width: 1366, height: 800 } });

    const starts: { name: string; cards?: number; start: (page: Page, request: APIRequestContext) => Promise<void> }[] = [
      { name: "URL filters, sort and hash", start: (page) => openHome(page, locale, "?make=Toyota&sort=ending#all-auctions") },
      { name: "closed auctions", start: (page) => openHome(page, locale, "?status=closed") },
      {
        name: "AI results with a refinement",
        start: async (page) => {
          await openHome(page, locale);
          await send(page, SEARCHES[locale][0]);
          await send(page, SEARCHES[locale][1]);
          await expect(page.getByTestId("conversation")).toBeVisible();
        },
      },
      {
        name: "show more",
        cards: 12,
        start: async (page, request) => {
          await resetApi(request, { extraLive: 20 });
          await openHome(page, locale);
          await send(page, "every match");
          await page.locator("main").getByRole("button", { name: SHOW_MORE[locale] }).click();
        },
      },
      {
        name: "an empty search",
        start: async (page) => {
          await openHome(page, locale);
          await send(page, "nothing like this");
          await expect(page.locator("main [data-filter]").first()).toBeVisible();
        },
      },
      { name: "a listing", start: (page) => openHome(page, locale, `/listings/${LISTING_IDS.live}`) },
    ];

    for (const { name, cards, start } of starts) {
      test(`A1: from ${name}, the logo opens a clean home page with no write`, async ({ page, request }) => {
        await start(page, request);
        await page.evaluate(() => window.scrollTo(0, 400));
        const writes = recordWrites(page);
        await logo(page).click();
        await expectCleanHome(page, locale, cards);
        expect(writes).toEqual([]);
      });
    }

    test("A1: on the home page itself, the logo drops page two, an open panel and an active search", async ({ page, request }) => {
      await resetApi(request, { extraLive: 20 });
      await openHome(page, locale);
      await listCards(page).last().scrollIntoViewIfNeeded();
      await expect(listCards(page)).toHaveCount(22);
      await page.locator("#all-auctions").getByRole("button", { name: FILTER_BUTTON[locale], exact: true }).click();
      await expect(page.locator("#filter-panel")).toBeVisible();
      await logo(page).click();
      await expectCleanHome(page, locale, 12);

      const finds: unknown[] = [];
      page.on("request", (sent) => {
        if (sent.method() === "POST" && sent.url().endsWith("/listings/find")) finds.push(sent.postDataJSON());
      });
      await send(page, SEARCHES[locale][0]);
      await expect(page.locator("main [data-filter]").first()).toBeVisible();
      await logo(page).click();
      await expectCleanHome(page, locale, 12);
      await logo(page).click();
      await expectCleanHome(page, locale, 12);
      expect(finds).toEqual([{ text: SEARCHES[locale][0] }]);
    });

    test("HR-2, A3: a home page opened in a new tab leaves this one as it was", async ({ page, context }) => {
      await openHome(page, locale);
      await send(page, SEARCHES[locale][0]);
      const results = page.locator("main [data-filter]");
      await expect(results.first()).toBeVisible();
      const [opened] = await Promise.all([context.waitForEvent("page"), logo(page).click({ modifiers: ["ControlOrMeta"] })]);
      await opened.waitForLoadState();
      await expect(opened).toHaveURL(new RegExp(`/${locale}$`));
      await expect(results.first()).toBeVisible();
      await expect(page).toHaveURL(new RegExp(`/${locale}$`));
    });

    test("A4: the seller's saved drafts and notifications survive the logo", async ({ page }) => {
      await signIn(page, SELLER_ACCOUNT, locale);
      await openHome(page, locale, "/me/listings");
      const drafts = await page.locator(`main a[href*="${LISTING_IDS.draft}"]`).count();
      expect(drafts).toBeGreaterThan(0);
      const bell = page.locator("header").getByRole("button", { name: readCatalogue(locale).notifications.title as string, exact: false });
      const bellLabel = await bell.first().getAttribute("aria-label");
      const writes = recordWrites(page);

      await logo(page).click();
      await expectCleanHome(page, locale);
      await expect(page.locator("header").getByRole("button", { name: SELLER_ACCOUNT.display_name })).toBeVisible();
      await expect(bell.first()).toHaveAttribute("aria-label", bellLabel ?? "");
      expect(writes).toEqual([]);

      await page.goBack();
      await expect(page.locator(`main a[href*="${LISTING_IDS.draft}"]`)).toHaveCount(drafts);
    });
  });
}
