import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page, type Request } from "@playwright/test";
import { readCatalogue } from "../scripts/check-catalogues.mjs";
import { LISTING_IDS } from "../test/fixtures.mjs";
import { BUYER_ACCOUNT, LOCALES, resetApi, SELLER_ACCOUNT, signIn } from "./helpers";

// Spec 059C: Ask about the car on show, and the lilac mark that opens and closes the
// conversation, against the mock API in both languages. The baseline features five ranked cars
// (059B raises it to seven), so "the last car" stands for vehicle seven here.

type Locale = (typeof LOCALES)[number];

const CATALOGUE = { en: readCatalogue("en"), he: readCatalogue("he") };
const QUESTION = { en: "Were there any claims on this car?", he: "היו תביעות על הרכב?" };
const CAR_A = LISTING_IDS.live;
const CAR_B = LISTING_IDS.endingSoon;
const DESKTOP = { width: 1366, height: 900 };
const PHONE = { width: 390, height: 844 };

function words(locale: Locale) {
  return CATALOGUE[locale].conversation as Record<string, string>;
}

function masthead(locale: Locale) {
  return CATALOGUE[locale].masthead as Record<string, string>;
}

const chatInput = (page: Page) => page.locator("#chat-bar-input");
const conversation = (page: Page) => page.getByTestId("conversation");
const toggle = (page: Page) => page.locator("#chat-bar [data-agent-toggle]");
const askLink = (page: Page) => page.locator("[data-ask-listing]");
const logo = (page: Page) => page.locator("header").getByRole("link", { name: "TurboBid" });

/** The path and body of every matching POST from now on, in order. */
function recordPosts(page: Page, matches: (path: string) => boolean): { path: string; body: unknown }[] {
  const posts: { path: string; body: unknown }[] = [];
  page.on("request", (request: Request) => {
    const path = new URL(request.url()).pathname;
    if (request.method() === "POST" && matches(path)) posts.push({ path, body: request.postDataJSON() });
  });
  return posts;
}

const isFind = (path: string) => path.endsWith("/listings/find");
const isQuestion = (path: string) => path.endsWith("/questions");

async function send(page: Page, text: string) {
  await chatInput(page).fill(text);
  await chatInput(page).press("Enter");
  await expect(page.locator("#chat-bar")).toHaveAttribute("aria-busy", "false");
}

async function expectNoSidewaysScroll(page: Page) {
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(overflow).toBeLessThanOrEqual(0);
}

async function expectNothingSerious(page: Page) {
  const scan = await new AxeBuilder({ page }).analyze();
  const serious = scan.violations.filter((violation) => ["serious", "critical"].includes(violation.impact ?? ""));
  expect(serious.map(({ id, nodes }) => `${id}: ${nodes.map((node) => node.target).join(", ")}`)).toEqual([]);
}

/** Opens the home page with its clock paused and the carousel's timer just started. */
async function openHomeOnPausedClock(page: Page, locale: Locale) {
  await page.clock.install();
  await page.goto(`/${locale}`);
  await page.waitForLoadState("networkidle");
  await page.clock.pauseAt(await page.evaluate(() => Date.now() + 1000));
  // Pointing at the carousel and away starts its 5 seconds afresh.
  await page.getByRole("region", { name: masthead(locale).on_sale }).hover();
  await page.mouse.move(1, 1);
}

/** Shows the last featured car and waits until 4.99 s into it. */
async function reachLastCarAt499(page: Page, locale: Locale): Promise<string> {
  const indicators = page.getByRole("region", { name: masthead(locale).on_sale }).locator("button[aria-label]");
  const featured = await indicators.count();
  for (let car = 1; car < featured; car++) await page.clock.runFor(5000);
  await page.clock.runFor(4990);
  await expect(indicators.last()).toHaveAttribute("aria-current", "true");
  return (await askLink(page).getAttribute("data-ask-listing")) ?? "";
}

test.beforeEach(async ({ request }) => {
  await resetApi(request, { extraLive: 5 });
});

