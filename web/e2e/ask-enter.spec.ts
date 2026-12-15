import { expect, test, type Page, type Request } from "@playwright/test";
import { LISTING_IDS } from "../test/fixtures.mjs";
import { BUYER_ACCOUNT, LOCALES, openSignedIn, resetApi, signIn } from "./helpers";

// Spec 010 Q-1.a, spec 020 CB-6: Enter in the car page's chat bar does what clicking Ask does
// at that moment, in both languages, before and after the page hydrates.

const LIVE_LISTING = `/listings/${LISTING_IDS.live}`;
const QUESTIONS_PATH = `/api/listing${LIVE_LISTING}/questions`;

const ASK_BAR = {
  en: { label: "Ask about this car", button: "Ask", question: "Were there any claims on this car?" },
  he: { label: "שאלה על הרכב", button: "שליחה", question: "איזה דלק הרכב צורך?" },
};

const PENDING_SENTENCE = "Looking for the answer in this listing's sources";

test.beforeEach(async ({ request }) => {
  await resetApi(request);
});

function isQuestionPost(request: Request): boolean {
  return request.method() === "POST" && new URL(request.url()).pathname === QUESTIONS_PATH;
}

function questionItem(page: Page, text: string) {
  return page.locator("li[data-question-status]").filter({ hasText: text });
}

/** Every question text sent from now on, in order; the first one is held until `release`. */
async function holdFirstQuestion(page: Page): Promise<{ sentTexts: string[]; release: () => void }> {
  const sentTexts: string[] = [];
  let release!: () => void;
  const released = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route(`**${QUESTIONS_PATH}`, async (route) => {
    if (route.request().method() === "POST") {
      sentTexts.push(route.request().postDataJSON().text);
      if (sentTexts.length === 1) await released;
    }
    await route.continue();
  });
  return { sentTexts, release };
}

for (const locale of LOCALES) {
  test(`Q-1.a: Enter sends a question typed into the bar on /${locale}`, async ({ page }) => {
    const { label, question } = ASK_BAR[locale];
    await openSignedIn(page, BUYER_ACCOUNT, locale, LIVE_LISTING);
    const input = page.getByLabel(label);
    await input.pressSequentially(question);
    await expect(input).toHaveAttribute("dir", "auto");

    const sent = page.waitForRequest(isQuestionPost);
    await input.press("Enter");
    expect((await sent).postDataJSON()).toEqual({ accept_auction: true, text: question });
    await expect(questionItem(page, question)).toHaveAttribute("data-question-status", "answered");
    await expect(input).toHaveValue("");
  });
}

test("CB-6: Enter while an answer is pending sends nothing and keeps the new text, which Enter sends after the answer", async ({
  page,
}) => {
  const first = "Were there any claims on this car?";
  const second = "Is there a lien on the car?";
  await openSignedIn(page, BUYER_ACCOUNT, "en", LIVE_LISTING);
  const { sentTexts, release } = await holdFirstQuestion(page);
  const input = page.getByLabel(ASK_BAR.en.label);

  await input.fill(first);
  await input.press("Enter");
  // 065I: the conversation opens with the first question, so its turn says so too.
  await expect(page.getByText(PENDING_SENTENCE).first()).toBeVisible();
  await input.fill(second);
  await input.press("Enter");
  release();

  await expect(questionItem(page, first)).toHaveAttribute("data-question-status", "answered");
  await expect(input).toHaveValue(second);
  await expect(page.getByRole("button", { name: ASK_BAR.en.button, exact: true })).toBeEnabled();
  await input.press("Enter");
  await expect(questionItem(page, second)).toHaveAttribute("data-question-status", "not_provided");
  await expect(input).toHaveValue("");
  expect(sentTexts).toEqual([first, second]);
});

test("CB-6: before the page hydrates, Enter in the bar neither navigates nor reloads", async ({ page }) => {
  const { label, button, question } = ASK_BAR.en;
  await signIn(page, BUYER_ACCOUNT, "en");
  let loadScripts!: () => void;
  const deferredScripts = new Promise<void>((resolve) => {
    loadScripts = resolve;
  });
  await page.route("**/_next/static/**/*.js", async (route) => {
    await deferredScripts;
    await route.continue();
  });

  const input = page.getByLabel(label);
  const pageLoads: string[] = [];
  try {
    await page.goto(`/en${LIVE_LISTING}`, { waitUntil: "commit" });
    page.on("request", (request) => {
      if (request.isNavigationRequest()) pageLoads.push(request.url());
    });
    await input.fill(question);
    await input.press("Enter");
  } finally {
    loadScripts();
  }

  await expect(page.getByRole("button", { name: button, exact: true })).toBeEnabled();
  await expect(input).toHaveValue(question);
  const sent = page.waitForRequest(isQuestionPost);
  await input.press("Enter");
  expect((await sent).postDataJSON()).toEqual({ accept_auction: true, text: question });
  expect(pageLoads).toEqual([]);
  expect(new URL(page.url()).search).toBe("");
});

test("CB-6: an Enter that confirms an IME composition does not send", async ({ page }) => {
  const { label, question } = ASK_BAR.en;
  await openSignedIn(page, BUYER_ACCOUNT, "en", LIVE_LISTING);
  const sentTexts: string[] = [];
  page.on("request", (request) => {
    if (isQuestionPost(request)) sentTexts.push(request.postDataJSON().text);
  });
  const input = page.getByLabel(label);
  await input.fill(question);

  // What Chrome receives from an IME while it commits a word: a key down the IME has taken
  // (key code 229) and the committed text, with no Enter character of its own.
  const browser = await page.context().newCDPSession(page);
  await browser.send("Input.imeSetComposition", { text: " かな", selectionStart: 3, selectionEnd: 3 });
  await browser.send("Input.dispatchKeyEvent", { type: "rawKeyDown", key: "Enter", code: "Enter", windowsVirtualKeyCode: 229 });
  await browser.send("Input.insertText", { text: " かな" });
  await browser.send("Input.dispatchKeyEvent", { type: "keyUp", key: "Enter", code: "Enter", windowsVirtualKeyCode: 13 });
  await expect(input).toHaveValue(`${question} かな`);

  const sent = page.waitForRequest(isQuestionPost);
  await input.press("Enter");
  expect((await sent).postDataJSON()).toEqual({ accept_auction: true, text: `${question} かな` });
  expect(sentTexts).toEqual([`${question} かな`]);
});
