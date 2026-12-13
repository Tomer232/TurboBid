import { expect, test, type Locator, type Page } from "@playwright/test";
import { LISTING_IDS } from "../test/fixtures.mjs";
import { resetApi } from "./helpers";

// 062A X2: the masthead's Ask under a lost car, on touch and after language switches.

const COPY = {
  en: { region: "On sale now", next: "Next car" },
  he: { region: "במכירה עכשיו", next: "הרכב הבא" },
};
type Locale = keyof typeof COPY;
const LOCALES = ["en", "he"] as const;

const region = (page: Page, locale: Locale): Locator => page.getByRole("region", { name: COPY[locale].region });
const askLink = (page: Page) => page.locator("[data-ask-listing]");
const shownId = (page: Page) => page.getByRole("heading", { level: 1 }).getByRole("link").getAttribute("data-listing");
const currentIndicator = (page: Page, locale: Locale) =>
  region(page, locale).locator("button[aria-label]").evaluateAll((buttons) =>
    buttons.findIndex((button) => button.getAttribute("aria-current") === "true"),
  );

function recordPosts(page: Page): string[] {
  const posts: string[] = [];
  page.on("request", (request) => {
    if (request.method() === "POST") posts.push(new URL(request.url()).pathname);
  });
  return posts;
}

async function openOnEndingSoon(page: Page, locale: Locale) {
  await page.setViewportSize({ width: 1366, height: 900 });
  await page.clock.install();
  await page.goto(`/${locale}`);
  await page.waitForLoadState("networkidle");
  await region(page, locale).getByRole("button", { name: COPY[locale].next }).click();
  await expect(askLink(page)).toHaveAttribute("data-ask-listing", LISTING_IDS.endingSoon);
}

async function activeDescription(page: Page): Promise<string> {
  return page.evaluate(() => {
    const element = document.activeElement;
    if (!element || element === document.body) return "body";
    return `${element.tagName.toLowerCase()}:${element.getAttribute("aria-label") ?? element.textContent?.trim().slice(0, 40)}`;
  });
}

for (const locale of LOCALES) {
  test.describe(`062A X2 ${locale}: the focused Ask disappears with its car`, () => {
    test.beforeEach(async ({ request }) => resetApi(request, { extraLive: 7 }));

    test("Tab recovers inside the page and rotation resumes once focus and pointer leave", async ({ page }) => {
      await openOnEndingSoon(page, locale);
      await askLink(page).focus();
      await page.mouse.move(1, 1);
      await page.clock.fastForward("31:00");
      await expect(askLink(page)).not.toHaveAttribute("data-ask-listing", LISTING_IDS.endingSoon);
      const afterLoss = await activeDescription(page);
      await page.keyboard.press("Tab");
      const afterTab = await activeDescription(page);
      console.log(`X2-FOCUS ${locale}: after loss: ${afterLoss}; after Tab: ${afterTab}`);
      expect(afterTab).not.toBe("body");
      // Leave the masthead by keyboard focus and pointer, then the carousel must move on.
      await page.locator("#all-auctions").evaluate((element) => {
        element.setAttribute("tabindex", "-1");
        (element as HTMLElement).focus();
      });
      const before = await shownId(page);
      await page.clock.runFor(5100);
      await expect.poll(() => shownId(page)).not.toBe(before);
    });

    test("with no further key press, rotation resumes after the focused Ask is removed", async ({ page }) => {
      await openOnEndingSoon(page, locale);
      await askLink(page).focus();
      await page.mouse.move(1, 1);
      await page.clock.fastForward("31:00");
      await expect(askLink(page)).not.toHaveAttribute("data-ask-listing", LISTING_IDS.endingSoon);
      const before = await shownId(page);
      await page.clock.runFor(5100);
      await expect.poll(() => shownId(page)).not.toBe(before);
    });

    test("the same loss with focus on the car's own link (pre-key control)", async ({ page }) => {
      await openOnEndingSoon(page, locale);
      await page.getByRole("heading", { level: 1 }).getByRole("link").focus();
      await page.mouse.move(1, 1);
      await page.clock.fastForward("31:00");
      await expect(askLink(page)).not.toHaveAttribute("data-ask-listing", LISTING_IDS.endingSoon);
      console.log(`X2-LINK ${locale}: after loss: ${await activeDescription(page)}`);
      const before = await shownId(page);
      await page.clock.runFor(5100);
      await expect.poll(() => shownId(page)).not.toBe(before);
    });

    test("clicking outside after the loss lets rotation resume", async ({ page }) => {
      await openOnEndingSoon(page, locale);
      await askLink(page).focus();
      await page.mouse.move(1, 1);
      await page.clock.fastForward("31:00");
      await expect(askLink(page)).not.toHaveAttribute("data-ask-listing", LISTING_IDS.endingSoon);
      await page.locator("#all-auctions").click();
      await page.mouse.move(1, 1);
      const before = await shownId(page);
      await page.clock.runFor(5100);
      await expect.poll(() => shownId(page)).not.toBe(before);
    });
  });

  test.describe(`062A X2 ${locale}: touch press held on Ask while its car ends`, () => {
    test.use({ hasTouch: true });
    test.beforeEach(async ({ request }) => resetApi(request, { extraLive: 7 }));

    test("release opens no car, posts nothing and leaves no Back target", async ({ page }) => {
      await openOnEndingSoon(page, locale);
      const posts = recordPosts(page);
      const historyBefore = await page.evaluate(() => history.length);
      const box = (await askLink(page).boundingBox())!;
      const point = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
      const cdp = await page.context().newCDPSession(page);
      await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [point] });
      await page.clock.fastForward("31:00");
      await expect(askLink(page)).not.toHaveAttribute("data-ask-listing", LISTING_IDS.endingSoon);
      await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
      await page.clock.runFor(1000);
      await expect(page).toHaveURL(new RegExp(`/${locale}$`));
      await expect(page.getByTestId("conversation")).toHaveCount(0);
      expect(posts.filter((path) => /questions|find|chat/.test(path))).toEqual([]);
      expect(await page.evaluate(() => history.length)).toBe(historyBefore);
    });
  });
}