for (const locale of LOCALES) {
  test.describe(`${locale}, desktop`, () => {
    test.use({ viewport: DESKTOP });

    test("059C C1: Ask at 4.99 s pins that car's page, subject and question; Back features it again", async ({ page }) => {
      await signIn(page, BUYER_ACCOUNT, locale);
      await openHomeOnPausedClock(page, locale);
      const target = await reachLastCarAt499(page, locale);
      await expect(page.locator(`[data-listing="${target}"]`)).toBeVisible();
      const finds = recordPosts(page, isFind);
      const questions = recordPosts(page, isQuestion);

      await askLink(page).click();
      await expect(page).toHaveURL(`/${locale}/listings/${target}`);
      await expect(conversation(page)).toBeVisible();
      await expect(conversation(page).locator("li[data-turn]")).toHaveCount(0);
      await expect(conversation(page)).toContainText(words(locale).empty_listing);
      await expect(chatInput(page)).toBeFocused();
      await expect(toggle(page)).toHaveAttribute("aria-expanded", "true");
      const title = (await page.locator("main h1").textContent()) ?? "";
      await expect(page.getByTestId("chat-context")).toContainText(title);

      // 30 seconds and a focus change later, the conversation is still this car's.
      await page.clock.runFor(30_000);
      await page.keyboard.press("Shift+Tab");
      await page.locator("main h1").click();
      await expect(page).toHaveURL(`/${locale}/listings/${target}`);
      await expect(page.getByTestId("chat-context")).toContainText(title);

      await send(page, QUESTION[locale]);
      expect(questions).toEqual([
        { path: `/api/listing/listings/${target}/questions`, body: { accept_auction: true, text: QUESTION[locale] } },
      ]);
      expect(finds).toEqual([]);

      await page.goBack();
      await expect(page).toHaveURL(`/${locale}`);
      await expect(askLink(page)).toHaveAttribute("data-ask-listing", target);
      await page.clock.runFor(4999);
      await expect(askLink(page)).toHaveAttribute("data-ask-listing", target);
      await page.clock.runFor(1);
      await expect(askLink(page)).not.toHaveAttribute("data-ask-listing", target);
      expect(finds).toEqual([]);
    });

    test("059C C1 with 059A: Ask on a later car, the logo, an ordinary car, then Back starts at the first car", async ({ page }) => {
      await page.goto(`/${locale}`);
      await page.waitForLoadState("networkidle");
      const first = (await askLink(page).getAttribute("data-ask-listing")) ?? "";
      await page.getByRole("button", { name: masthead(locale).next }).click();
      const later = (await askLink(page).getAttribute("data-ask-listing")) ?? "";
      expect(later).not.toBe(first);
      await askLink(page).click();
      await expect(page).toHaveURL(`/${locale}/listings/${later}`);
      await expect(conversation(page)).toBeVisible();

      await logo(page).click();
      await expect(page).toHaveURL(`/${locale}`);
      await expect(conversation(page)).toHaveCount(0);
      await expect(askLink(page)).toHaveAttribute("data-ask-listing", first);
      await page.locator(`main a[href$="/listings/${CAR_B}"]`).first().click();
      await expect(page).toHaveURL(new RegExp(`${CAR_B}$`));
      await expect(conversation(page)).toHaveCount(0);
      await page.goBack();
      await expect(page).toHaveURL(`/${locale}`);
      await expect(askLink(page)).toHaveAttribute("data-ask-listing", first);
    });

    test("059C C1 with 059A: Ask after the logo opens that car's conversation", async ({ page }) => {
      await page.goto(`/${locale}/listings/${CAR_A}`);
      await page.waitForLoadState("networkidle");
      await logo(page).click();
      await expect(page).toHaveURL(`/${locale}`);
      const target = (await askLink(page).getAttribute("data-ask-listing")) ?? "";
      await askLink(page).click();
      await expect(page).toHaveURL(`/${locale}/listings/${target}`);
      await expect(conversation(page)).toBeVisible();
      await expect(chatInput(page)).toBeFocused();
    });

    test("059C C2 with 059A: after Back restores the place, the mark keeps it, across 1199 and 1200px", async ({ page }) => {
      await page.goto(`/${locale}`);
      await page.waitForLoadState("networkidle");
      const car = page.locator(`#all-auctions a[href$="/listings/${CAR_B}"]`).first();
      await car.scrollIntoViewIfNeeded();
      await page.evaluate(() => window.scrollBy(0, 200));
      const place = await page.evaluate(() => Math.round(window.scrollY));
      expect(place).toBeGreaterThan(300);
      await car.click();
      await expect(page).toHaveURL(new RegExp(`${CAR_B}$`));
      await page.goBack();
      await expect(page).toHaveURL(`/${locale}`);
      const near = (value: number) => Math.abs(value - place) <= 4;
      const windowPlace = () => page.evaluate(() => Math.round(window.scrollY));
      const column = page.locator("[data-conversation] > div").last();
      const columnPlace = () => column.evaluate((element) => Math.round(element.scrollTop));
      await expect.poll(async () => near(await windowPlace())).toBe(true);

      await toggle(page).click();
      await expect(conversation(page)).toBeVisible();
      await expect.poll(async () => near(await columnPlace())).toBe(true);
      await toggle(page).click();
      await expect(conversation(page)).toHaveCount(0);
      await expect.poll(async () => near(await windowPlace())).toBe(true);

      // 1199px: one pane at a time. The chat comes first, and the results come back in place.
      await page.setViewportSize({ width: 1199, height: 900 });
      await toggle(page).click();
      await expect(conversation(page)).toBeVisible();
      const switcher = page.getByRole("group", { name: words(locale).pane_label });
      await switcher.getByRole("button", { name: words(locale).pane_results }).click();
      await expect(conversation(page)).toBeHidden();
      await expect.poll(async () => near(await windowPlace())).toBe(true);
      // 1200px: the column beside the chat keeps the same place.
      await page.setViewportSize({ width: 1200, height: 900 });
      await expect(conversation(page)).toBeVisible();
      await expect.poll(async () => near(await columnPlace())).toBe(true);
      await toggle(page).click();
      await expect.poll(async () => near(await windowPlace())).toBe(true);
    });

    test("059C C2: the mark opens and closes at 0, 1 and 2 turns, keeps the draft and the place", async ({ page }) => {
      await signIn(page, BUYER_ACCOUNT, locale);
      const questions = recordPosts(page, isQuestion);
      await page.goto(`/${locale}/listings/${CAR_A}`);
      await page.waitForLoadState("networkidle");
      await expect(conversation(page)).toHaveCount(0);
      await expect(toggle(page)).toHaveAccessibleName(words(locale).open_conversation);
      await chatInput(page).fill("draft");
      await page.evaluate(() => window.scrollTo(0, 600));

      // Ten rapid round trips at zero turns.
      for (let round = 0; round < 10; round++) await toggle(page).click();
      await expect(conversation(page)).toHaveCount(0);
      await toggle(page).click();
      await expect(conversation(page)).toBeVisible();
      await expect(conversation(page).locator("li[data-turn]")).toHaveCount(0);
      const column = page.locator("[data-conversation] > div").last();
      await expect.poll(() => column.evaluate((element) => element.scrollTop)).toBeGreaterThan(500);
      await toggle(page).click();
      await expect(conversation(page)).toHaveCount(0);
      await expect.poll(() => page.evaluate(() => window.scrollY)).toBeGreaterThan(500);
      await expect(chatInput(page)).toHaveValue("draft");
      await expect(toggle(page)).toBeFocused();
      expect(questions).toEqual([]);

      // One turn, then a new draft survives a round trip.
      await send(page, QUESTION[locale]);
      await chatInput(page).fill("second draft");
      await toggle(page).click();
      await expect(conversation(page).locator("li[data-turn]")).toHaveCount(1);
      await toggle(page).click();
      await expect(conversation(page)).toHaveCount(0);
      await expect(chatInput(page)).toHaveValue("second draft");

      // Toggling while a question waits sends nothing more and duplicates nothing.
      let release: () => void = () => {};
      const held = new Promise<void>((resolve) => (release = resolve));
      await page.route(`**/api/listing/listings/${CAR_A}/questions`, async (route) => {
        if (route.request().method() !== "POST") return route.continue();
        await held;
        await route.continue();
      });
      await chatInput(page).fill("is this plugin?");
      await chatInput(page).press("Enter");
      await expect(page.locator("#chat-bar")).toHaveAttribute("aria-busy", "true");
      for (let round = 0; round < 3; round++) await toggle(page).click();
      release();
      await expect(page.locator("#chat-bar")).toHaveAttribute("aria-busy", "false");
      await expect(conversation(page).locator("li[data-turn]")).toHaveCount(2);
      expect(questions).toHaveLength(2);

      // Across 1200px the mark still toggles the same input.
      await chatInput(page).fill("third draft");
      await page.setViewportSize({ width: 1199, height: 900 });
      await expect(toggle(page)).toHaveAccessibleName(words(locale).show_chat);
      await toggle(page).click();
      await expect(conversation(page)).toBeVisible();
      await toggle(page).click();
      await expect(conversation(page)).toHaveCount(0);
      await page.setViewportSize(DESKTOP);
      await toggle(page).click();
      await expect(conversation(page)).toBeVisible();
      await expect(chatInput(page)).toHaveCount(1);
      await expect(chatInput(page)).toHaveValue("third draft");
      expect(questions).toHaveLength(2);
      await expectNothingSerious(page);
    });

    test("059C C3: a slow answer on A stays with A; B's question carries B only, through history and language", async ({ page }) => {
      await signIn(page, BUYER_ACCOUNT, locale);
      const questions = recordPosts(page, isQuestion);
      let release: () => void = () => {};
      const held = new Promise<void>((resolve) => (release = resolve));
      await page.route(`**/api/listing/listings/${CAR_A}/questions`, async (route) => {
        if (route.request().method() !== "POST") return route.continue();
        await held;
        await route.continue();
      });
      await page.goto(`/${locale}/listings/${CAR_A}`);
      await page.waitForLoadState("networkidle");
      const titleA = (await page.locator("main h1").textContent()) ?? "";
      await chatInput(page).fill(QUESTION[locale]);
      await chatInput(page).press("Enter");

      await page.locator("header").getByRole("link", { name: "TurboBid" }).click();
      await expect(page).toHaveURL(`/${locale}`);
      await page.locator(`main a[href$="/listings/${CAR_B}"]`).first().click();
      await expect(page).toHaveURL(new RegExp(`${CAR_B}$`));
      const titleB = (await page.locator("main h1").textContent()) ?? "";
      release();
      await expect.poll(() => questions.length).toBe(1);
      await toggle(page).click();
      // A's answer settles A's turn in the history and nowhere on B's page.
      const turnA = conversation(page).locator('li[data-turn="question"]');
      await expect(turnA).toHaveCount(1);
      await expect(turnA).toContainText(QUESTION[locale]);
      await expect(page.getByTestId("chat-context")).toContainText(titleB);
      await expect(page.locator("main")).not.toContainText(QUESTION[locale]);

      await send(page, "is this plugin?");
      // The divider names B where the subject changes from A.
      await expect(conversation(page).locator("li bdi").last()).toHaveText(titleB);
      expect(questions[1]).toEqual({ path: `/api/listing/listings/${CAR_B}/questions`, body: { accept_auction: true, text: "is this plugin?" } });

      // Back and Forward keep each page's own car as the subject.
      await page.goBack();
      await expect(page).toHaveURL(`/${locale}`);
      await page.goBack();
      await expect(page).toHaveURL(new RegExp(`${CAR_A}$`));
      await expect(page.getByTestId("chat-context")).toContainText(titleA);
      await page.goForward();
      await expect(page).toHaveURL(`/${locale}`);
      await page.goForward();
      await expect(page).toHaveURL(new RegExp(`${CAR_B}$`));
      await expect(page.getByTestId("chat-context")).toContainText(titleB);

      // The other language keeps the history and B as the subject.
      const other = locale === "he" ? "en" : "he";
      await page.locator(`header a[hreflang="${other}"]`).click();
      await expect(page).toHaveURL(`/${other}/listings/${CAR_B}`);
      await expect(conversation(page).locator("li[data-turn]")).toHaveCount(2);
      await send(page, "automatic?");
      expect(questions).toHaveLength(3);
      expect(questions[2].path).toBe(`/api/listing/listings/${CAR_B}/questions`);
    });

    test("059C C4: a guest is asked to sign in, back to the same car, and nothing is posted", async ({ page }) => {
      const questions = recordPosts(page, isQuestion);
      await page.goto(`/${locale}`);
      await page.waitForLoadState("networkidle");
      const target = (await askLink(page).getAttribute("data-ask-listing")) ?? "";
      await askLink(page).click();
      await expect(page).toHaveURL(`/${locale}/listings/${target}`);
      await expect(chatInput(page)).toBeFocused();
      await chatInput(page).fill(QUESTION[locale]);
      await chatInput(page).press("Enter");
      const signInLink = page.getByRole("link", { name: (CATALOGUE[locale].questions as Record<string, string>).sign_in_to_ask });
      await expect(signInLink).toHaveAttribute("href", new RegExp(`next=%2Flistings%2F${target}`));
      expect(questions).toEqual([]);
    });

    test("059C C4: the seller's own car offers its management, never a question box", async ({ page }) => {
      await signIn(page, SELLER_ACCOUNT, locale);
      await page.goto(`/${locale}`);
      await page.waitForLoadState("networkidle");
      const target = (await askLink(page).getAttribute("data-ask-listing")) ?? "";
      await askLink(page).click();
      await expect(page).toHaveURL(`/${locale}/listings/${target}`);
      await expect(conversation(page)).toBeVisible();
      await expect(page.locator("#chat-bar")).toHaveCount(0);
      await expect(page.getByTestId("no-questions").getByRole("link", { name: words(locale).manage_listing }))
        .toHaveAttribute("href", `/${locale}/sell/${target}`);
    });

    test("059C C4: a closed car in an open conversation says so and leads back to the live auctions", async ({ page }) => {
      await page.goto(`/${locale}`);
      await page.waitForLoadState("networkidle");
      await toggle(page).click();
      await expect(conversation(page)).toBeVisible();
      // 065A: closed auctions are a link on the home page's list.
      await page.locator("main").getByRole("link", { name: (CATALOGUE[locale].header as Record<string, string>).closed }).click();
      await page.locator(`main a[href$="/listings/${LISTING_IDS.sold}"]`).first().click();
      await expect(page).toHaveURL(new RegExp(`${LISTING_IDS.sold}$`));
      await expect(conversation(page)).toBeVisible();
      await expect(page.locator("#chat-bar")).toHaveCount(0);
      const line = page.getByTestId("no-questions");
      await expect(line).toContainText(words(locale).cannot_ask);
      await expect(line.getByRole("link", { name: words(locale).browse_live })).toHaveAttribute("href", `/${locale}`);
    });

    test("059C C4: a car that vanishes mid-navigation opens no conversation, and the request is spent", async ({ page, request }) => {
      await page.goto(`/${locale}`);
      await page.waitForLoadState("networkidle");
      const target = (await askLink(page).getAttribute("data-ask-listing")) ?? "";
      await page.route(`**/listings/${target}**`, async (route) => {
        if (route.request().resourceType() === "fetch") await resetApi(request, { noLive: true });
        await route.continue();
      });
      await askLink(page).click();
      await expect(page.getByRole("link", { name: (CATALOGUE[locale].not_found as Record<string, string>).back })).toBeVisible();
      await expect(conversation(page)).toHaveCount(0);
      await page.unroute(`**/listings/${target}**`);
      await resetApi(request, { extraLive: 5 });
      await page.goto(`/${locale}/listings/${CAR_A}`);
      await expect(conversation(page)).toHaveCount(0);
    });

    test("059C C4: an offline question is kept for a retry, which posts once", async ({ page }) => {
      await signIn(page, BUYER_ACCOUNT, locale);
      const questions = recordPosts(page, isQuestion);
      await page.goto(`/${locale}/listings/${CAR_A}`);
      await page.waitForLoadState("networkidle");
      let attempts = 0;
      await page.route(`**/api/listing/listings/${CAR_A}/questions`, async (route) => {
        if (route.request().method() !== "POST") return route.continue();
        attempts++;
        if (attempts === 1) return route.abort("internetdisconnected");
        await route.continue();
      });
      await send(page, QUESTION[locale]);
      await expect(chatInput(page)).toHaveValue(QUESTION[locale]);
      await chatInput(page).press("Enter");
      await expect(page.locator("#chat-bar")).toHaveAttribute("aria-busy", "false");
      await expect(chatInput(page)).toHaveValue("");
      expect(questions).toHaveLength(2);
      expect(attempts).toBe(2);
    });
  });

  test.describe(`${locale}, phone`, () => {
    test.use({ viewport: PHONE, isMobile: true, hasTouch: true });

    test("059C C4: Ask shows the chat first; an ordinary visit shows the car; the mark switches back", async ({ page }) => {
      await signIn(page, BUYER_ACCOUNT, locale);
      await page.goto(`/${locale}`);
      await page.waitForLoadState("networkidle");
      const target = (await askLink(page).getAttribute("data-ask-listing")) ?? "";
      await askLink(page).tap();
      await expect(page).toHaveURL(`/${locale}/listings/${target}`);
      const switcher = page.getByRole("group", { name: words(locale).pane_label });
      await expect(switcher.getByRole("button", { name: words(locale).pane_chat })).toHaveAttribute("aria-pressed", "true");
      await expect(conversation(page)).toBeVisible();
      await expect(page.locator("main")).toBeHidden();
      await expect(chatInput(page)).toBeFocused();
      await expect(conversation(page).locator("#chat-bar")).toBeInViewport({ ratio: 1 });
      await expect(toggle(page)).toHaveAccessibleName(words(locale).close_conversation);
      await expectNoSidewaysScroll(page);
      await expectNothingSerious(page);

      await chatInput(page).fill("draft");
      await switcher.getByRole("button", { name: words(locale).pane_car }).tap();
      await expect(toggle(page)).toHaveAccessibleName(words(locale).show_chat);
      await toggle(page).tap();
      await expect(conversation(page)).toBeVisible();
      await toggle(page).tap();
      await expect(conversation(page)).toHaveCount(0);
      await expect(page.locator("main")).toBeVisible();
      await expect(chatInput(page)).toHaveValue("draft");

      // An ordinary visit to another car opens on the car.
      await page.goto(`/${locale}/listings/${CAR_B}`);
      await expect(conversation(page)).toHaveCount(0);
      await expect(page.locator("main h1")).toBeVisible();
      await expect(toggle(page)).toHaveAccessibleName(words(locale).open_conversation);
    });
  });
}
