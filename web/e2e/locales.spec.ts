import { expect, test } from "@playwright/test";
import { LISTING_IDS } from "../test/fixtures.mjs";
import { readCatalogue, flatten } from "../scripts/check-catalogues.mjs";
import { interfaceText, languageCalls, LOCALES, PAGES, resetApi, BUYER_ACCOUNT, SELLER_ACCOUNT, signIn } from "./helpers";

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

// A message key as it would show if a string were missing: `section.key`.
const RAW_KEY = /\b[a-z]+(?:_[a-z]+)*\.[a-z_]+(?:\.[a-z_0-9]+)*\b/;

/** English sentences, cut at their placeholders and tags, long enough to mean something. */
function englishFragments(): string[] {
  const english = new Map<string, string>(flatten(readCatalogue("en")));
  const hebrew = new Map<string, string>(flatten(readCatalogue("he")));
  return [...english]
    .filter(([key, value]) => hebrew.get(key) !== value)
    .flatMap(([, value]) => value.split(/\{[^}]*\}|<[^>]*>|[#,.:()]/))
    .map((fragment) => fragment.trim())
    .filter((fragment) => /[A-Za-z]{3,}/.test(fragment));
}

test.describe("AC-2 (I-13): every 010a page in both locales", () => {
  for (const locale of LOCALES) {
    for (const path of PAGES) {
      test(`/${locale}${path}`, async ({ page }) => {
        await page.goto(`/${locale}${path}`);
        await expect(page.locator("html")).toHaveAttribute("lang", locale);
        await expect(page.locator("html")).toHaveAttribute("dir", locale === "he" ? "rtl" : "ltr");
        await page.locator("details").evaluateAll((rows) => rows.forEach((row) => row.setAttribute("open", "")));

        const visible = await page.locator("body").innerText();
        expect(visible).not.toMatch(RAW_KEY);
        if (locale === "he") {
          const text = await interfaceText(page);
          const fragments = englishFragments();
          expect(fragments.length).toBeGreaterThan(100);
          const leaked = fragments.filter((fragment) => text.includes(fragment));
          expect(leaked).toEqual([]);
        }
      });
    }
  }
});

test.describe("AC-4: the language switch", () => {
  const listingPath = `/listings/${LISTING_IDS.live}?y=1`;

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
