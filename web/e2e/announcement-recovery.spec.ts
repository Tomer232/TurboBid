// Spec 056H H2, H3, H4: the new-listing banner and "Just listed" against the mock API's real
// live feed (mock-live-feed.mjs). The browser's own EventSource reaches it through `next start`
// and its /api/listing/live/events route, so arrival, replay, reset and polling are the app's.
import { expect, test, type APIRequestContext, type Page } from "@playwright/test";
import { LISTING_IDS } from "../test/fixtures.mjs";
import { BUYER_ACCOUNT, MOCK_API_PORT, signIn } from "./helpers";
import {
  closeAuction,
  dropStreams,
  liveFeedState,
  publishListing,
  pruneEvents,
  resetWithLiveFeed,
} from "./live-feed";

const MOCK_API_URL = `http://127.0.0.1:${MOCK_API_PORT}`;

const COPY = {
  en: {
    cars: (count: number) => (count === 0 ? "Just listed, no cars" : count === 1 ? "Just listed, 1 car" : `Just listed, ${count} cars`),
    banner: "New listing",
    summary: "New since you last looked",
    newListings: (count: number) => `${count} new listings`,
    showAll: "Show all",
    dismiss: "Dismiss",
    list: "Cars first published in the last 30 minutes that are still live",
    view: "View",
    unread: "2 unread notifications",
    otherLanguage: "עברית",
  },
  he: {
    cars: (count: number) => (count === 0 ? "עלה למכירה, אין רכבים" : count === 1 ? "עלה למכירה, רכב אחד" : `עלה למכירה, ${count} רכבים`),
    banner: "מודעה חדשה",
    summary: "חדש מאז שהסתכלת",
    newListings: (count: number) => `${count} מודעות חדשות`,
    showAll: "הצגת הכול",
    dismiss: "סגירה",
    list: "רכבים שעלו למכירה ב־30 הדקות האחרונות ועדיין במכירה",
    view: "לצפייה",
    unread: "2 התראות שלא נקראו",
    otherLanguage: "English",
  },
} as const;

type Locale = keyof typeof COPY;
const LOCALES: Locale[] = ["he", "en"];
const OTHER: Record<Locale, Locale> = { he: "en", en: "he" };

/** The fixtures' live Corolla, first published by the test, and new cars it adds. */
const COROLLA = { id: LISTING_IDS.endingSoon, title: { he: "טויוטה קורולה היברידית, יד ראשונה", en: "Toyota Corolla hybrid, one owner" } };

function newCar(n: number) {
  return { title: { he: `רכב חדש ${n}`, en: `New car ${n}` } };
}

function trigger(page: Page) {
  return page.locator("header").getByRole("button", { name: /^(Just listed|עלה למכירה),/ });
}

function banner(page: Page, locale: Locale) {
  return page.getByRole("complementary", { name: COPY[locale].banner });
}

