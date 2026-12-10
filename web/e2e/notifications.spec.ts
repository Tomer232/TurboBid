import { expect, test } from "@playwright/test";
import type { MyNotificationOut } from "../src/lib/api/types";
import { LISTING_IDS } from "../test/fixtures.mjs";
import { BUYER_ACCOUNT, resetApi, signIn } from "./helpers";

const item: MyNotificationOut = {
  id: "notification-a",
  kind: "question_for_seller",
  listing_id: LISTING_IDS.live,
  listing_title: { en: `Family car ${"A".repeat(100)}`, he: `רכב משפחתי ${"A".repeat(100)}` },
  subject: "שאלה על הרכב שלך",
  body: "Private email text",
  read: false,
  created_at: "2026-12-05T15:09:00Z",
  path: `listings/${LISTING_IDS.live}#questions-heading`,
};

test.use({ viewport: { width: 360, height: 740 } });

for (const { locale, unreadLabel, itemTitle } of [
  { locale: "en", unreadLabel: "unread notifications", itemTitle: "New question" },
  { locale: "he", unreadLabel: "התראות שלא נקראו", itemTitle: "שאלה חדשה" },
] as const) {
  test(`NL-7, NL-10: /${locale} fits at 360px and marks an item when opened by keyboard`, async ({ page, request }) => {
    await resetApi(request);
    let unread = 120;
    const markedPaths: string[] = [];
    await page.route("**/api/listing/users/me/notifications**", async (route) => {
      if (route.request().method() === "POST") {
        markedPaths.push(new URL(route.request().url()).pathname);
        unread -= 1;
        await route.fulfill({ json: { unread_count: unread } });
        return;
      }
      const pageSize = Number(new URL(route.request().url()).searchParams.get("page_size"));
      await route.fulfill({ json: { items: [item], page: 1, page_size: pageSize, total: 1, unread_count: unread } });
    });

    await signIn(page, BUYER_ACCOUNT, locale);
    await page.route("**/api/listing/users/me", (route) => route.fulfill({
      json: { id: "buyer", display_name: "A very long display name for a signed-in bidder", locale },
    }));
    await page.goto(`/${locale}/me/bids`);
    const header = page.locator("header");
    const bell = header.getByRole("link", { name: `120 ${unreadLabel}`, exact: true });
    await expect(bell).toHaveText("99+");
    const overflow = () => page.locator("html").evaluate((root) => root.scrollWidth - root.clientWidth);
    for (const width of [700, 480, 360]) {
      await page.setViewportSize({ width, height: 740 });
      expect(await overflow(), `${width}px`).toBe(0);
    }

    await bell.click();
    await expect(page).toHaveURL(`/${locale}/me/notifications`);
    await expect(bell).toHaveText("99+");
    const itemLink = page.getByRole("link", { name: new RegExp(itemTitle) });
    await expect(itemLink).toHaveAttribute("href", `/${locale}/${item.path}`);
    await expect(itemLink).toContainText(item.listing_title[locale]);
    expect(markedPaths).toEqual([]);
    expect(await overflow()).toBe(0);
    await itemLink.focus();
    await page.keyboard.press("Enter");
    await expect(page).toHaveURL(`/${locale}/${item.path}`);
    await expect(header.getByRole("link", { name: `119 ${unreadLabel}`, exact: true })).toHaveText("99+");
    expect(markedPaths).toEqual([`/api/listing/users/me/notifications/${item.id}/read`]);
  });
}