test.describe("062A X2: no doubled effects after switching languages", () => {
  test.beforeEach(async ({ request }) => resetApi(request, { extraLive: 7, disclosure: "audi" }));

  test("he → en → he: one step per Next, one per 5 s, one tip, one composer, one question", async ({ page }) => {
    await page.setViewportSize({ width: 1366, height: 900 });
    await page.clock.install();
    await page.goto("/he");
    await page.waitForLoadState("networkidle");
    for (const [from, to] of [["he", "en"], ["en", "he"], ["he", "en"]] as const) {
      await page.locator(`header a[hreflang="${to}"]`).click();
      await expect(page).toHaveURL(`/${to}`);
      await expect(page.locator("html")).toHaveAttribute("lang", to);
      void from;
    }
    const locale: Locale = "en";
    await page.mouse.move(1, 1);
    const start = await currentIndicator(page, locale);
    await region(page, locale).getByRole("button", { name: COPY[locale].next }).click();
    await expect.poll(() => currentIndicator(page, locale)).toBe(start + 1);
    await page.mouse.move(1, 1);
    await page.locator("#all-auctions").evaluate((element) => {
      element.setAttribute("tabindex", "-1");
      (element as HTMLElement).focus();
    });
    await page.clock.runFor(5100);
    await expect.poll(() => currentIndicator(page, locale)).toBe(start + 2);
    await page.clock.runFor(5000);
    await expect.poll(() => currentIndicator(page, locale)).toBe(start + 3);

    await expect(page.locator("#chat-bar-input")).toHaveCount(1);
    const posts = recordPosts(page);
    const target = await askLink(page).getAttribute("data-ask-listing");
    await askLink(page).click();
    await expect(page).toHaveURL(`/en/listings/${target}`);
    await expect(page.getByTestId("conversation")).toHaveCount(1);
    await expect(page.locator("#chat-bar-input")).toHaveCount(1);
    expect(await page.evaluate(() => history.length)).toBeGreaterThan(1);
    expect(posts.filter((path) => /questions|find/.test(path))).toEqual([]);
    const toggle = page.locator("#chat-bar [data-agent-toggle]");
    await expect(toggle).toHaveAttribute("aria-expanded", "true");
    await toggle.click();
    await expect(toggle).toHaveAttribute("aria-expanded", "false");
    await toggle.click();
    await expect(toggle).toHaveAttribute("aria-expanded", "true");
  });
});
