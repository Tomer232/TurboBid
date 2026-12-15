import { devices, expect, test, type Browser, type Page, type Request } from "@playwright/test";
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

interface OpeningTimes {
  clickedAt: number | null;
  /** When the mark entered the page, hidden until its quiet time has passed. */
  placedAt: number | null;
  /** The first frame the mark was visible. */
  markAt: number | null;
}

/** Records when the click lands and when an opening mark is placed and first visible, in page time. */
async function watchOpening(page: Page): Promise<void> {
  await page.evaluate(() => {
    const record = window as unknown as OpeningTimes;
    record.clickedAt = null;
    record.placedAt = null;
    record.markAt = null;
    document.addEventListener("click", () => (record.clickedAt ??= performance.now()), { capture: true });
    new MutationObserver(() => {
      if (record.placedAt === null && document.querySelector("[data-card-opening]")) record.placedAt = performance.now();
    }).observe(document.body, { subtree: true, childList: true });
    const watchFrame = () => {
      const mark = document.querySelector("[data-card-opening]");
      if (record.markAt === null && mark?.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })) {
        record.markAt = performance.now();
      }
      requestAnimationFrame(watchFrame);
    };
    requestAnimationFrame(watchFrame);
  });
}

async function openingTimes(page: Page): Promise<OpeningTimes> {
  return page.evaluate(() => {
    const { clickedAt, placedAt, markAt } = window as unknown as OpeningTimes;
    return { clickedAt, placedAt, markAt };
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

// The card's quiet time before its opening mark shows (CardOpening's OPENING_QUIET_MS).
const OPENING_QUIET_MS = 100;

// The 062F phone profile: touch, a phone screen and, in the test, a CPU four times slower.
const { viewport, userAgent, deviceScaleFactor, isMobile, hasTouch } = devices["Pixel 7"];

test.describe("U4.5 on a slow phone", () => {
  test.use({ viewport, userAgent, deviceScaleFactor, isMobile, hasTouch });

  for (const locale of LOCALES) {
    // On a slow phone the router renders the arriving car page ahead of any later state update,
    // so a mark that waited for one never appeared on a fast open (062F repeat, 0 of 20).
    test(`U4.5: ${locale}: a fast tap marks the card before the car page arrives, never inside the quiet time`, async ({ page }) => {
      const cdp = await page.context().newCDPSession(page);
      await cdp.send("Emulation.setCPUThrottlingRate", { rate: 4 });
      await openHome(page, locale);
      const link = page.locator(`main article a[href="/${locale}/listings/${LISTING_IDS.live}"]`).last();
      await link.scrollIntoViewIfNeeded();
      await page.waitForLoadState("networkidle");
      await watchOpening(page);
      await link.tap();
      await expect(page).toHaveURL(new RegExp(`/listings/${LISTING_IDS.live}$`));
      const arrivedAt = await page.evaluate(() => performance.now());
      const { clickedAt, placedAt, markAt } = await openingTimes(page);
      // Placed with the press itself, so its reveal needs no later render.
      expect(placedAt! - clickedAt!).toBeLessThan(OPENING_QUIET_MS);
      if (arrivedAt - clickedAt! > 300) expect(markAt! - clickedAt!).toBeLessThan(arrivedAt - clickedAt!);
      if (markAt !== null) expect(markAt - clickedAt!).toBeGreaterThanOrEqual(OPENING_QUIET_MS);
    });

    // A slow phone parses the arriving car page in one long task from about 100ms after a warm
    // tap (062F repeat: 85-130ms long). A reveal that waited for the main thread came after it,
    // so the first sign of the open was the car page itself, past 200ms. Read from the screen,
    // since the page's own frame callbacks are held up by the same task.
    test(`U4.5: ${locale}: the mark is on screen within 200ms while the phone is busy with the car page`, async ({ page, browser }) => {
      await slowCarPage(page, LISTING_IDS.live, 1500);
      await openHome(page, locale);
      const link = page.locator(`main article a[href="/${locale}/listings/${LISTING_IDS.live}"]`).last();
      await link.scrollIntoViewIfNeeded();
      await page.waitForLoadState("networkidle");
      await watchOpening(page);
      await page.evaluate(() =>
        document.addEventListener(
          "click",
          () => setTimeout(() => {
            const end = performance.now() + 250;
            while (performance.now() < end);
          }, 50),
          { capture: true, once: true },
        ),
      );
      const frames = await recordScreen(page);
      await link.tap();
      const mark = page.locator("[data-card-opening]");
      await expect(mark).toHaveCount(1);
      const box = (await mark.boundingBox())!;
      const { clickedAt } = await openingTimes(page);
      const clickedWallTime = (await page.evaluate(() => performance.timeOrigin)) + clickedAt!;
      const shownAt = (await firstChangeInBox(browser, await frames.stop(), box, clickedWallTime)) - clickedWallTime;
      expect(shownAt).toBeGreaterThanOrEqual(OPENING_QUIET_MS);
      expect(shownAt).toBeLessThanOrEqual(200);
    });
  }
});

interface ScreenFrame {
  /** When the frame was drawn, in wall-clock milliseconds. */
  at: number;
  png: string;
}

/** Records every frame the browser draws for the page until `stop`. */
async function recordScreen(page: Page): Promise<{ stop: () => Promise<ScreenFrame[]> }> {
  const cdp = await page.context().newCDPSession(page);
  const frames: ScreenFrame[] = [];
  cdp.on("Page.screencastFrame", (frame) => {
    frames.push({ at: frame.metadata.timestamp! * 1000, png: frame.data });
    void cdp.send("Page.screencastFrameAck", { sessionId: frame.sessionId }).catch(() => undefined);
  });
  const width = page.viewportSize()!.width;
  await cdp.send("Page.startScreencast", { format: "png", everyNthFrame: 1, maxWidth: width * 2, maxHeight: 2000 });
  // Let the first frame, the screen before the press, arrive.
  await page.waitForTimeout(200);
  return {
    stop: async () => {
      await page.waitForTimeout(300);
      await cdp.send("Page.stopScreencast");
      return frames;
    },
  };
}

/** When the first frame after `since` changed the brightness inside `box` against the last frame before it. */
async function firstChangeInBox(browser: Browser, frames: ScreenFrame[], box: { x: number; y: number; width: number; height: number }, since: number): Promise<number> {
  const decoder = await (await browser.newContext()).newPage();
  const brightness = (frame: ScreenFrame) =>
    decoder.evaluate(
      async ({ png, box, viewportWidth }) => {
        const image = new Image();
        image.src = `data:image/png;base64,${png}`;
        await image.decode();
        const canvas = new OffscreenCanvas(image.width, image.height);
        const context = canvas.getContext("2d")!;
        context.drawImage(image, 0, 0);
        const scale = image.width / viewportWidth;
        const { data } = context.getImageData(box.x * scale, box.y * scale, box.width * scale, box.height * scale);
        let sum = 0;
        for (let i = 0; i < data.length; i += 4) sum += 0.2126 * data[i] + 0.7152 * data[i + 1] + 0.0722 * data[i + 2];
        return sum / (data.length / 4);
      },
      { png: frame.png, box, viewportWidth: viewport.width },
    );
  const before = frames.filter((frame) => frame.at < since).at(-1)!;
  const baseline = await brightness(before);
  for (const frame of frames.filter((frame) => frame.at >= since)) {
    if (Math.abs((await brightness(frame)) - baseline) > 25) return frame.at;
  }
  return Infinity;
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

// 061E finish: the phone home rows and grid (G-4), the split conversation's lilac answers and
// question back (G-12, G-13), and the featured car's opening mark, pause and fit (U4.3–U4.5).

function rowList(page: Page, locale: Locale, key: "browse.ending_title" | "browse.ranked_title") {
  return page.getByRole("region", { name: text(locale, key) }).locator(":scope > ul");
}

for (const locale of LOCALES) {
  for (const width of [390, 320]) {
    test(`G-4: ${locale} at ${width}px the home rows scroll sideways in 168px cards and All auctions has two columns`, async ({ page }) => {
      await page.setViewportSize({ width, height: 844 });
      await openHome(page, locale);
      for (const key of ["browse.ending_title", "browse.ranked_title"] as const) {
        const list = rowList(page, locale, key);
        expect(await list.evaluate((element) => getComputedStyle(element).overflowX)).toBe("auto");
        const boxes = await list.locator(":scope > li").evaluateAll((items) => items.map((item) => item.getBoundingClientRect().toJSON()));
        expect(boxes.length).toBeGreaterThanOrEqual(2);
        for (const box of boxes) {
          expect(box.width).toBe(168);
          expect(box.top).toBe(boxes[0].top);
        }
      }
      const cards = page.locator("#all-auctions article");
      const [first, second] = await cards.evaluateAll((items) => items.slice(0, 2).map((item) => item.getBoundingClientRect().toJSON()));
      expect(second.top).toBe(first.top);
      expect(second.left).not.toBe(first.left);
      // Each card is still one link at least 44px tall, and no text spills out of its card.
      const spills = await page.locator("#all-auctions article").evaluateAll((articles) =>
        articles.flatMap((article) => {
          const box = article.getBoundingClientRect();
          const inside = [...article.querySelectorAll("p, h3, li")].every((child) => {
            const own = child.getBoundingClientRect();
            return own.left >= box.left - 0.5 && own.right <= box.right + 0.5;
          });
          return box.height >= 44 && inside ? [] : [article.textContent];
        }),
      );
      expect(spills).toEqual([]);
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);
    });
  }

  test(`G-12, G-13: ${locale} the split conversation answers in lilac with its chips, and a question back reads the same on the page`, async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    const sports = locale === "he" ? "רכב ספורט" : "sports car";
    const question = locale === "he" ? "מה הכוונה ב־80?" : "What does 80 mean?";
    await openHome(page, locale);
    await send(page, sports);
    await send(page, "80?");
    const turns = page.getByRole("list", { name: text(locale, "conversation.heading") });
    await expect(turns).toBeVisible();
    const answers = turns.locator("[data-agent-answer]");
    await expect(answers).toHaveCount(2);
    const chips = answers.first().getByRole("list", { name: text(locale, "conversation.understood") });
    await expect(chips.getByRole("listitem").filter({ hasText: sports })).toBeVisible();
    await expect(chips.getByRole("button")).toHaveCount(0);
    await expect(answers.nth(1)).toContainText(question);
    await expect(answers.nth(1).getByRole("button")).toHaveCount(1);
    // The page shows the same question in the same lilac answer, over the cars kept from before.
    const onPage = page.locator("main [data-agent-answer]");
    await expect(onPage).toContainText(question);
    const colours = await Promise.all([answers.nth(1), onPage].map((answer) => answer.evaluate((element) => getComputedStyle(element).backgroundColor)));
    expect(colours[0]).toBe(colours[1]);
    await expect(page.locator("main article")).toHaveCount(2);
  });
}

function featuredLink(page: Page) {
  return page.locator("section[aria-roledescription] h1 a");
}

for (const locale of LOCALES) {
  for (const [reducedMotion, viewport] of [
    ["no-preference", { width: 1440, height: 824 }],
    ["reduce", { width: 1440, height: 824 }],
    ["no-preference", { width: 390, height: 844 }],
  ] as const) {
    test(`U4.5: ${locale}, ${reducedMotion} motion at ${viewport.width}px: the featured car marks its slow open within 200ms and stays the car on show`, async ({ page }) => {
      await page.setViewportSize(viewport);
      await page.emulateMedia({ reducedMotion });
      await openHome(page, locale);
      const link = featuredLink(page);
      const href = (await link.getAttribute("href"))!;
      const id = href.split("/").pop()!;
      await slowCarPage(page, id, 1500);
      await watchOpening(page);
      await link.click();
      const mark = page.locator("section[aria-roledescription] [data-card-opening]");
      await expect(mark).toHaveText(text(locale, "card.opening"));
      const { clickedAt, markAt } = await openingTimes(page);
      expect(markAt! - clickedAt!).toBeLessThanOrEqual(200);
      await expect(link).toHaveAttribute("href", href);
      await expect(page).toHaveURL(new RegExp(`/listings/${id}$`));
      await page.goBack();
      await expect(featuredLink(page)).toBeVisible();
      await expect(page.locator("[data-card-opening]")).toHaveCount(0);
    });
  }

  test(`U4.3, U4.4: ${locale} at 1440 × 824 the featured car and the bar fit; pause holds the car and resume turns it`, async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 824 });
    await openHome(page, locale);
    const ask = page.locator("[data-ask-listing]");
    const askBox = (await ask.boundingBox())!;
    expect(askBox.y + askBox.height).toBeLessThanOrEqual(await dockTop(page));
    const photo = (await page.locator("[data-masthead-photo]").boundingBox())!;
    expect(photo.y + photo.height).toBeLessThanOrEqual(824);

    const pause = page.getByRole("button", { name: text(locale, "masthead.pause") });
    const box = (await pause.boundingBox())!;
    expect(Math.min(box.width, box.height)).toBeGreaterThanOrEqual(44);
    const shown = await featuredLink(page).getAttribute("href");
    await pause.click();
    // Away from the carousel, so only the pause holds it.
    await page.mouse.move(5, 820);
    await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
    await page.waitForTimeout(6000);
    await expect(featuredLink(page)).toHaveAttribute("href", shown!);
    await page.getByRole("button", { name: text(locale, "masthead.resume") }).click();
    await page.mouse.move(5, 820);
    await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
    await expect(featuredLink(page)).not.toHaveAttribute("href", shown!, { timeout: 7000 });
  });
}

