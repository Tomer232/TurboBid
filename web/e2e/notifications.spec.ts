import { expect, test } from "@playwright/test";
import type { MyNotificationOut } from "../src/lib/api/types";
import { LISTING_IDS } from "../test/fixtures.mjs";
import { BUYER_ACCOUNT, resetApi, signIn } from "./helpers";

const item: MyNotificationOut = {
  id: "notification-a",
  kind: "question_for_seller",
  listing_id: LISTING_IDS.live,
  listing_title: { en: `Family car ${"A".repeat(100)}`, he: `רכב משפחתי ${"A".repeat(100)}` },
  subject: "Write to buyer@example.test",
  body: "Private email text: buyer@example.test",
  read: false,
  created_at: "2026-12-05T15:09:00Z",
  path: `listings/${LISTING_IDS.live}#questions-heading`,
};

test.use({ viewport: { width: 360, height: 740 } });

for (const { locale, title, unreadLabel, itemTitle, details, markAll, openPage } of [
  {
    locale: "en", title: "Notifications", unreadLabel: "unread notifications", itemTitle: "New question",
    details: "A buyer asked about your car.", markAll: "Mark all as read", openPage: "Reply on your listing",
  },
  {
    locale: "he", title: "התראות", unreadLabel: "התראות שלא נקראו", itemTitle: "שאלה חדשה",
    details: "קונה שאל על הרכב שלך.", markAll: "סימון הכול כנקרא", openPage: "למענה במודעה",
  },
] as const) {
  test(`NL-3, NL-7, NL-10: /${locale} bell popup fits at 360px and opens an item expanded on the page`, async ({ page, request }) => {
    await resetApi(request);
    let unread = 120;
    const markedPaths: string[] = [];
    await page.route("**/api/listing/users/me/notifications**", async (route) => {
      if (route.request().method() === "POST") {
        const path = new URL(route.request().url()).pathname;
        markedPaths.push(path);
        unread = path.endsWith("/notifications/read") ? 0 : unread - 1;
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
    const bell = header.getByRole("button", { name: `120 ${unreadLabel}`, exact: true });
    await expect(bell).toHaveText("99+");
    const overflow = () => page.locator("html").evaluate((root) => root.scrollWidth - root.clientWidth);
    for (const width of [700, 480, 360]) {
      await page.setViewportSize({ width, height: 740 });
      expect(await overflow(), `${width}px`).toBe(0);
    }

    await bell.click();
    const popup = page.getByRole("dialog");
    const itemLink = popup.getByRole("link", { name: new RegExp(itemTitle) });
    await expect(itemLink).toHaveAttribute("href", `/${locale}/me/notifications?open=${item.id}`);
    await expect(itemLink).toContainText(item.listing_title[locale]);
    const box = await popup.boundingBox();
    expect(box!.x).toBeGreaterThanOrEqual(0);
    expect(box!.x + box!.width).toBeLessThanOrEqual(360);
    expect(await overflow()).toBe(0);
    await page.keyboard.press("Escape");
    await expect(popup).toBeHidden();
    await expect(bell).toBeFocused();
    expect(markedPaths).toEqual([]);

    await bell.click();
    await itemLink.focus();
    await page.keyboard.press("Enter");
    await expect(page).toHaveURL(`/${locale}/me/notifications?open=${item.id}`);
    await expect(popup).toBeHidden();
    const row = page.locator("main li").filter({ hasText: item.listing_title[locale] });
    await expect(row.getByRole("button")).toHaveAttribute("aria-expanded", "true");
    await expect(row.getByText(details)).toBeVisible();
    // Spec 040 security, NL-6.a: the stored email text is not in the page, even hidden.
    expect(await page.content()).not.toContain("buyer@example.test");
    await expect(header.getByRole("button", { name: `119 ${unreadLabel}`, exact: true })).toHaveText("99+");
    expect(markedPaths).toEqual([`/api/listing/users/me/notifications/${item.id}/read`]);
    expect(await overflow()).toBe(0);

    // On the same `?open=` URL, choosing the item again reopens the collapsed row.
    await row.getByRole("button").click();
    await expect(row.getByRole("button")).toHaveAttribute("aria-expanded", "false");
    await header.getByRole("button", { name: `119 ${unreadLabel}`, exact: true }).click();
    await popup.getByRole("link", { name: new RegExp(itemTitle) }).click();
    await expect(popup).toBeHidden();
    await expect(row.getByRole("button")).toHaveAttribute("aria-expanded", "true");
    await expect(row.getByText(details)).toBeVisible();
    expect(markedPaths).toHaveLength(1);

    await header.getByRole("button", { name: `119 ${unreadLabel}`, exact: true }).click();
    await popup.getByRole("button", { name: markAll }).click();
    await expect(header.getByRole("button", { name: title, exact: true })).toHaveText("");
    expect(markedPaths.at(-1)).toBe("/api/listing/users/me/notifications/read");
    await page.keyboard.press("Escape");

    await row.getByRole("link", { name: openPage }).click();
    await expect(page).toHaveURL(`/${locale}/${item.path}`);
  });
}
