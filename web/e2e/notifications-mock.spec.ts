// Spec 061 U6.4 and U6.6 (audit G-14, H15): the notifications page and the header bell
// against the shared mock API's notification routes, with no browser interception.
import { expect, test, type APIRequestContext, type Page } from "@playwright/test";
import { BUYER_ACCOUNT, MOCK_API_PORT, openSignedIn, resetApi, signIn } from "./helpers";

const MOCK_API_URL = `http://127.0.0.1:${MOCK_API_PORT}`;
const PAGE_SIZE = 20;
const RECENT_COUNT = 5;

interface NotificationSetup {
  count?: number;
  unread?: number;
  failNext?: number;
  failPageSize?: number;
}

async function setNotifications(request: APIRequestContext, setup: NotificationSetup): Promise<void> {
  await request.post(`${MOCK_API_URL}/__notifications`, { data: { userId: BUYER_ACCOUNT.id, ...setup } });
}

async function notificationReads(request: APIRequestContext): Promise<string[]> {
  return (await request.get(`${MOCK_API_URL}/__notification_reads`)).json();
}

function pageRows(page: Page) {
  return page.locator("main ul li").filter({ has: page.locator("button[aria-expanded]") });
}

const LOCALES = [
  {
    locale: "en",
    title: "Notifications",
    countUnavailable: "Notifications, unread count unavailable",
    unread: (count: number) => `${count} unread notifications`,
    empty: "No notifications yet.",
    showMore: "Show more",
    retry: "Retry",
    markAll: "Mark all as read",
    failed: "Something went wrong on our side. Try again in a moment.",
  },
  {
    locale: "he",
    title: "התראות",
    countUnavailable: "התראות, מספר ההתראות שלא נקראו אינו זמין",
    unread: (count: number) => `${count} התראות שלא נקראו`,
    empty: "אין עדיין התראות.",
    showMore: "הצגת עוד התראות",
    retry: "ניסיון חוזר",
    markAll: "סימון הכול כנקרא",
    failed: "משהו השתבש אצלנו. אפשר לנסות שוב בעוד רגע.",
  },
] as const;

