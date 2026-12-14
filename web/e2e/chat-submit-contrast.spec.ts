import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { LISTING_IDS } from "../test/fixtures.mjs";
import { BUYER_ACCOUNT, LOCALES, openSignedIn, resetApi } from "./helpers";

// Spec 061 C AC-17: the chat bar's send button turns from disabled to enabled on hydration and
// after every answer. A colour fade between the two states swaps text and fill and passes through
// a frame below 2:1, which axe flags when it scans during the fade. The button changes colour at
// once instead, so no frame of it is ever low in contrast.

const LIVE_LISTING = `/listings/${LISTING_IDS.live}`;
const QUESTIONS_PATH = `/api/listing${LIVE_LISTING}/questions`;
const SUBMIT = '#chat-bar button[type="submit"]';
const ASK_LABEL = { en: "Ask about this car", he: "שאלה על הרכב" };
const QUESTION = { en: "Were there any claims on this car?", he: "איזה דלק הרכב צורך?" };

test.beforeEach(async ({ request, page }) => {
  await resetApi(request);
  // Records every transition that starts on the send button, from the first paint on.
  await page.addInitScript((selector) => {
    const started: string[] = [];
    Object.assign(window, { submitTransitions: started });
    document.addEventListener(
      "transitionrun",
      (event) => {
        if ((event.target as Element).matches?.(selector)) started.push(event.propertyName);
      },
      true,
    );
  }, SUBMIT);
});

function submitTransitions(page: Page): Promise<string[]> {
  return page.evaluate(() => (window as unknown as { submitTransitions: string[] }).submitTransitions);
}

async function contrastViolations(page: Page): Promise<string[]> {
  const results = await new AxeBuilder({ page }).include("#chat-bar").withRules(["color-contrast"]).analyze();
  return results.violations.flatMap((violation) => violation.nodes.map((node) => node.target.join(" ")));
}

/** The colour a token resolves to, in the form getComputedStyle reports. */
function tokenColour(page: Page, token: string): Promise<string> {
  return page.evaluate((name) => {
    const probe = document.createElement("div");
    probe.style.backgroundColor = `var(${name})`;
    document.body.append(probe);
    const colour = getComputedStyle(probe).backgroundColor;
    probe.remove();
    return colour;
  }, token);
}

for (const locale of LOCALES) {
  test(`AC-17: home's send button enables on hydration with no colour fade on /${locale}`, async ({ page }) => {
    await page.goto(`/${locale}`);
    const submit = page.locator(SUBMIT);
    await expect(submit).toBeEnabled();

    expect(await contrastViolations(page)).toEqual([]);
    expect(await submitTransitions(page)).toEqual([]);
    await expect(submit).toHaveCSS("background-color", await tokenColour(page, "--ink"));
    await expect(submit).toHaveCSS("color", await tokenColour(page, "--surface-0"));
  });

  test(`AC-17: hovering the send button still reaches its hover colour on /${locale}`, async ({ page }) => {
    await page.goto(`/${locale}`);
    const submit = page.locator(SUBMIT);
    await expect(submit).toBeEnabled();
    await submit.hover();
    await expect(submit).toHaveCSS("background-color", await tokenColour(page, "--ink-soft"));
  });

  test(`AC-17: the Ask button goes pending and back with no colour fade on /${locale}`, async ({ page }) => {
    await openSignedIn(page, BUYER_ACCOUNT, locale, LIVE_LISTING);
    let release!: () => void;
    const released = new Promise<void>((resolve) => {
      release = resolve;
    });
    await page.route(`**${QUESTIONS_PATH}`, async (route) => {
      if (route.request().method() === "POST") await released;
      await route.continue();
    });
    const submit = page.locator(SUBMIT);
    await page.getByLabel(ASK_LABEL[locale]).fill(QUESTION[locale]);
    await submit.click();

    await expect(submit).toBeDisabled();
    expect(await contrastViolations(page)).toEqual([]);
    release();
    await expect(page.locator("li[data-question-status]").filter({ hasText: QUESTION[locale] })).toHaveAttribute(
      "data-question-status",
      /answered|not_provided/,
    );
    await page.getByLabel(ASK_LABEL[locale]).fill(QUESTION[locale]);
    await expect(submit).toBeEnabled();
    expect(await contrastViolations(page)).toEqual([]);
    expect(await submitTransitions(page)).toEqual([]);
  });
}
