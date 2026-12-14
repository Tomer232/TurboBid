import { expect, test, type Page, type Request } from "@playwright/test";
import { LISTING_IDS } from "../test/fixtures.mjs";
import { readCatalogue } from "../scripts/check-catalogues.mjs";
import { LOCALES, MOCK_API_PORT, openSignedIn, resetApi, signUpNewBidder } from "./helpers";

// 061E: the buying routes' Photo Finish behaviour against the mock API: suggestion chips (G-3,
// U4.1), the last cars kept under a question (U4.1, 061 D-4), the card's opening mark (U4.5)
// and the bid confirmation amount at 320px (U4.2c).

type Locale = (typeof LOCALES)[number];
const MOCK_API_URL = `http://127.0.0.1:${MOCK_API_PORT}`;

const CATALOGUE = { en: readCatalogue("en"), he: readCatalogue("he") };

/** A catalogue string by its dotted key. */
function text(locale: Locale, key: string): string {
  return key.split(".").reduce<unknown>((node, part) => (node as Record<string, unknown>)[part], CATALOGUE[locale]) as string;
}

test.beforeEach(async ({ request }) => {
  await resetApi(request);
});

function chatInput(page: Page) {
  return page.locator('#chat-bar input[type="text"]');
}

function suggestions(page: Page) {
  return page.getByRole("list", { name: text("en", "chat.suggestions.label") }).or(
    page.getByRole("list", { name: text("he", "chat.suggestions.label") }),
  );
}

async function openHome(page: Page, locale: Locale) {
  await page.goto(`/${locale}`);
  await page.waitForLoadState("networkidle");
}

/** The body of every find request from now on, in order. */
function recordFinds(page: Page): unknown[] {
  const bodies: unknown[] = [];
  page.on("request", (request: Request) => {
    if (request.method() === "POST" && new URL(request.url()).pathname.endsWith("/listings/find")) {
      bodies.push(request.postDataJSON());
    }
  });
  return bodies;
}

async function send(page: Page, text: string) {
  await chatInput(page).fill(text);
  await chatInput(page).press("Enter");
  await expect(page.locator("#chat-bar")).toHaveAttribute("aria-busy", "false");
}

for (const locale of LOCALES) {
  const funManual = text(locale, "chat.suggestions.fun_manual");
  const back = text(locale, "find.back");
  const noResults = text(locale, "find.no_results");

  test(`G-3, U4.1: ${locale} the fun manual suggestion is the same request as typing it, with no sports filter`, async ({ page }) => {
    const finds = recordFinds(page);
    await openHome(page, locale);
    const chips = suggestions(page).getByRole("button");
    await expect(chips).toHaveCount(4);
    for (const chip of await chips.all()) {
      const box = (await chip.boundingBox())!;
      expect(box.height).toBeGreaterThanOrEqual(34);
    }
    await chips.filter({ hasText: funManual }).click();
    await expect(page.locator("main h1")).toBeVisible();
    await expect(suggestions(page)).toHaveCount(0);
    await expect(page.locator('main [data-filter="category"]')).toHaveCount(0);
    const cards = await page.locator("main article").count();

    await page.getByRole("button", { name: back }).click();
    await expect(suggestions(page)).toBeVisible();
    await send(page, funManual);
    await expect(page.locator("main article")).toHaveCount(cards);
    await expect(page.locator('main [data-filter="category"]')).toHaveCount(0);
    expect(finds).toEqual([{ text: funManual }, { text: funManual }]);
  });

  test(`U4.1, 061 D-4: ${locale} a follow-up that needs a question keeps the last cars; a valid empty search shows none`, async ({ page }) => {
    const finds = recordFinds(page);
    const sports = locale === "he" ? "רכב ספורט" : "sports car";
    await openHome(page, locale);
    await send(page, sports);
    const cards = page.locator("main article");
    await expect(cards).toHaveCount(2);
    const heading = await page.locator("main h1").textContent();

    // The mock asks what "80?" means and searches nothing.
    await send(page, "80?");
    expect(finds[1]).toEqual({ text: `${sports}\n80?` });
    await expect(page.locator("main")).toContainText(locale === "he" ? "מה הכוונה ב־80?" : "What does 80 mean?");
    await expect(cards).toHaveCount(2);
    await expect(page.locator("main h1")).toHaveText(heading!);
    await expect(page.locator('main [data-filter="category"]')).toBeVisible();
    await expect(page.locator("main").getByText(noResults)).toHaveCount(0);

    await page.getByRole("button", { name: back }).click();
    await send(page, "nothing");
    await expect(page.locator("main").getByText(noResults)).toBeVisible();
    await expect(cards).toHaveCount(0);
  });
}