test("U4.4: under reduced motion nothing turns, so no pause is offered", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await openHome(page, "en");
  await expect(page.locator("[data-carousel-pause]")).toBeHidden();
});

// 061H U7.1: the idle suggestions keep one row where two would lift the bar over the page, and
// the page's padding follows the dock however tall a notice makes it.

/** The bottom of the heading and of the See all link of each row under the hero. */
async function rowHeadingBottoms(page: Page, locale: Locale): Promise<number[]> {
  const bottoms: number[] = [];
  for (const key of ["browse.ending_title", "browse.ranked_title"]) {
    const row = page.getByRole("region", { name: text(locale, key) });
    for (const part of [row.locator("h2"), row.getByRole("link", { name: new RegExp(text(locale, "browse.see_all")) })]) {
      const box = (await part.boundingBox())!;
      bottoms.push(box.y + box.height);
    }
  }
  return bottoms;
}

for (const locale of LOCALES) {
  test(`061H U7.1: ${locale} at 1440 × 824 the suggestions keep one row, clear of the headings under the hero`, async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 824 });
    await openHome(page, locale);
    expect((await suggestions(page).boundingBox())!.height).toBeLessThanOrEqual(44);
    const bottoms = await rowHeadingBottoms(page, locale);
    const top = await dockTop(page);
    for (const bottom of bottoms) expect(bottom).toBeLessThanOrEqual(top);
    const ask = (await page.locator("[data-ask-listing]").boundingBox())!;
    expect(ask.y + ask.height).toBeLessThanOrEqual(top);
  });

  for (const width of [768, 1023]) {
    test(`061H U7.1: ${locale} at ${width}px the suggestions scroll in one row, and focus never lands under the bar`, async ({ page }) => {
      await page.setViewportSize({ width, height: 824 });
      await openHome(page, locale);
      expect((await suggestions(page).boundingBox())!.height).toBeLessThanOrEqual(48);
      const top = await dockTop(page);
      for (let step = 0; step < 80; step += 1) {
        await page.keyboard.press("Tab");
        const focused = await page.evaluate(() => {
          const element = document.activeElement!;
          return { inDock: element.closest("[data-chat-dock]") !== null, bottom: element.getBoundingClientRect().bottom };
        });
        if (focused.inDock) break;
        expect(focused.bottom).toBeLessThanOrEqual(top);
      }
    });
  }
}

