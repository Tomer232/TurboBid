import { expect, test } from "@playwright/test";
import { readCatalogue } from "../scripts/check-catalogues.mjs";
import { LISTING_IDS } from "../test/fixtures.mjs";
import { BUYER_ACCOUNT, openSignedIn, resetApi } from "./helpers";

// 049 §7, Q-1: a signed-in buyer could publish a question, but a comparison stays local.
for (const [locale, question] of [
  ["en", "Does this cost more than the Toyota I just viewed?"],
  ["he", "האם זה יותר יקר מהקודם?"],
] as const) {
  test(`${locale}: a signed-in price comparison never posts to either listing`, async ({ page, request }) => {
    await resetApi(request);
    await openSignedIn(page, BUYER_ACCOUNT, locale, `/listings/${LISTING_IDS.endingSoon}`);
    const first = await page.locator("main h1").textContent();
    expect(first).toMatch(/Toyota|טויוטה/i);
    await page.locator("header").getByRole("link", { name: "TurboBid" }).click();
    const secondPath = `/${locale}/listings/${LISTING_IDS.live}`;
    await page.locator(`main a[href="${secondPath}"]`).first().click();
    await expect(page).toHaveURL(secondPath);
    const second = await page.locator("main h1").textContent();
    await expect(page.locator("header").getByRole("button", { name: BUYER_ACCOUNT.display_name })).toBeVisible();

    const posts: string[] = [];
    page.on("request", (sent) => {
      const path = new URL(sent.url()).pathname;
      if (sent.method() === "POST" && path.startsWith("/api/")) posts.push(path);
    });
    const input = page.locator("#chat-bar-input");
    await input.fill(question);
    await input.press("Enter");
    const words = readCatalogue(locale).conversation as Record<string, string>;
    await expect(page.getByText(words.comparison_unclear)).toBeVisible();
    await expect(input).toHaveValue(question);
    expect(posts).toEqual([]);
    await page.getByRole("button", { name: words.compare_privately }).click();
    const table = page.getByRole("table", { name: words.comparison_heading });
    await expect(table.getByRole("columnheader")).toHaveText([first ?? "", second ?? ""]);
    await expect(page.getByText(words.comparison_private)).toBeVisible();
    expect(posts).toEqual([]);
  });
}
