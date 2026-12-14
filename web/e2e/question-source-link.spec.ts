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
// Asked after QUESTION, so that QUESTION falls below the list's first three.
const LATER_QUESTIONS = {
  en: ["What fuel does it take?", "How many keys come with it?", "Is the test valid?"],
  he: ["איזה דלק הרכב צורך?", "כמה מפתחות יש לרכב?", "האם הטסט בתוקף?"],
};
const CAR_A = LISTING_IDS.live;
const CAR_B = LISTING_IDS.endingSoon;
const PHONE = { width: 390, height: 844 };
// A phone's touchscreen, so a tap is a real touch, not a mouse click.
const TOUCH_PHONE = { viewport: PHONE, hasTouch: true, isMobile: true };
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

/** Opens car A's conversation, asks about claims and returns the answer's sources link. With
 * `older`, three more questions follow, so the claims question is the fourth newest on the car. */
async function askOnCarA(page: Page, locale: Locale, { older = false } = {}) {
  await signIn(page, BUYER_ACCOUNT, locale);
  await page.goto(`/${locale}/listings/${CAR_A}`);
  await page.waitForLoadState("networkidle");
  await toggle(page).click();
  await expect(conversation(page)).toBeVisible();
  await send(page, QUESTION[locale]);
  if (older) for (const text of LATER_QUESTIONS[locale]) await send(page, text);
  await expect(sourcesLink(page, locale)).toHaveCount(older ? 4 : 1);
  return sourcesLink(page, locale).first();
}