/** Where the focused suggestion sits once focus settles: how much of it and its 5px ring show
 * inside the scrolling row and the window, whether a tap at its centre reaches it, and the page's
 * scroll. Null when focus is not on a suggestion. */
async function focusedSuggestion(page: Page) {
  await page.waitForTimeout(150);
  return page.evaluate(() => {
    const chip = document.activeElement!;
    const row = chip.closest("[data-chat-dock] ul");
    if (!row) return null;
    const ring = 5;
    const box = chip.getBoundingClientRect();
    const rowBox = row.getBoundingClientRect();
    const centre = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2);
    return {
      name: chip.textContent,
      ringShows:
        box.left - ring >= Math.max(rowBox.left, 0) - 0.5 &&
        box.right + ring <= Math.min(rowBox.right, innerWidth) + 0.5 &&
        box.top - ring >= rowBox.top - 0.5 &&
        box.bottom + ring <= Math.min(rowBox.bottom, innerHeight) + 0.5,
      tapReachesIt: centre !== null && chip.contains(centre),
      pageScroll: scrollY,
    };
  });
}

for (const locale of LOCALES) {
  for (const [width, height] of [
    [320, 844],
    [390, 460],
    [768, 824],
  ]) {
    test(`061H U7.1, U7.2: ${locale} at ${width} × ${height} each suggestion reached by Tab or Shift+Tab shows whole with its ring, without moving the page`, async ({ page }) => {
      await page.emulateMedia({ reducedMotion: "reduce" });
      await page.setViewportSize({ width, height });
      await openHome(page, locale);
      await chatInput(page).focus();
      const pageScroll = await page.evaluate(() => scrollY);
      // Back from the bar to the first suggestion, past the agent mark, then forward to the last.
      const reached: (string | null)[] = [];
      for (let step = 0; step < 6 && reached.length < 4; step += 1) {
        await page.keyboard.press("Shift+Tab");
        const chip = await focusedSuggestion(page);
        if (!chip) continue;
        reached.push(chip.name);
        expect(chip, `Shift+Tab to ${chip.name}`).toEqual({ name: chip.name, ringShows: true, tapReachesIt: true, pageScroll });
      }
      expect(reached).toHaveLength(4);
      for (let step = 0; step < 3; step += 1) {
        await page.keyboard.press("Tab");
        const chip = await focusedSuggestion(page);
        expect(chip, `Tab to suggestion ${step + 2}`).toEqual({ name: reached[2 - step], ringShows: true, tapReachesIt: true, pageScroll });
      }
    });
  }
}

