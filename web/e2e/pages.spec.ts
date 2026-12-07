import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";
import { LISTING_IDS } from "../test/fixtures.mjs";
import { BUYER_ACCOUNT, LOCALES, PAGES, resetApi, signIn } from "./helpers";

test.beforeEach(async ({ request }) => {
  await resetApi(request);
});

test.describe("AC-9: sign up and sign out", () => {
  test("sign up shows the display name; sign out brings back the signed-out header", async ({ page }) => {
    await page.goto("/en/sign-up");
    await page.getByLabel("Email").fill("noa@example.test");
    await page.getByLabel("Display name").fill("Noa");
    await page.getByLabel("Password").fill("long-enough-password");
    await page.getByRole("button", { name: "Create account" }).click();

    await expect(page).toHaveURL("/en");
    await page.locator("header").getByRole("button", { name: "Noa" }).click();
    await expect(page.locator("header")).toContainText("Signed in as Noa");
    await page.getByRole("button", { name: "Sign out" }).click();
    await expect(page.locator("header").getByRole("link", { name: "Sign in" })).toBeVisible();
  });

  test("a 422 shows each field's message next to its field", async ({ page }) => {
    await page.goto("/en/sign-up");
    await page.getByLabel("Email").fill("noa@invalid.test");
    await page.getByLabel("Display name").fill("No");
    await page.getByLabel("Password").fill("long-enough-password");
    await page.getByRole("button", { name: "Create account" }).click();

    await expect(page.locator("main").getByRole("alert")).toHaveText("Some fields need a change.");
    await expect(page.getByLabel("Email")).toHaveAccessibleDescription("This value is not valid.");
    await expect(page.getByLabel("Display name")).toHaveAccessibleDescription(/This is too short\./);
  });
});

test("U-1.a: browse and a listing with its badges and bid history work signed out", async ({ page }) => {
  await page.goto("/en");
  const cards = page.locator("#all-auctions article");
  await expect(cards).toHaveCount(2);
  await cards.first().click();
  await expect(page).toHaveURL(`/en/listings/${LISTING_IDS.live}`);
  await expect(page.locator("details")).toHaveCount(3);
  await expect(page.getByRole("table")).toContainText("Avi Buyer");
  await expect(page.getByRole("link", { name: "Sign in to bid" })).toBeVisible();
});

test("I-4.a, I-5.a: on the Hebrew listing page no left-to-right date holds a Hebrew letter", async ({ page }) => {
  await page.goto(`/he/listings/${LISTING_IDS.live}`);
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
        await page.locator("details").evaluateAll((rows) => rows.forEach((row) => row.setAttribute("open", "")));
        const results = await new AxeBuilder({ page }).analyze();
        const serious = results.violations.filter((violation) =>
          ["serious", "critical"].includes(violation.impact ?? ""),
        );
        expect(serious.map(({ id, nodes }) => `${id}: ${nodes.map((node) => node.target).join(", ")}`)).toEqual([]);
      });
    }
  }

  test("a bid can be placed with the keyboard alone", async ({ page }) => {
    await signIn(page, BUYER_ACCOUNT, "en", `/listings/${LISTING_IDS.live}`);
    const amount = page.getByLabel("Your bid (NIS)");
    await expect(amount).toHaveValue("73000");
    for (let presses = 0; presses < 60 && !(await amount.evaluate((input) => input === document.activeElement)); presses++) {
      await page.keyboard.press("Tab");
    }
    await expect(amount).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(page.locator("aside").getByRole("status")).toHaveText("Your bid of ₪73,000 is the highest.");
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
        await page.locator("details").evaluateAll((rows) => rows.forEach((row) => row.setAttribute("open", "")));
        const overflow = await page.evaluate(
          () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
        );
        expect(overflow).toBe(0);
      });
    }

    test(`/${locale}: the bid bar is reachable on a phone`, async ({ page }) => {
      await signIn(page, BUYER_ACCOUNT, locale, `/listings/${LISTING_IDS.live}`);
      await page.goto(`/${locale}/listings/${LISTING_IDS.live}`);
      const button = page.locator("aside form button[type=submit]");
      await expect(button).toBeInViewport();
      await page.mouse.wheel(0, 3000);
      await expect(button).toBeInViewport();
    });
  }
});
