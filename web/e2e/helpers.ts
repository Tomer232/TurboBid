import { expect, type APIRequestContext, type Page } from "@playwright/test";
import { LISTING_IDS, USERS } from "../test/fixtures.mjs";

export const MOCK_API_PORT = 4010;
export const APP_PORT = 3100;
const MOCK_API_URL = `http://127.0.0.1:${MOCK_API_PORT}`;

export const LOCALES = ["he", "en"] as const;

/** Every 010a page, as a path after the locale. */
export const PAGES = [
  "",
  "?status=closed",
  "/sign-in",
  "/sign-up",
  `/listings/${LISTING_IDS.live}`,
  `/listings/${LISTING_IDS.sold}`,
];

export const [SELLER_ACCOUNT, BUYER_ACCOUNT] = USERS;

export async function resetApi(request: APIRequestContext): Promise<void> {
  await request.post(`${MOCK_API_URL}/__reset`);
}

export async function languageCalls(request: APIRequestContext): Promise<{ locale: string }[]> {
  return (await request.get(`${MOCK_API_URL}/__calls`)).json();
}

export async function signIn(page: Page, account: { email: string; password: string }, locale: string, next?: string) {
  const query = next ? `?next=${encodeURIComponent(next)}` : "";
  await page.goto(`/${locale}/sign-in${query}`);
  const form = page.locator("main form");
  await form.locator('input[name="email"]').fill(account.email);
  await form.locator('input[name="password"]').fill(account.password);
  await form.locator('button[type="submit"]').click();
  await expect(page.locator("header nav button")).toBeVisible();
}

/** The page's own text: without scripts, and without text the catalogue does not own
 * (seller and document text in `dir="auto"`, numbers and plates in `dir="ltr"`, and the
 * language switch, which names the other language in that language). */
export function interfaceText(page: Page): Promise<string> {
  return page.evaluate(() => {
    const body = document.body.cloneNode(true) as HTMLElement;
    body
      .querySelectorAll('script, style, template, noscript, [dir="auto"], [dir="ltr"], bdi, [lang]')
      .forEach((element) => element.remove());
    return body.textContent ?? "";
  });
}
