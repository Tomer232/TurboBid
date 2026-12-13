import { expect, test, type Page } from "@playwright/test";
import { readCatalogue } from "../scripts/check-catalogues.mjs";
import { LISTING_IDS } from "../test/fixtures.mjs";
import { BUYER_ACCOUNT, LOCALES, resetApi, signIn } from "./helpers";

// Audit row CV13 (spec 056L): "See the answer's sources" under a question turn leads to that
// question on its car's page. On a narrow screen that means bringing the Car pane forward and
// the question into view; on a wide one the split layout stays. Back returns to where the link
// was. Against the mock API in both languages.

type Locale = (typeof LOCALES)[number];

const CATALOGUE = { en: readCatalogue("en"), he: readCatalogue("he") };
const QUESTION = { en: "Were there any claims on this car?", he: "היו תביעות על הרכב?" };
const CAR_A = LISTING_IDS.live;
const CAR_B = LISTING_IDS.endingSoon;
const PHONE = { width: 390, height: 844 };
const DESKTOP = { width: 1280, height: 720 };

function words(locale: Locale, section: "conversation" | "questions") {
  return CATALOGUE[locale][section] as Record<string, string>;
}

const chatInput = (page: Page) => page.locator("#chat-bar-input");
const conversation = (page: Page) => page.getByTestId("conversation");
const toggle = (page: Page) => page.locator("#chat-bar [data-agent-toggle]");
const sourcesLink = (page: Page, locale: Locale) =>
  conversation(page).getByRole("link", { name: words(locale, "questions").see_in_list, exact: true });
const paneButton = (page: Page, locale: Locale, pane: "pane_chat" | "pane_car") =>
  page.getByRole("group", { name: words(locale, "conversation").pane_label }).getByRole("button", { name: words(locale, "conversation")[pane] });

async function send(page: Page, text: string) {
  await chatInput(page).fill(text);
  await chatInput(page).press("Enter");
  await expect(page.locator("#chat-bar")).toHaveAttribute("aria-busy", "false");
}

/** Opens car A's conversation, asks about claims and returns the answer's sources link. */
async function askOnCarA(page: Page, locale: Locale) {
  await signIn(page, BUYER_ACCOUNT, locale);
  await page.goto(`/${locale}/listings/${CAR_A}`);
  await page.waitForLoadState("networkidle");
  await toggle(page).click();
  await expect(conversation(page)).toBeVisible();
  await send(page, QUESTION[locale]);
  await expect(sourcesLink(page, locale)).toHaveCount(1);
  return sourcesLink(page, locale);
}

/** The question the link names, on its car's page: shown, its top in the window, and focused. */
async function expectQuestionShown(page: Page, href: string) {
  const anchor = href.split("#")[1];
  await expect(page).toHaveURL((url) => url.pathname + url.hash === href);
  const target = page.locator(`[id="${anchor}"]`);
  await expect(target).toBeVisible();
  await expect(target).toBeFocused();
  // The question and the first lines of its answer and quotes are on screen, not just its edge.
  await expect(target.getByText(/\S/).first()).toBeInViewport();
  const top = await target.evaluate((element) => element.getBoundingClientRect().top);
  expect(top).toBeGreaterThanOrEqual(0);
  expect(top).toBeLessThan(page.viewportSize()!.height / 2);
}

test.beforeEach(async ({ request }) => {
  await resetApi(request);
});