test("061H U7.1: at 320px a two-line notice raises the scroll padding and the page's end with the bar", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 740 });
  await openHome(page, "en");
  await send(page, "limit");
  await expect(page.locator("[data-chat-dock]").getByRole("button", { name: text("en", "chat.close"), exact: true })).toBeVisible();
  const top = await dockTop(page);
  const dockHeight = 740 - top;
  expect(dockHeight).toBeGreaterThan(144);
  const padding = await page.evaluate(() => parseFloat(getComputedStyle(document.documentElement).scrollPaddingBlockEnd));
  expect(padding).toBeGreaterThanOrEqual(dockHeight + 12);
  await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
  const lastCard = page.locator("#all-auctions article").last();
  expect((await lastCard.boundingBox())!.y + (await lastCard.boundingBox())!.height).toBeLessThanOrEqual(top);
});

const FAILED_PHOTO = {
  "404": { status: 404, contentType: "application/problem+json", body: "{}" },
  "decode failure": { status: 200, contentType: "image/png", body: "not an image" },
} as const;

/** Images on screen that the browser tried and could not show: a broken icon. */
function visibleBrokenImages(page: Page): Promise<string[]> {
  return page.evaluate(() =>
    [...document.querySelectorAll("img")]
      .filter((image) => image.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true }))
      .filter((image) => image.complete && image.naturalWidth === 0)
      .map((image) => image.src),
  );
}

