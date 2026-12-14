import { expect, test } from "@playwright/test";
import { LISTING_IDS } from "../test/fixtures.mjs";
import {
  BUYER_ACCOUNT,
  expectOnlyItsOwnLanguage,
  languageCalls,
  LOCALES,
  PAGES,
  resetApi,
  SELLER_ACCOUNT,
  signIn,
} from "./helpers";

test.beforeEach(async ({ request }) => {
  await resetApi(request);
});

test.describe("AC-1: / goes to a locale", () => {
  test("Accept-Language en-US and no cookie goes to /en", async ({ request }) => {
    const response = await request.get("/", { headers: { "Accept-Language": "en-US,en;q=0.9" }, maxRedirects: 0 });
    expect(response.status()).toBeGreaterThanOrEqual(300);
    expect(new URL(response.headers().location, "http://x").pathname).toBe("/en");
  });

  test("no Accept-Language goes to /he", async ({ request }) => {
    const response = await request.get("/", { headers: { "Accept-Language": "" }, maxRedirects: 0 });
    expect(new URL(response.headers().location, "http://x").pathname).toBe("/he");
  });

  test("the NEXT_LOCALE=en cookie wins over the header", async ({ request }) => {
    const response = await request.get("/", {
      headers: { "Accept-Language": "he-IL,he", Cookie: "NEXT_LOCALE=en" },
      maxRedirects: 0,
    });
    expect(new URL(response.headers().location, "http://x").pathname).toBe("/en");
  });
});

test.describe("AC-2 (I-13): every 010a page in both locales", () => {
  for (const locale of LOCALES) {
    for (const path of PAGES) {
      test(`/${locale}${path}`, async ({ page }) => {
        await page.goto(`/${locale}${path}`);
        await expect(page.locator("html")).toHaveAttribute("lang", locale);
        await expect(page.locator("html")).toHaveAttribute("dir", locale === "he" ? "rtl" : "ltr");
        await expectOnlyItsOwnLanguage(page, locale);
      });
    }
  }
});

test.describe("AC-4: the language switch", () => {
  // A query a sign-in's way back may keep (056 Demo B keeps only the list's own parameters).
  const listingPath = `/listings/${LISTING_IDS.live}?status=closed`;

  test("keeps the page and its query string", async ({ page }) => {
    await page.goto(`/he${listingPath}`);
    await page.getByRole("link", { name: "English" }).click();
    await expect(page).toHaveURL(`/en${listingPath}`);
    await expect(page.locator("html")).toHaveAttribute("dir", "ltr");
  });

  test("signed in, also saves the language on the account", async ({ page, request }) => {
    await signIn(page, SELLER_ACCOUNT, "he", listingPath);
    await expect(page).toHaveURL(`/he${listingPath}`);
    await page.getByRole("link", { name: "English" }).click();
    await expect(page).toHaveURL(`/en${listingPath}`);
    await expect.poll(() => languageCalls(request)).toContainEqual(expect.objectContaining({ locale: "en" }));
  });

  test("I-2.a: on sign-in the account's language wins", async ({ page }) => {
    await signIn(page, BUYER_ACCOUNT, "he", `/listings/${LISTING_IDS.live}`);
    await expect(page).toHaveURL(`/en/listings/${LISTING_IDS.live}`);
  });
});