for (const locale of LOCALES) {
  test.describe(`${locale}, phone`, () => {
    test.use({ viewport: PHONE });

    for (const activation of ["tap", "Enter"] as const) {
      test(`CV13: ${activation} on the sources link shows Car and the question; Back returns to Chat`, async ({ page }) => {
        const link = await askOnCarA(page, locale);
        const href = (await link.getAttribute("href")) ?? "";
        expect(href).toMatch(new RegExp(`^/${locale}/listings/${CAR_A}#question-`));
        const chatTop = await page.evaluate(() => window.scrollY);

        if (activation === "tap") await link.click();
        else {
          await link.focus();
          await page.keyboard.press("Enter");
        }

        await expect(paneButton(page, locale, "pane_car")).toHaveAttribute("aria-pressed", "true");
        await expect(conversation(page)).toBeHidden();
        await expectQuestionShown(page, href);

        await page.goBack();
        await expect(page).toHaveURL((url) => url.pathname === `/${locale}/listings/${CAR_A}` && url.hash === "");
        await expect(paneButton(page, locale, "pane_chat")).toHaveAttribute("aria-pressed", "true");
        await expect(conversation(page).locator('li[data-turn="question"]')).toHaveCount(1);
        await expect(link).toBeInViewport();
        expect(await page.evaluate(() => window.scrollY)).toBe(chatTop);
      });
    }

    test("CV13: from another car the link opens the asked car on its question; Back returns to Chat there", async ({ page }) => {
      const link = await askOnCarA(page, locale);
      const href = (await link.getAttribute("href")) ?? "";
      const titleA = (await page.locator("main h1").textContent()) ?? "";
      // Through the app, not a reload, so the conversation is kept.
      await paneButton(page, locale, "pane_car").click();
      await page.locator("header").getByRole("link", { name: "TurboBid" }).click();
      await expect(page).toHaveURL(`/${locale}`);
      await page.locator(`main a[href$="/listings/${CAR_B}"]`).first().click();
      await expect(page).toHaveURL(new RegExp(`${CAR_B}$`));
      await toggle(page).click();
      await expect(conversation(page)).toBeVisible();

      await sourcesLink(page, locale).click();
      await expect(page.locator("main h1")).toHaveText(titleA);
      await expect(paneButton(page, locale, "pane_car")).toHaveAttribute("aria-pressed", "true");
      await expectQuestionShown(page, href);

      await page.goBack();
      await expect(page).toHaveURL(new RegExp(`${CAR_B}$`));
      await expect(paneButton(page, locale, "pane_chat")).toHaveAttribute("aria-pressed", "true");
      await expect(sourcesLink(page, locale)).toBeVisible();
    });

    test("CV13: a modified click opens the question in a new tab and leaves this one on Chat", async ({ page, context }) => {
      const link = await askOnCarA(page, locale);
      const href = (await link.getAttribute("href")) ?? "";
      const address = page.url();
      const opened = context.waitForEvent("page");
      await link.click({ modifiers: ["ControlOrMeta"] });
      const tab = await opened;
      await tab.waitForLoadState();
      expect(new URL(tab.url()).pathname + new URL(tab.url()).hash).toBe(href);
      expect(page.url()).toBe(address);
      await expect(paneButton(page, locale, "pane_chat")).toHaveAttribute("aria-pressed", "true");
      await expect(conversation(page)).toBeVisible();
    });
  });

  test.describe(`${locale}, desktop`, () => {
    test.use({ viewport: DESKTOP });

    test("CV13: the sources link keeps the chat beside the car and shows the question", async ({ page }) => {
      const link = await askOnCarA(page, locale);
      const href = (await link.getAttribute("href")) ?? "";
      await link.click();
      await expectQuestionShown(page, href);
      await expect(conversation(page)).toBeVisible();
      await expect(conversation(page).locator('li[data-turn="question"]')).toHaveCount(1);

      await page.goBack();
      await expect(page).toHaveURL((url) => url.pathname === `/${locale}/listings/${CAR_A}` && url.hash === "");
      await expect(conversation(page)).toBeVisible();
    });

    test("CV13: from another car the link opens the asked car on its question beside the chat", async ({ page }) => {
      const link = await askOnCarA(page, locale);
      const href = (await link.getAttribute("href")) ?? "";
      const titleA = (await page.locator("main h1").textContent()) ?? "";
      await page.locator("header").getByRole("link", { name: "TurboBid" }).click();
      await page.locator(`main a[href$="/listings/${CAR_B}"]`).first().click();
      await expect(page).toHaveURL(new RegExp(`${CAR_B}$`));
      await toggle(page).click();
      await expect(conversation(page)).toBeVisible();

      await sourcesLink(page, locale).click();
      await expect(page.locator("main h1")).toHaveText(titleA);
      await expectQuestionShown(page, href);
      await expect(conversation(page)).toBeVisible();
    });
  });

  // §2: one pane at a time below 1200px, the split from 1200px.
  for (const width of [1199, 1200]) {
    test(`CV13 ${locale} at ${width}px: the sources link shows the question in that width's layout`, async ({ page }) => {
      await page.setViewportSize({ width, height: 800 });
      const link = await askOnCarA(page, locale);
      const href = (await link.getAttribute("href")) ?? "";
      await link.click();
      await expectQuestionShown(page, href);
      if (width < 1200) await expect(paneButton(page, locale, "pane_car")).toHaveAttribute("aria-pressed", "true");
      else await expect(conversation(page)).toBeVisible();
    });
  }
}
