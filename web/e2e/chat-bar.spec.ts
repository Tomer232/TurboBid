import { expect, test, type Page } from "@playwright/test";
import { LISTING_IDS } from "../test/fixtures.mjs";
import { BUYER_ACCOUNT, LOCALES, resetApi, signIn } from "./helpers";

// Spec 020 CB-4.a: on a phone the bar's whole placeholder is visible, and an empty input
// follows the page's direction so a Hebrew placeholder is never cut at its start.

const PHONE_WIDTHS = [320, 360, 390];

const SELL_PLACEHOLDER = { en: "Your answer", he: "התשובה שלכם" };

// Under 360px the full find prompt is cut beside the bar's two tools, so 059 PT-1's short buyer
// hint takes its place there; the input's accessible name stays the full description.
const FIND_PROMPT = {
  en: { full: "Type your search here", short: "Find a car", name: "Describe the car you need" },
  he: { full: "איזה רכב מחפשים?", short: "חיפוש רכב", name: "תיאור הרכב שמחפשים" },
};

test.beforeEach(async ({ request }) => {
  await resetApi(request);
});

function chatInput(page: Page) {
  return page.locator('#chat-bar input[type="text"]');
}

/** The placeholder's rendered width and the width of the input's content box, in px. Chrome's
 * scrollWidth ignores the placeholder, so the text is measured with the input's own font. */
async function placeholderFit(page: Page): Promise<{ textWidth: number; contentWidth: number }> {
  return chatInput(page).evaluate((input: HTMLInputElement) => {
    const style = getComputedStyle(input);
    const context = document.createElement("canvas").getContext("2d");
    if (!context) throw new Error("No 2D canvas context");
    context.font = `${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
    const padding = parseFloat(style.paddingInlineStart) + parseFloat(style.paddingInlineEnd);
    return {
      textWidth: context.measureText(input.placeholder).width,
      contentWidth: input.clientWidth - padding,
    };
  });
}

async function expectPlaceholderFits(page: Page, locale: string) {
  const input = chatInput(page);
  await expect(input).toHaveValue("");
  await expect(input).toHaveCSS("direction", locale === "he" ? "rtl" : "ltr");
  const { textWidth, contentWidth } = await placeholderFit(page);
  expect(textWidth, `placeholder "${await input.getAttribute("placeholder")}"`).toBeLessThanOrEqual(contentWidth);
}

for (const width of PHONE_WIDTHS) {
  for (const locale of LOCALES) {
    test.describe(`CB-4.a at ${width}px on /${locale}`, () => {
      test.use({ viewport: { width, height: 844 } });

      test("the car page's question placeholder fits", async ({ page }) => {
        await page.goto(`/${locale}/listings/${LISTING_IDS.live}`);
        await expectPlaceholderFits(page, locale);
      });

      test("home's find placeholder fits", async ({ page }) => {
        await page.goto(`/${locale}`);
        await expectPlaceholderFits(page, locale);
      });

      test("the sell answer placeholder fits", async ({ page }) => {
        await signIn(page, BUYER_ACCOUNT, locale);
        await page.goto(`/${locale}`);
        await page.waitForLoadState("networkidle");
        await chatInput(page).fill("I want to sell my car");
        await chatInput(page).press("Enter");
        await expect(chatInput(page)).toHaveAttribute("placeholder", SELL_PLACEHOLDER[locale]);
        await chatInput(page).fill("");
        await expectPlaceholderFits(page, locale);
      });

      test("the find placeholder fits with history open and closed", async ({ page }) => {
        await page.goto(`/${locale}`);
        await page.waitForLoadState("networkidle");
        const input = chatInput(page);
        await input.fill(locale === "he" ? "מכונית ספורט" : "sports car");
        await input.press("Enter");
        const history = page.locator("#chat-bar button[title]");
        await history.click();
        await expect(page.getByTestId("conversation")).toBeVisible();
        await input.fill("");
        await expectPlaceholderFits(page, locale);
        await page.getByRole("button", { name: locale === "he" ? "הסתרת השיחה" : "Hide conversation" }).click();
        await expect(history).toBeVisible();
        await expectPlaceholderFits(page, locale);
      });
    });
  }
}

for (const locale of LOCALES) {
  test(`CB-4.a on /${locale}: home's find prompt is the short one under 360px and the full one from 360px`, async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 844 });
    await page.goto(`/${locale}`);
    const input = page.getByRole("textbox", { name: FIND_PROMPT[locale].name, exact: true });
    await expect(input).toHaveAttribute("placeholder", FIND_PROMPT[locale].short);
    await expectPlaceholderFits(page, locale);

    await page.setViewportSize({ width: 360, height: 844 });
    await expect(input).toHaveAttribute("placeholder", FIND_PROMPT[locale].full);
    await expectPlaceholderFits(page, locale);
  });
}