/** Records when the click lands and when an opening mark first appears, in page time. */
async function watchOpening(page: Page): Promise<void> {
  await page.evaluate(() => {
    const record = window as unknown as { clickedAt: number | null; markAt: number | null };
    record.clickedAt = null;
    record.markAt = null;
    document.addEventListener("click", () => (record.clickedAt ??= performance.now()), { capture: true });
    new MutationObserver(() => {
      if (record.markAt === null && document.querySelector("[data-card-opening]")) record.markAt = performance.now();
    }).observe(document.body, { subtree: true, childList: true });
  });
}

async function openingTimes(page: Page): Promise<{ clickedAt: number | null; markAt: number | null }> {
  return page.evaluate(() => {
    const { clickedAt, markAt } = window as unknown as { clickedAt: number | null; markAt: number | null };
    return { clickedAt, markAt };
  });
}

/** Holds the router's reads of one car page for `ms`, so its open is slow. */
async function slowCarPage(page: Page, id: string, ms: number) {
  await page.route(`**/listings/${id}**`, async (route) => {
    if (route.request().headers()["rsc"]) await new Promise((resolve) => setTimeout(resolve, ms));
    await route.continue().catch(() => undefined);
  });
}

function listCardLink(page: Page, locale: Locale, id: string) {
  return page.locator(`#all-auctions a[href="/${locale}/listings/${id}"]`);
}

for (const locale of LOCALES) {
  for (const reducedMotion of ["no-preference", "reduce"] as const) {
    test(`U4.5: ${locale}, ${reducedMotion} motion: a slow open marks the card within 200ms; Back clears it`, async ({ page }) => {
      await page.emulateMedia({ reducedMotion });
      await slowCarPage(page, LISTING_IDS.live, 1500);
      await openHome(page, locale);
      await watchOpening(page);
      const link = listCardLink(page, locale, LISTING_IDS.live);
      await link.click();
      const mark = page.locator("[data-card-opening]");
      await expect(mark).toHaveText(text(locale, "card.opening"));
      const { clickedAt, markAt } = await openingTimes(page);
      expect(markAt! - clickedAt!).toBeLessThanOrEqual(200);
      // On the card it was pressed on.
      await expect(page.locator(`#all-auctions article:has(a[href="/${locale}/listings/${LISTING_IDS.live}"]) [data-card-opening]`)).toBeVisible();

      await expect(page).toHaveURL(new RegExp(`/listings/${LISTING_IDS.live}$`));
      await expect(mark).toHaveCount(0);
      await page.goBack();
      await expect(page.locator("#all-auctions")).toBeVisible();
      await expect(mark).toHaveCount(0);
    });
  }

  test(`U4.5: ${locale}: a fast open never flashes the mark, and a modified click marks nothing`, async ({ page, context }) => {
    await openHome(page, locale);
    await watchOpening(page);
    const link = listCardLink(page, locale, LISTING_IDS.live);

    const opened = context.waitForEvent("page");
    await link.click({ modifiers: [process.platform === "darwin" ? "Meta" : "Control"] });
    await (await opened).close();
    await expect(page).toHaveURL(new RegExp(`/${locale}$`));
    expect((await openingTimes(page)).markAt).toBeNull();

    const started = await page.evaluate(() => performance.now());
    await link.click();
    await expect(page).toHaveURL(new RegExp(`/listings/${LISTING_IDS.live}$`));
    const arrived = await page.evaluate(() => performance.now());
    const { markAt } = await openingTimes(page);
    // Only an open slower than the quiet time may show it, and then never before it.
    if (arrived - started < 100) expect(markAt).toBeNull();
  });

  test(`U4.5: ${locale}: a failed or replaced open clears the mark`, async ({ page }) => {
    await slowCarPage(page, LISTING_IDS.live, 4000);
    await openHome(page, locale);
    const mark = page.locator("[data-card-opening]");
    await listCardLink(page, locale, LISTING_IDS.live).click();
    await expect(mark).toHaveCount(1);
    // Another car pressed before the first arrives replaces that open.
    await listCardLink(page, locale, LISTING_IDS.endingSoon).click();
    await expect(page).toHaveURL(new RegExp(`/listings/${LISTING_IDS.endingSoon}$`));
    await expect(mark).toHaveCount(0);

    await page.goBack();
    await page.unroute(`**/listings/${LISTING_IDS.live}**`);
    await page.route(`**/listings/${LISTING_IDS.live}**`, (route) =>
      route.request().headers()["rsc"] ? route.abort() : route.continue(),
    );
    await listCardLink(page, locale, LISTING_IDS.live).click();
    await expect(page).toHaveURL(new RegExp(`/listings/${LISTING_IDS.live}$`));
    await expect(page.locator("main h1")).toBeVisible();
    await expect(mark).toHaveCount(0);
  });
}