for (const text of LOCALES) {
  const { locale } = text;

  test.describe(`/${locale} notifications on the shared mock`, () => {
    test.beforeEach(async ({ request }) => {
      await resetApi(request);
    });

    test("U6.4: an empty list shows the empty state on the page and in the bell", async ({ page, request }) => {
      await openSignedIn(page, BUYER_ACCOUNT, locale, "/me/notifications");
      await expect(page.locator("main")).toContainText(text.empty);
      const bell = page.locator("header").getByRole("button", { name: text.title, exact: true });
      await bell.click();
      await expect(page.getByRole("dialog")).toContainText(text.empty);
      expect(await notificationReads(request)).toEqual([]);
    });

    test("U6.4: a populated list pages, counts, reads one and reads all", async ({ page, request }) => {
      await setNotifications(request, { count: PAGE_SIZE + 5, unread: 3 });
      await openSignedIn(page, BUYER_ACCOUNT, locale, "/me/notifications");
      const header = page.locator("header");
      await expect(header.getByRole("button", { name: text.unread(3), exact: true })).toHaveText("3");
      await expect(pageRows(page)).toHaveCount(PAGE_SIZE);
      expect(await notificationReads(request), "loading marks nothing read").toEqual([]);

      await page.getByRole("button", { name: text.showMore }).click();
      await expect(pageRows(page)).toHaveCount(PAGE_SIZE + 5);
      await expect(page.getByRole("button", { name: text.showMore })).toBeHidden();

      await pageRows(page).first().getByRole("button").click();
      await expect(header.getByRole("button", { name: text.unread(2), exact: true })).toHaveText("2");
      expect(await notificationReads(request)).toEqual([
        "/users/me/notifications/c0000000-0000-4000-8000-000000000001/read",
      ]);

      await header.getByRole("button", { name: text.unread(2), exact: true }).click();
      const popup = page.getByRole("dialog");
      await expect(popup.locator("ul li")).toHaveCount(RECENT_COUNT);
      await popup.getByRole("button", { name: text.markAll }).click();
      await expect(header.getByRole("button", { name: text.title, exact: true })).toHaveText("");
      expect((await notificationReads(request)).at(-1)).toBe("/users/me/notifications/read");
    });

    test("U6.4: a failed page load shows a localized problem and Retry restores the list", async ({ page, request }) => {
      await setNotifications(request, { count: 2, unread: 2, failNext: 1, failPageSize: PAGE_SIZE });
      await openSignedIn(page, BUYER_ACCOUNT, locale, "/me/notifications");
      const main = page.locator("main");
      await expect(main.getByRole("alert")).toHaveText(text.failed);
      await expect(pageRows(page)).toHaveCount(0);
      // The count is its own request and still answers.
      await expect(page.locator("header").getByRole("button", { name: text.unread(2), exact: true })).toBeVisible();

      await main.getByRole("button", { name: text.retry }).click();
      await expect(pageRows(page)).toHaveCount(2);
      await expect(main.getByRole("alert")).toHaveCount(0);
      await expect(main.getByRole("button", { name: text.retry })).toHaveCount(0);
      expect(await notificationReads(request)).toEqual([]);
    });

    test("U6.4: a failed next page keeps the loaded rows and Retry adds the rest", async ({ page, request }) => {
      await setNotifications(request, { count: PAGE_SIZE + 3, unread: 0 });
      await openSignedIn(page, BUYER_ACCOUNT, locale, "/me/notifications");
      await expect(pageRows(page)).toHaveCount(PAGE_SIZE);
      await setNotifications(request, { count: PAGE_SIZE + 3, unread: 0, failNext: 1, failPageSize: PAGE_SIZE });

      await page.getByRole("button", { name: text.showMore }).click();
      await expect(page.locator("main").getByRole("alert")).toHaveText(text.failed);
      await expect(pageRows(page)).toHaveCount(PAGE_SIZE);
      await page.getByRole("button", { name: text.retry }).click();
      await expect(pageRows(page)).toHaveCount(PAGE_SIZE + 3);
      await expect(page.locator("main").getByRole("alert")).toHaveCount(0);
    });

    test("U6.6 (H15): a failed recent list retries once into the populated list without reading", async ({ page, request }) => {
      await setNotifications(request, { count: 2, unread: 2, failNext: 1, failPageSize: RECENT_COUNT });
      await openSignedIn(page, BUYER_ACCOUNT, locale, "/me/bids");
      const bell = page.locator("header").getByRole("button", { name: text.unread(2), exact: true });
      await bell.click();
      const popup = page.getByRole("dialog");
      await expect(popup.getByRole("alert")).toHaveText(text.failed);
      const listRequests: string[] = [];
      page.on("request", (sent) => {
        if (/\/users\/me\/notifications\?/.test(sent.url())) listRequests.push(sent.url());
      });

      await popup.getByRole("button", { name: text.retry }).click();
      await expect(popup.locator("ul li")).toHaveCount(2);
      await expect(popup.getByRole("alert")).toHaveCount(0);
      await expect(popup.getByRole("button", { name: text.retry })).toHaveCount(0);
      expect(listRequests.filter((url) => url.includes(`page_size=${RECENT_COUNT}`))).toHaveLength(1);
      await expect(bell).toHaveText("2");
      expect(await notificationReads(request)).toEqual([]);
    });

    test("U6.6, 061D A8: a failed count leaves the page populated, says it is unavailable and recovers on the next navigation", async ({ page, request }) => {
      await signIn(page, BUYER_ACCOUNT, locale);
      await page.waitForLoadState("networkidle");
      // Signing in asks for the count too, so the failure is armed once that has settled.
      await setNotifications(request, { count: 2, unread: 2, failNext: 1, failPageSize: 1 });
      await page.goto(`/${locale}/me/notifications`);
      await expect(pageRows(page)).toHaveCount(2);
      const header = page.locator("header");
      await expect(header.getByRole("button", { name: text.countUnavailable, exact: true })).toHaveText("–");

      await page.goto(`/${locale}/me/bids`);
      await expect(header.getByRole("button", { name: text.unread(2), exact: true })).toHaveText("2");
      expect(await notificationReads(request)).toEqual([]);
    });
  });
}