for (const locale of LOCALES) {
  for (const [failure, answer] of Object.entries(FAILED_PHOTO)) {
    test(`U4.2b: ${locale}: a cover that fails (${failure}) beside working photos shows the fallback once; the viewer reaches the rest`, async ({ page }) => {
      await page.setViewportSize({ width: 1440, height: 900 });
      const photoRequests = new Map<string, number>();
      let failedCover = "";
      await page.route("**/listings/*/photos/**", (route) => {
        const url = new URL(route.request().url()).pathname;
        photoRequests.set(url, (photoRequests.get(url) ?? 0) + 1);
        failedCover ||= url;
        return url === failedCover ? route.fulfill(answer) : route.continue();
      });
      await page.goto(`/${locale}/listings/${LISTING_IDS.live}`);
      await page.waitForLoadState("networkidle");

      const fallback = text(locale, "card.no_photo");
      const cover = page.getByRole("button", { name: `${text(locale, "listing.photo_alt").replace("{number}", "1").replace("{count}", "5")} ${fallback}` });
      await expect(cover).toBeVisible();
      expect(await visibleBrokenImages(page)).toEqual([]);
      await expect(page.locator("main button img")).toHaveCount(4);

      await cover.click();
      const viewer = page.getByRole("dialog");
      await expect(viewer.getByText(fallback)).toBeVisible();
      await page.keyboard.press(locale === "he" ? "ArrowLeft" : "ArrowRight");
      await expect(viewer.locator("img")).toBeVisible();
      expect(await visibleBrokenImages(page)).toEqual([]);
      await page.keyboard.press("Escape");
      await expect(cover).toBeFocused();
      expect(photoRequests.get(failedCover)).toBe(1);
    });
  }
}