test("U4.5: a bid placed after the card rendered shows on the car page, read when it opens", async ({ page, request }) => {
  await openHome(page, "en");
  const card = page.locator(`#all-auctions article:has(a[href="/en/listings/${LISTING_IDS.live}"])`);
  await expect(card).toContainText("₪72,500");
  await signUpNewBidder(request);
  const placed = await request.post(`${MOCK_API_URL}/api/v1/listings/${LISTING_IDS.live}/bids`, { data: { amount: 73_000 } });
  expect(placed.status()).toBe(201);
  await listCardLink(page, "en", LISTING_IDS.live).click();
  await expect(page).toHaveURL(new RegExp(`/listings/${LISTING_IDS.live}$`));
  await expect(page.locator("main")).toContainText("₪73,000");
});

for (const locale of LOCALES) {
  test(`U4.2c: ${locale} at 320px the largest allowed bid fits its confirmation in the token style`, async ({ page, request }) => {
    await page.setViewportSize({ width: 320, height: 700 });
    await openSignedIn(page, await signUpNewBidder(request), locale, `/listings/${LISTING_IDS.live}`);
    await page.getByRole("button", { name: text(locale, "auction.place_bid"), expanded: false }).click();
    const panel = page.locator("#bid-panel");
    const field = panel.locator("input").first();
    await field.click();
    await page.keyboard.type("5000000");
    await panel.locator('button[type="submit"]').click();
    const dialog = page.getByRole("dialog");
    await expect(dialog).toContainText("5,000,000");
    const amount = dialog.locator("[dir=ltr]").filter({ hasText: "5,000,000" }).first();
    const style = await amount.evaluate((element) => {
      const owner = element.closest(".type-bid-confirm")!;
      const css = getComputedStyle(owner);
      const box = owner.getBoundingClientRect();
      const dialogBox = owner.closest("[role=dialog]")!.getBoundingClientRect();
      const text = element.getBoundingClientRect();
      return {
        size: css.fontSize,
        lineHeight: css.lineHeight,
        weight: css.fontWeight,
        tracking: css.letterSpacing,
        digits: css.fontVariantNumeric,
        family: css.fontFamily,
        fits: text.left >= dialogBox.left && text.right <= dialogBox.right && box.right <= dialogBox.right,
      };
    });
    expect(style).toMatchObject({ size: "40px", lineHeight: "44px", weight: "500", digits: "tabular-nums", fits: true });
    expect(style.family).toMatch(/Plex Mono/i);
    expect(parseFloat(style.tracking)).toBeCloseTo(-1.6, 1);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);
  });
}

/** The top of the floating bar's dock, the thin card or haze above it included, in the viewport. */
async function dockTop(page: Page): Promise<number> {
  return page.locator("[data-chat-dock]").evaluate((dock) => {
    const haze = dock.previousElementSibling!.getBoundingClientRect();
    return Math.min(dock.getBoundingClientRect().top, haze.top);
  });
}

for (const locale of LOCALES) {
  test(`061E fold: ${locale} at 1440 × 824 the focused bid button and the opened bid form stay clear of the question bar`, async ({ page, request }) => {
    await page.setViewportSize({ width: 1440, height: 824 });
    await openSignedIn(page, await signUpNewBidder(request), locale, `/listings/${LISTING_IDS.live}`);
    const placeBid = page.getByRole("button", { name: text(locale, "auction.place_bid"), expanded: false });
    await page.locator("main h1").click();
    for (let step = 0; step < 60; step += 1) {
      await page.keyboard.press("Tab");
      if (await placeBid.evaluate((button) => button === document.activeElement)) break;
    }
    await expect(placeBid).toBeFocused();
    expect((await placeBid.boundingBox())!.y + (await placeBid.boundingBox())!.height).toBeLessThanOrEqual(await dockTop(page));

    await page.keyboard.press("Enter");
    const field = page.locator("#bid-panel input").first();
    await expect(field).toBeVisible();
    const submit = page.locator('#bid-panel button[type="submit"]');
    const box = (await submit.boundingBox())!;
    expect(box.y + box.height).toBeLessThanOrEqual(await dockTop(page));
  });

  test(`061E: ${locale} at 390px a page title is 40px, and the results heading has no sideways scroll`, async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await openHome(page, locale);
    await send(page, "every match");
    const heading = page.locator("main h1");
    await expect(heading).toBeVisible();
    expect(await heading.evaluate((element) => getComputedStyle(element).fontSize)).toBe("40px");
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);
  });
}
