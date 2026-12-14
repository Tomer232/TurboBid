import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { LISTING_IDS } from "../test/fixtures.mjs";
import { BUYER_ACCOUNT, LOCALES, openBadgeRows, PAGES, resetApi, signIn, signUpNewBidder, waitForSteadyColours } from "./helpers";

test.beforeEach(async ({ request }) => {
  await resetApi(request);
});

/** Opens every folded part of the page (the badge rows, the badge panels, the bid history, the
 * documents section and its first document), so the checks see all of it. */
async function openEveryPanel(page: Page): Promise<void> {
  await openBadgeRows(page);
  await page
    .locator('[id^="badge-panel-"], #bid-panel')
    .evaluateAll((panels) => panels.forEach((panel) => panel.removeAttribute("hidden")));
  const documentButtons = page.locator('section[aria-labelledby="documents-heading"] button');
  if ((await documentButtons.count()) > 0) {
    await documentButtons.first().click();
    if ((await documentButtons.count()) > 1) await documentButtons.nth(1).click();
  }
}

test.describe("AC-9: sign up and sign out", () => {
  test("sign up shows the display name; sign out brings back the signed-out header", async ({ page }) => {
    await page.goto("/en/sign-up");
    await page.getByLabel("Email").fill("noa@example.test");
    await page.getByLabel("Display name").fill("Noa");
    await page.getByLabel("Password").fill("long-enough-password");
    await page.getByRole("button", { name: "Create account" }).click();

    await expect(page).toHaveURL("/en");
    await page.locator("header").getByRole("button", { name: "Noa" }).click();
    await expect(page.getByRole("menu")).toContainText("Signed in as Noa");
    await page.getByRole("menuitem", { name: "Sign out" }).click();
    await expect(page.locator("header").getByRole("link", { name: "Sign in" })).toBeVisible();
  });

  test("a 422 shows each field's message next to its field", async ({ page }) => {
    await page.goto("/en/sign-up");
    await page.getByLabel("Email").fill("noa@invalid.test");
    await page.getByLabel("Display name").fill("No");
    await page.getByLabel("Password").fill("long-enough-password");
    await page.getByRole("button", { name: "Create account" }).click();

    await expect(page.locator("main").getByRole("alert")).toHaveText("Some fields need a change.");
    await expect(page.getByLabel("Email")).toHaveAccessibleDescription(
      "We'll send a confirmation email from AWS Notifications. Click its link once to get TurboBid emails. This value is not valid.",
    );
    await expect(page.getByLabel("Display name")).toHaveAccessibleDescription(/This is too short\./);
  });
});

test("U-1.a: browse and a listing with its badges and bid history work signed out", async ({ page }) => {
  await page.goto("/en");
  const cards = page.locator("#all-auctions article");
  await expect(cards).toHaveCount(2);
  await cards.first().click();
  await expect(page).toHaveURL(`/en/listings/${LISTING_IDS.live}`);
  await expect(page.locator("[data-badge-row] button[data-badge]")).toHaveCount(2);
  await page.getByTestId("bid-count").click();
  await expect(page.getByRole("table")).toContainText("Avi Buyer");
  await expect(page.getByRole("link", { name: "Sign in to bid" })).toBeVisible();
});

test("I-4.a, I-5.a: on the Hebrew listing page no left-to-right date holds a Hebrew letter", async ({ page }) => {
  await page.goto(`/he/listings/${LISTING_IDS.live}`);
  await page.getByTestId("bid-count").click();
  await expect(page.getByRole("table")).toBeVisible();
  // Any text with a year is a date here; the scrambled form also carried the year.
  const dates = await page
    .locator('[dir="ltr"]')
    .filter({ hasText: /\b20\d{2}\b/ })
    .allTextContents();
  expect(dates.length).toBeGreaterThan(0);
  for (const date of dates) expect(date).not.toMatch(/[֐-׿]/);
});

test.describe("AC-17: accessibility", () => {
  for (const locale of LOCALES) {
    for (const path of PAGES) {
      test(`axe finds nothing serious on /${locale}${path}`, async ({ page }) => {
        await page.goto(`/${locale}${path}`);
        await openEveryPanel(page);
        await waitForSteadyColours(page);
        const results = await new AxeBuilder({ page }).analyze();
        const serious = results.violations.filter((violation) =>
          ["serious", "critical"].includes(violation.impact ?? ""),
        );
        expect(serious.map(({ id, nodes }) => `${id}: ${nodes.map((node) => node.target).join(", ")}`)).toEqual([]);
      });
    }
  }

  test("a bid can be placed with the keyboard alone", async ({ page, request }) => {
    // 056 Demo G: the fixtures' buyer leads this car, and the leader cannot bid.
    await signIn(page, await signUpNewBidder(request), "en", `/listings/${LISTING_IDS.live}`);
    const placeBid = page.getByRole("button", { name: "Place bid" });
    await expect(placeBid).toBeVisible();
    for (let presses = 0; presses < 60 && !(await placeBid.evaluate((button) => button === document.activeElement)); presses++) {
      await page.keyboard.press("Tab");
    }
    await expect(placeBid).toBeFocused();
    await page.keyboard.press("Enter");
    const amount = page.getByLabel("Your bid (NIS)");
    await expect(amount).toHaveValue("73000");
    await page.keyboard.press("Tab");
    await expect(amount).toBeFocused();
    await page.keyboard.press("Enter");
    // Spec 044 CF-4: the dialog opens on Edit, so Confirm takes a deliberate Tab first.
    await expect(page.getByRole("button", { name: "Edit" })).toBeFocused();
    await page.keyboard.press("Tab");
    await page.keyboard.press("Enter");
    await expect(page.locator("#bid-panel").getByRole("status")).toHaveText("Your bid of ₪73,000 is the highest.");
    await expect(page.getByTestId("current-price")).toHaveText("₪73,000");
    await expect(page.getByRole("table")).toContainText("₪73,000");
  });
});

test.describe("AC-18: 360px wide", () => {
  test.use({ viewport: { width: 360, height: 740 } });

  for (const locale of LOCALES) {
    for (const path of PAGES) {
      test(`/${locale}${path} does not scroll sideways`, async ({ page }) => {
        await page.goto(`/${locale}${path}`);
        await openEveryPanel(page);
        const overflow = await page.evaluate(
          () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
        );
        expect(overflow).toBe(0);
      });
    }

    test(`/${locale}: on a phone the chat bar is the car page's only fixed element (CP-11)`, async ({ page }) => {
      await signIn(page, BUYER_ACCOUNT, locale, `/listings/${LISTING_IDS.live}`);
      await page.goto(`/${locale}/listings/${LISTING_IDS.live}`);
      const fixed = await page.evaluate(() =>
        [...document.querySelectorAll("body *")]
          .filter((element) => ["fixed", "sticky"].includes(getComputedStyle(element).position))
          .filter((element) => element.getBoundingClientRect().height > 0)
          // The bar's dock holds the bar; the haze is the bar's backdrop and takes no click.
          .every((element) => element.querySelector("#chat-bar") || element.getAttribute("aria-hidden") === "true"),
      );
      expect(fixed).toBe(true);
      await page.mouse.wheel(0, 3000);
      await expect(page.locator("#chat-bar")).toBeInViewport();
      await expect(page.getByTestId("current-price")).not.toBeInViewport();
    });
  }
});