function viewLink(scope: ReturnType<Page["locator"]>, locale: Locale, title: string) {
  return scope.getByRole("link", { name: new RegExp(`^${COPY[locale].view}.*${escapeRegExp(title)}`) });
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** The tab holds exactly one stream to the mock, through the app's route. */
async function oneStream(request: APIRequestContext): Promise<void> {
  await expect.poll(async () => (await liveFeedState(request)).open_streams, { timeout: 15_000 }).toBe(1);
}

async function arrive(page: Page, request: APIRequestContext, locale: Locale, path = ""): Promise<void> {
  // The first read of the recent list is history, not news: a car published before its answer
  // would join the list without a banner, so no test publishes until that read is in.
  const firstRead = page.waitForResponse((response) => new URL(response.url()).pathname.endsWith("/live/publications"));
  await page.goto(`/${locale}${path}`);
  await oneStream(request);
  await (await firstRead).finished();
  await expect(trigger(page)).toBeVisible();
}

/** Opens the page with its first read of the recent list held at the browser: it is sent
 * only after the stream's `ready`, so once it is held the subscription stands at a cursor.
 * Resolving the returned release forwards the read, which then sees the service as it is. */
async function arriveWithFirstReadHeld(page: Page, request: APIRequestContext, locale: Locale): Promise<() => void> {
  let release = () => {};
  const released = new Promise<void>((done) => (release = done));
  let held = () => {};
  const firstReadHeld = new Promise<void>((done) => (held = done));
  await page.route(
    "**/api/listing/live/publications**",
    async (route) => {
      held();
      await released;
      await route.continue();
    },
    { times: 1 },
  );
  await page.goto(`/${locale}`);
  await firstReadHeld;
  await oneStream(request);
  return release;
}

/** Every request that could change server state. */
function recordWrites(page: Page): string[] {
  const writes: string[] = [];
  page.on("request", (request) => {
    if (!["GET", "HEAD", "OPTIONS"].includes(request.method())) writes.push(`${request.method()} ${request.url()}`);
  });
  return writes;
}

test.beforeEach(async ({ request }) => {
  await resetWithLiveFeed(request);
});

for (const locale of LOCALES) {
  test.describe(`/${locale}`, () => {
    test("H3 late arrival: history raises no banner, Just listed reaches the car in two taps", async ({ page, request }) => {
      await publishListing(request, { listing_id: COROLLA.id });
      const writes = recordWrites(page);
      await arrive(page, request, locale, `/listings/${LISTING_IDS.live}`);

      await expect(trigger(page)).toHaveAccessibleName(COPY[locale].cars(1));
      await expect(banner(page, locale)).toHaveCount(0);
      await expect(page.getByRole("status").filter({ hasText: COROLLA.title[locale] })).toHaveCount(0);

      await trigger(page).click();
      const list = page.getByRole("dialog").getByRole("list", { name: COPY[locale].list });
      await viewLink(list, locale, COROLLA.title[locale]).click();
      await expect(page).toHaveURL(new RegExp(`/${locale}/listings/${COROLLA.id}$`));
      await expect(page.locator("main h1")).toBeVisible();
      await expect(banner(page, locale)).toHaveCount(0);
      await oneStream(request);
      expect((await liveFeedState(request)).stream_requests).toHaveLength(1);
      expect(writes).toEqual([]);
    });

    test("H2 dismiss survives a route change and a locale change, with one stream throughout", async ({ page, request }) => {
      const writes = recordWrites(page);
      await arrive(page, request, locale, `/listings/${LISTING_IDS.live}`);
      await expect(trigger(page)).toHaveAccessibleName(COPY[locale].cars(0));
      const opened = (await liveFeedState(request)).stream_requests.length;

      await publishListing(request, { listing_id: COROLLA.id });
      await expect(viewLink(banner(page, locale), locale, COROLLA.title[locale])).toBeVisible({ timeout: 2_000 });
      await expect(page.getByRole("status").filter({ hasText: COROLLA.title[locale] })).toHaveCount(1);
      await banner(page, locale).getByRole("button", { name: COPY[locale].dismiss }).click();
      await expect(banner(page, locale)).toHaveCount(0);
      await expect(trigger(page)).toHaveAccessibleName(COPY[locale].cars(1));

      // Client-side route change home: the car is still listed, the banner stays dismissed,
      // and the shell keeps the same stream.
      await page.locator(`header a[href="/${locale}"]`).first().click();
      await expect(page).toHaveURL(new RegExp(`/${locale}/?$`));
      await expect(trigger(page)).toHaveAccessibleName(COPY[locale].cars(1));
      await page.waitForTimeout(1_000);
      await expect(banner(page, locale)).toHaveCount(0);
      expect((await liveFeedState(request)).stream_requests).toHaveLength(opened);

      // Locale change through the header switch.
      await page.locator("header").getByRole("link", { name: COPY[locale].otherLanguage, exact: true }).click();
      const other = OTHER[locale];
      await expect(page).toHaveURL(new RegExp(`/${other}/?$`));
      await expect(trigger(page)).toHaveAccessibleName(COPY[other].cars(1));
      await page.waitForTimeout(1_000);
      await expect(banner(page, other)).toHaveCount(0);
      await oneStream(request);
      expect((await liveFeedState(request)).stream_requests).toHaveLength(opened);

      // A full load in the other locale: tab progress restores, still no banner.
      await page.goto(`/${other}/listings/${LISTING_IDS.live}`);
      await oneStream(request);
      await expect(trigger(page)).toHaveAccessibleName(COPY[other].cars(1));
      await page.waitForTimeout(1_500);
      await expect(banner(page, other)).toHaveCount(0);
      await expect(banner(page, locale)).toHaveCount(0);

      // A new publication still announces, in the page's language now.
      await publishListing(request, newCar(1));
      await expect(viewLink(banner(page, other), other, newCar(1).title[other])).toBeVisible({ timeout: 2_000 });
      await expect(trigger(page)).toHaveAccessibleName(COPY[other].cars(2));
      await oneStream(request);
      expect(writes).toEqual([]);
    });

    test("H3 burst: three publications in 5 s are one counted banner, then nothing repeats after a reload", async ({ page, request }) => {
      await arrive(page, request, locale);
      for (const n of [1, 2, 3]) await publishListing(request, newCar(n));

      await expect(banner(page, locale).getByText(COPY[locale].newListings(3))).toBeVisible({ timeout: 2_000 });
      await expect(banner(page, locale)).toHaveCount(1);
      await expect(trigger(page)).toHaveAccessibleName(COPY[locale].cars(3));
      await banner(page, locale).getByRole("button", { name: COPY[locale].showAll }).click();
      const list = page.getByRole("dialog").getByRole("list", { name: COPY[locale].list });
      for (const n of [1, 2, 3]) await expect(viewLink(list, locale, newCar(n).title[locale])).toBeVisible();
      await expect(list.getByRole("listitem")).toHaveCount(3);
      await page.keyboard.press("Escape");

      // A reload reads the whole recent list again: every car is known, so no banner.
      await page.reload();
      await oneStream(request);
      await expect(trigger(page)).toHaveAccessibleName(COPY[locale].cars(3));
      await page.waitForTimeout(1_500);
      await expect(banner(page, locale)).toHaveCount(0);
    });

    test("H3 reconnect: a car read by the poll and then replayed by the stream is announced once", async ({ page, request }) => {
      await arrive(page, request, locale);
      const before = (await liveFeedState(request)).stream_requests.length;

      // The browser's own retry is refused, so the stream stays down long enough for a poll.
      await dropStreams(request, 1);
      await publishListing(request, { listing_id: COROLLA.id });
      await expect(viewLink(banner(page, locale), locale, COROLLA.title[locale])).toBeVisible({ timeout: 12_000 });
      // The 5 s poll found it while no stream was open; the stream's replay comes later.
      expect((await liveFeedState(request)).open_streams).toBe(0);
      await banner(page, locale).getByRole("button", { name: COPY[locale].dismiss }).click();

      await expect
        .poll(async () => {
          const state = await liveFeedState(request);
          return state.open_streams === 1 && state.stream_requests.slice(before).some((open) => !open.refused);
        }, { timeout: 30_000 })
        .toBe(true);
      const reopened = (await liveFeedState(request)).stream_requests.slice(before);
      expect(reopened[0].refused).toBe(true);
      expect(reopened.at(-1)!.last_event_id ?? reopened.at(-1)!.after).not.toBeNull();
      await page.waitForTimeout(1_500);
      await expect(banner(page, locale)).toHaveCount(0);
      await expect(trigger(page)).toHaveAccessibleName(COPY[locale].cars(1));
    });

    test("H1, H3 first read: a car committed after the stream opened, already in that read, is announced once, not again on replay", async ({ page, request }) => {
      const releaseRead = await arriveWithFirstReadHeld(page, request, locale);
      // The stream is cut and its first reopen refused, so only the read can carry the car.
      const before = (await liveFeedState(request)).stream_requests.length;
      await dropStreams(request, 1);
      await publishListing(request, { listing_id: COROLLA.id });
      releaseRead();

      await expect(viewLink(banner(page, locale), locale, COROLLA.title[locale])).toBeVisible({ timeout: 2_000 });
      await banner(page, locale).getByRole("button", { name: COPY[locale].dismiss }).click();
      // The reopened stream replays the car from the old cursor: it is not news twice.
      await expect
        .poll(async () => {
          const state = await liveFeedState(request);
          return state.open_streams === 1 && state.stream_requests.slice(before).some((open) => !open.refused);
        }, { timeout: 30_000 })
        .toBe(true);
      await page.waitForTimeout(1_500);
      await expect(banner(page, locale)).toHaveCount(0);
      await expect(trigger(page)).toHaveAccessibleName(COPY[locale].cars(1));
    });

    test("H1, H3 first read: the event comes while that read is held, and the read adds nothing", async ({ page, request }) => {
      const releaseRead = await arriveWithFirstReadHeld(page, request, locale);
      await publishListing(request, { listing_id: COROLLA.id });

      await expect(viewLink(banner(page, locale), locale, COROLLA.title[locale])).toBeVisible({ timeout: 2_000 });
      await banner(page, locale).getByRole("button", { name: COPY[locale].dismiss }).click();
      const read = page.waitForResponse((response) => new URL(response.url()).pathname.endsWith("/live/publications"));
      releaseRead();
      await (await read).finished();
      await page.waitForTimeout(1_500);
      await expect(banner(page, locale)).toHaveCount(0);
      await expect(trigger(page)).toHaveAccessibleName(COPY[locale].cars(1));
    });

    test("H3 expired cursor: a reconnect past retention summarises what is still live", async ({ page, request }) => {
      await arrive(page, request, locale);
      await dropStreams(request);
      await publishListing(request, newCar(1));
      await pruneEvents(request);
      await publishListing(request, { listing_id: COROLLA.id });

      await expect(banner(page, locale).getByText(COPY[locale].summary)).toBeVisible({ timeout: 12_000 });
      await expect(viewLink(banner(page, locale), locale, COROLLA.title[locale])).toBeVisible();
      await oneStream(request);
      const state = await liveFeedState(request);
      expect(state.stream_requests.length).toBeGreaterThanOrEqual(2);
    });

    test("H2, H3 closed before the click: closing adds no banner, View shows the ended car, the list drops it", async ({ page, request }) => {
      await arrive(page, request, locale);
      await publishListing(request, { listing_id: COROLLA.id });
      await expect(viewLink(banner(page, locale), locale, COROLLA.title[locale])).toBeVisible({ timeout: 2_000 });
      await banner(page, locale).getByRole("button", { name: COPY[locale].dismiss }).click();

      await closeAuction(request, COROLLA.id);
      await page.waitForTimeout(1_500);
      await expect(banner(page, locale)).toHaveCount(0);

      await trigger(page).click();
      const list = page.getByRole("dialog").getByRole("list", { name: COPY[locale].list });
      await viewLink(list, locale, COROLLA.title[locale]).click();
      await expect(page).toHaveURL(new RegExp(`/${locale}/listings/${COROLLA.id}$`));
      await expect(page.locator("main h1")).toBeVisible();
      await expect(page.getByTestId("current-price")).toBeVisible();
      await expect(page.locator("#chat-bar")).toHaveCount(0);

      await page.goto(`/${locale}`);
      await oneStream(request);
      await expect(trigger(page)).toHaveAccessibleName(COPY[locale].cars(0));
      await expect(banner(page, locale)).toHaveCount(0);
    });

    test("H4 a signed-in buyer: the bell count and the account stay untouched by public events", async ({ page, request }) => {
      await request.post(`${MOCK_API_URL}/__notifications`, { data: { userId: BUYER_ACCOUNT.id, count: 2, unread: 2 } });
      await signIn(page, BUYER_ACCOUNT, locale);
      await arrive(page, request, locale);
      const bell = page.locator("header").getByRole("button", { name: COPY[locale].unread, exact: true });
      await expect(bell).toBeVisible();
      const writes = recordWrites(page);

      await publishListing(request, { listing_id: COROLLA.id });
      await expect(viewLink(banner(page, locale), locale, COROLLA.title[locale])).toBeVisible({ timeout: 2_000 });
      await publishListing(request, newCar(1));
      await closeAuction(request, LISTING_IDS.live);
      await expect(trigger(page)).toHaveAccessibleName(COPY[locale].cars(2));

      await page.reload();
      await oneStream(request);
      await expect(page.locator("header").getByRole("button", { name: COPY[locale].unread, exact: true })).toBeVisible();
      expect(writes).toEqual([]);
      expect(await (await request.get(`${MOCK_API_URL}/__notification_reads`)).json()).toEqual([]);
    });
  });
}
