import { expect, test, type Page, type Route } from "@playwright/test";
import { readCatalogue } from "../scripts/check-catalogues.mjs";
import { resetApi, SELLER_ACCOUNT, signIn } from "./helpers";

// 065A A1: from a seller's published listings, Buy returns to live auctions; the first message
// opens the conversation with one pending turn while the cars stay in view, before any reply.
// Desktop Hebrew and narrow English, against the mock API.

const CASES = [
  { locale: "he", viewport: { width: 1440, height: 900 }, search: "מכונית ספורט" },
  { locale: "en", viewport: { width: 390, height: 844 }, search: "sports car" },
] as const;

const FIND = "**/api/listing/listings/find";

function chatInput(page: Page) {
  return page.locator("#chat-bar-input");
}

/** Holds every find request until the test lets it through. */
function holdFinds(page: Page) {
  const held: Route[] = [];
  let count = 0;
  void page.route(FIND, (route) => {
    count++;
    held.push(route);
  });
  return {
    count: () => count,
    async fail() {
      await held.shift()!.fulfill({ status: 503, json: { status: 503, code: "find_unavailable", request_id: "r-065a" } });
    },
    async release() {
      await page.unroute(FIND);
      await held.shift()!.fallback();
    },
  };
}

test.beforeEach(async ({ request }) => {
  await resetApi(request);
});

for (const { locale, viewport, search } of CASES) {
  test(`065A A1: ${locale} at ${viewport.width}px, Buy, then one held search shows cars and chat before the reply`, async ({ page }) => {
    const header = readCatalogue(locale).header as Record<string, string>;
    const conversation = readCatalogue(locale).conversation as Record<string, string>;
    const narrow = viewport.width < 768;
    await page.setViewportSize(viewport);
    await signIn(page, SELLER_ACCOUNT, locale);
    await page.goto(`/${locale}/me/listings`);

    if (narrow) await page.locator("header").getByRole("button", { name: header.menu }).click();
    await page.locator("header").getByRole("link", { name: header.buy }).click();
    await expect(page).toHaveURL(`/${locale}`);
    await expect(chatInput(page)).toBeVisible();
    const finds = holdFinds(page);

    // An empty bar sends nothing and opens nothing.
    await chatInput(page).press("Enter");
    await expect(page.getByTestId("conversation")).toHaveCount(0);
    expect(finds.count()).toBe(0);

    await chatInput(page).fill(search);
    await chatInput(page).press("Enter");
    await chatInput(page).press("Enter");
    const turns = page.getByTestId("conversation").locator("li[data-turn]");
    await expect(turns).toHaveCount(1);
    await expect(page.locator("main article").first()).toBeVisible();
    if (narrow) {
      const panes = page.getByRole("group", { name: conversation.pane_label });
      await expect(panes.getByRole("button", { name: conversation.pane_results })).toHaveAttribute("aria-pressed", "true");
    } else {
      await expect(page.getByTestId("conversation")).toBeVisible();
    }
    expect(finds.count()).toBe(1);

    // A failure keeps the words for a retry; the retry goes through.
    await finds.fail();
    await expect(chatInput(page)).toHaveValue(search);
    await expect(page.locator("#chat-bar").locator("xpath=..").getByRole("alert")).toBeVisible();
    await chatInput(page).press("Enter");
    await expect.poll(finds.count).toBe(2);
    await finds.release();
    await expect(page.locator("main [data-filter]").first()).toBeVisible();
    await expect(turns).toHaveCount(2);
  });
}