const listedQuestions = (page: Page) => page.locator("main li[id^='question-']");
const showMore = (page: Page) => page.getByRole("button", { name: /^Show \d+ more questions?$|^עוד (\d+ שאלות|שאלה אחת)$/ });
const historyLength = (page: Page) => page.evaluate(() => window.history.length);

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
    test.use(TOUCH_PHONE);

    for (const activation of ["tap", "Enter"] as const) {
      test(`CV13: ${activation} on the sources link shows Car and the question; Back returns to Chat`, async ({ page }) => {
        const link = await askOnCarA(page, locale);
        const href = (await link.getAttribute("href")) ?? "";
        expect(href).toMatch(new RegExp(`^/${locale}/listings/${CAR_A}#question-`));
        const chatTop = await page.evaluate(() => window.scrollY);

        const entries = await historyLength(page);
        if (activation === "tap") await link.tap();
        else {
          await link.focus();
          await page.keyboard.press("Enter");
        }

        await expect(paneButton(page, locale, "pane_car")).toHaveAttribute("aria-pressed", "true");
        await expect(conversation(page)).toBeHidden();
        await expectQuestionShown(page, href);
        expect(await historyLength(page)).toBe(entries + 1);

        await page.goBack();
        await expect(page).toHaveURL((url) => url.pathname === `/${locale}/listings/${CAR_A}` && url.hash === "");
        await expect(paneButton(page, locale, "pane_chat")).toHaveAttribute("aria-pressed", "true");
        await expect(conversation(page).locator('li[data-turn="question"]')).toHaveCount(1);
        await expect(link).toBeInViewport();
        expect(await page.evaluate(() => window.scrollY)).toBe(chatTop);

        // Forward goes back to the question, Car in front, and Back again to the chat.
        await page.goForward();
        await expect(paneButton(page, locale, "pane_car")).toHaveAttribute("aria-pressed", "true");
        await expect(conversation(page)).toBeHidden();
        await expectQuestionShown(page, href);
        await page.goBack();
        await expect(paneButton(page, locale, "pane_chat")).toHaveAttribute("aria-pressed", "true");
        await expect(link).toBeInViewport();
        expect(await page.evaluate(() => window.scrollY)).toBe(chatTop);
        expect(await historyLength(page)).toBe(entries + 1);
      });
    }

    test("CV13: a second link followed after switching back to Chat keeps Back to the first link's chat", async ({ page }) => {
      const first = await askOnCarA(page, locale);
      await send(page, LATER_QUESTIONS[locale][0]);
      const second = sourcesLink(page, locale).nth(1);
      const firstHref = (await first.getAttribute("href")) ?? "";
      const secondHref = (await second.getAttribute("href")) ?? "";
      const chatTop = await page.evaluate(() => window.scrollY);
      const entries = await historyLength(page);

      await first.tap();
      await expectQuestionShown(page, firstHref);
      // The pane button changes the pane, not the address, which stays on the first question.
      await paneButton(page, locale, "pane_chat").click();
      await expect(conversation(page)).toBeVisible();
      await second.tap();
      await expect(paneButton(page, locale, "pane_car")).toHaveAttribute("aria-pressed", "true");
      await expectQuestionShown(page, secondHref);
      expect(await historyLength(page)).toBe(entries + 2);

      await page.goBack();
      await expect(paneButton(page, locale, "pane_car")).toHaveAttribute("aria-pressed", "true");
      await expectQuestionShown(page, firstHref);
      await page.goBack();
      await expect(page).toHaveURL((url) => url.pathname === `/${locale}/listings/${CAR_A}` && url.hash === "");
      await expect(paneButton(page, locale, "pane_chat")).toHaveAttribute("aria-pressed", "true");
      await expect(first).toBeInViewport();
      expect(await page.evaluate(() => window.scrollY)).toBe(chatTop);

      await page.goForward();
      await expect(paneButton(page, locale, "pane_car")).toHaveAttribute("aria-pressed", "true");
      await expectQuestionShown(page, firstHref);
      await page.goForward();
      await expectQuestionShown(page, secondHref);
      expect(await historyLength(page)).toBe(entries + 2);
    });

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

      await sourcesLink(page, locale).tap();
      await expect(page.locator("main h1")).toHaveText(titleA);
      await expect(paneButton(page, locale, "pane_car")).toHaveAttribute("aria-pressed", "true");
      await expectQuestionShown(page, href);

      await page.goBack();
      await expect(page).toHaveURL(new RegExp(`${CAR_B}$`));
      await expect(paneButton(page, locale, "pane_chat")).toHaveAttribute("aria-pressed", "true");
      await expect(sourcesLink(page, locale)).toBeVisible();

      await page.goForward();
      await expect(page.locator("main h1")).toHaveText(titleA);
      await expect(paneButton(page, locale, "pane_car")).toHaveAttribute("aria-pressed", "true");
      await expectQuestionShown(page, href);
    });

    test("CV13: an older question below the first three is shown, and Show more goes on from there", async ({ page }) => {
      const link = await askOnCarA(page, locale, { older: true });
      const href = (await link.getAttribute("href")) ?? "";
      await link.tap();
      await expect(paneButton(page, locale, "pane_car")).toHaveAttribute("aria-pressed", "true");
      await expectQuestionShown(page, href);
      // Seven questions: the claims question is the fourth, so the list opens to six, not all.
      await expect(listedQuestions(page)).toHaveCount(6);
      await showMore(page).click();
      await expect(listedQuestions(page)).toHaveCount(7);
      await expect(showMore(page)).toHaveCount(0);

      // Back keeps the list as far as it was opened; Forward shows the question again.
      await page.goBack();
      await expect(paneButton(page, locale, "pane_chat")).toHaveAttribute("aria-pressed", "true");
      await page.goForward();
      await expectQuestionShown(page, href);
      await expect(listedQuestions(page)).toHaveCount(7);
    });

    test("CV13: an older question of another car opens that car on the question, also after Back and Forward", async ({ page }) => {
      const link = await askOnCarA(page, locale, { older: true });
      const href = (await link.getAttribute("href")) ?? "";
      const titleA = (await page.locator("main h1").textContent()) ?? "";
      await paneButton(page, locale, "pane_car").click();
      await page.locator("header").getByRole("link", { name: "TurboBid" }).click();
      await page.locator(`main a[href$="/listings/${CAR_B}"]`).first().click();
      await expect(page).toHaveURL(new RegExp(`${CAR_B}$`));
      await toggle(page).click();
      await expect(conversation(page)).toBeVisible();

      await sourcesLink(page, locale).first().tap();
      await expect(page.locator("main h1")).toHaveText(titleA);
      await expectQuestionShown(page, href);

      await page.goBack();
      await expect(page).toHaveURL(new RegExp(`${CAR_B}$`));
      await expect(paneButton(page, locale, "pane_chat")).toHaveAttribute("aria-pressed", "true");
      await page.goForward();
      await expect(page.locator("main h1")).toHaveText(titleA);
      await expect(paneButton(page, locale, "pane_car")).toHaveAttribute("aria-pressed", "true");
      await expectQuestionShown(page, href);
    });

    test("CV13: a removed question leaves the car's page where it is, with nothing waiting to jump", async ({ page }) => {
      const link = await askOnCarA(page, locale);
      await paneButton(page, locale, "pane_car").click();
      const asked = listedQuestions(page).filter({ hasText: QUESTION[locale] });
      await // 061E: Remove is named by its word and the question it removes.
      asked.getByRole("button", { name: new RegExp(`^${words(locale, "questions").remove} `) }).click();
      await page.getByRole("button", { name: words(locale, "questions").remove_confirm }).click();
      await expect(asked).toHaveCount(0);
      await paneButton(page, locale, "pane_chat").click();

      await link.tap();
      await expect(paneButton(page, locale, "pane_car")).toHaveAttribute("aria-pressed", "true");
      await expect(listedQuestions(page)).toHaveCount(3);
      await expect(page.locator("li[id^='question-']:focus")).toHaveCount(0);
      // The ended request does not come back with a later change of pane.
      const top = await page.evaluate(() => window.scrollY);
      await paneButton(page, locale, "pane_chat").click();
      await paneButton(page, locale, "pane_car").click();
      await expect(page.locator("li[id^='question-']:focus")).toHaveCount(0);
      expect(await page.evaluate(() => window.scrollY)).toBe(top);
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

  test.describe(`${locale}, desktop, older question`, () => {
    test.use({ viewport: DESKTOP });

    test("CV13: an older question opens the list as far as it and shows it beside the chat", async ({ page }) => {
      const link = await askOnCarA(page, locale, { older: true });
      const href = (await link.getAttribute("href")) ?? "";
      await link.click();
      await expectQuestionShown(page, href);
      await expect(listedQuestions(page)).toHaveCount(6);
      await expect(conversation(page)).toBeVisible();
      await page.goBack();
      await page.goForward();
      await expectQuestionShown(page, href);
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
