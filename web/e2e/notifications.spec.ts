import { expect, test } from "@playwright/test";
import type { MyNotificationOut } from "../src/lib/api/types";
import { LISTING_IDS } from "../test/fixtures.mjs";
import { BUYER_ACCOUNT, resetApi, signIn } from "./helpers";

const item: MyNotificationOut = {
  id: "notification-a",
  kind: "question_for_seller",
  listing_id: LISTING_IDS.live,
  subject: "שאלה על הרכב שלך",
  body: `פרטים\n${"A".repeat(300)}`,
  read: false,
  created_at: "2026-12-05T15:09:00Z",
  path: `listings/${LISTING_IDS.live}#questions-heading`,
};

test.use({ viewport: { width: 360, height: 740 } });

for (const { locale, count, title, details } of [
  { locale: "en", count: "120 unread notifications", title: "Notifications", details: "Message details" },
  { locale: "he", count: "120 התראות שלא נקראו", title: "התראות", details: "פרטי ההודעה" },
]) {
  test(`NL-10: /${locale} header and notifications fit at 360px and the header breakpoints`, async ({ page, request }) => {
    await resetApi(request);
    let unread = 120;
    await page.route("**/api/listing/users/me/notifications**", async (route) => {
      if (route.request().method() === "POST") {
        unread = 0;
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
    const bell = header.getByRole("link", { name: count, exact: true });
    await expect(bell).toHaveText("99+");
    const overflow = () => page.locator("html").evaluate((root) => root.scrollWidth - root.clientWidth);
    for (const width of [700, 480, 360]) {
      await page.setViewportSize({ width, height: 740 });
      expect(await overflow(), `${width}px`).toBe(0);
    }

    await bell.click();
    await expect(page).toHaveURL(`/${locale}/me/notifications`);
    await expect(header.getByRole("link", { name: title, exact: true })).toHaveText("");
    const itemLink = page.getByRole("link", { name: item.subject });
    await expect(itemLink).toHaveAttribute("href", `/${locale}/${item.path}`);
    await itemLink.focus();
    await page.keyboard.press("Tab");
    await expect(page.locator("summary", { hasText: details })).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(page.locator("details[open] p")).toBeVisible();
    expect(await overflow()).toBe(0);
  });
}
